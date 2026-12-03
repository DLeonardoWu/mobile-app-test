# 手机端 AI 测试 Skill：思路与技术路线

> ⚠️ **2026-12 架构已变更（本文档是初版设计，部分已废弃）**
> 本文 §2.2–§5 讨论的「Maestro 确定性脚本 + 编译链 + determinismRatio」是**初版设计，已废弃**。
> 现行架构是 **「DSH 原生 + 语义资产」**：
> - agent 用自身视觉（`read_image`）看屏做决策，**不再需要独立 VLM / Ollama**；
> - `mtest device` 只负责操作设备（截图/点击/输入/读层级）；
> - **语义资产库**（意图→锚点→断言→观测）是唯一沉淀物，负责标准化反哺、重放、有限自愈；
> - 确定性脚本 / Maestro / 编译链 **已删除**。
>
> 现行设计以 **[SKILL.md](../SKILL.md)** 和 **[README.md](../README.md)** 为准；本文档保留作「为什么这么想」的历史记录。

> 调研基线：`awesome-phone-agents`（61 个项目，2026-11-30 数据）+ Maestro / Midscene / mobile-use 官方文档 + 本机环境实测
> 环境事实：Windows / AMD Ryzen 7 6800H / Java 17.0.13 / Node 24.21 / Python 3.13 / D 盘剩 207G
> 初版现状：无 adb、无 Android SDK、无连接设备（冷启动）——后续已装好 adb/Maestro/模拟器/真机

---

## 0. 一页结论

**这件事的本质不是「挑一个手机 Agent」，而是「造一条编译链」。**

自然语言用例是**概率性输入**（模型每次可能走不同路径），可重复复测的脚本是**确定性产物**（同一输入必须同一结果）。两者之间不存在"直接用"的关系，只存在"编译"的关系。所以真正要设计的是：

```
自然语言用例（人的意图）
   │  语义驱动执行，记录事实
   ▼
执行轨迹（trace：这一次发生了什么）
   │  编译：保留语义，丢弃物理
   ▼
确定性脚本（只依赖稳定锚点 + 显式断言 + 环境契约）
   │  多重独立回放验证
   ▼
VERIFIED 资产（可当回归底座，零模型成本运行）
```

**三个关键选型（结论先行）：**

| 层 | 选择 | 理由 |
|---|---|---|
| 确定性底座（回放） | **Maestro** | 单二进制、无障碍树驱动、YAML 纯文本资产、`clearState` 天然支持"新会话"、自带 `maestro mcp` 给探索期用。本机 Java 17 已就绪 |
| 语义驱动（探索+兜底） | **Midscene**（主）/ agent+MCP（备） | 视觉定位不依赖 UI 结构，抗改版；只需 npm，无需额外驱动 |
| 设备事实面 | **adb**（自建薄封装） | 复位、截图、层级 dump、logcat、包管理——断言的事实底座在这里，不在模型嘴里 |

**iOS 在 P0 不做**，只留接口。原因见 §2.5，不是能力问题，是物理约束问题（WDA 必须 macOS + Xcode）。

**北极星指标不是"通过率"，是「确定性覆盖率」**（deterministic ratio）：一条资产里不依赖大模型就能跑完的步骤占比。它同时度量了成本、速度和可信度。详见 §5。

**一条红线**：假通过 = 0。定位失效时自愈修好的脚本，**必须人工确认后才算通过**，不允许悄悄改绿。这条与本机已有的 `uisk` skill 是同一套职业约束。

---

## 1. 先把需求拆成四个真问题

你说的是"输入自然语言用例 → 在手机端执行 → 沉淀成可重复独立复测的脚本"。这句话拆开是四件事，每一件的难点完全不同：

| # | 子问题 | 真正的难点 | 判据 |
|---|---|---|---|
| 1 | **意图输入** | 人的自然语言里藏着大量隐含前提（"正常登录""一个有效的商品"），模型会替你脑补 | 用例必须能声明变量/前置/断言，而不是一段散文 |
| 2 | **设备执行** | 手机是黑盒 + 有状态 + 随时弹窗；输入法、动画、风控都在干扰 | 每一步有可回读的事实，而不是"点下去了" |
| 3 | **沉淀** | 轨迹 80% 是噪音（坐标、时间、随机数据），只有 20% 是锚点 | 产物里没有坐标、没有 sleep、没有隐式状态 |
| 4 | **独立复测** | "独立"包含**三重**独立性，大多数方案只做了第一重 | 见下 |

### 「独立复测」的三重独立性（这是最容易被做漏的地方）

| 维度 | 含义 | 怎么做到 | 常见偷懒 |
|---|---|---|---|
| 会话独立 | 新 app 进程、新登录态、无上次残留 | Maestro `launchApp: {clearState: true}`、`adb shell pm clear` | 只重启 app，缓存还在 |
| 设备独立 | 换机型/分辨率/系统版本/深色模式仍成立 | 至少 2 个 device profile 上回放 | 只在自己那台手机上绿 |
| 数据独立 | 换一套测试数据，不能依赖上一次的产物 | 变量化 + 数据准备/清理（API 或 UI 前置） | 用上一条用例产生的订单号 |

本机已有的 `uisk` 只做了「会话独立」（`script verify --repeat 3`）。移动端如果只做这一重，会出现**"3 轮全绿但是幻觉"**——因为三次跑的其实是同一台手机、同一份数据、同一个登录态。

---

## 2. 调研结论：生态是分层的，别在同一层里挑

### 2.1 五层地图

这份 awesome 清单收 61 个项目，但它们在**完全不同的层**。混着比较是没有意义的：

| 层 | 干什么 | 代表项目 | 对我们的价值 |
|---|---|---|---|
| **L0 设备层** | 连接、投屏、注入 | scrcpy、docker-android、skyadb | 直接用，尤其 scrcpy（看屏幕）+ adb |
| **L1 驱动层** | 把"点这个元素"翻译成系统调用 | **Maestro**、Appium、XCUITest、UiAutomator | **回放底座就在这层** |
| **L2 Agent 层** | 看屏幕 → 规划 → 执行循环 | Open-AutoGLM、MobileAgent、mobile-use、mobilerun、AppAgent | **探索期引擎**，不能当回放引擎 |
| **L2.5 语义驱动** | 自然语言 → 视觉定位，但**不规划多步** | **Midscene**、sim-use、arbigent | **探索期主力 + 回放兜底** |
| **L3 用例层** | 用例怎么写、怎么组织、怎么出报告 | Midscene Test、Maestro flows、arbigent | 借鉴，但我们要自己定 DSL |
| **L4 评测层** | 基准与模型能力 | AndroidWorld、MobileWorld、AppControlBench | 判断"这条路靠不靠谱"的依据 |

**关键认知：清单里被标为"给开发者测试自己的 App"的那 7 个项目（midscene / agent-device / argent / sim-use / arbigent / ios-simulator-mcp / docker-android），没有一个直接解决"NL → 可重复脚本"这件事。** 它们分别解决了执行、定位、设备接入、报告，但"沉淀"这一环是空的——那正是我们要造的东西。

### 2.2 三种代表架构，本质差异在"模型什么时候介入"

| 路线 | 代表 | 模型介入时机 | 回放时要不要模型 | 稳定性 | 成本 |
|---|---|---|---|---|---|
| **A. 确定性脚本** | Maestro、Appium | 只在**人写脚本**时（人不介入） | 不要 | 高（结构变才坏） | ≈0 |
| **B. 语义脚本** | Midscene、arbigent | **每次执行**都在定位/规划 | **要** | 中（抗结构变化） | 每步都付费 |
| **C. 现场 Agent** | Open-AutoGLM、mobile-use、MobileAgent | 每步都在规划下一步 | **要**（且要规划） | 低（路径不可复现） | 最高、最慢 |

三条路没有对错，只有用错地方：
- **C 是最强的"办事机器"**（mobile-use 在 AndroidWorld 上是 100%，Midscene 报 93.1%），但它每一次跑都是"现场发挥"。你要 300 条回归每天跑一遍，它既跑不起（钱/时间），也不给你稳定的红绿。
- **B 是很好的"探索器 + 兜底器"**，但 Midscene 自己的缓存文档说得很清楚：**元素定位缓存（XPath）只适用于 Web**，移动端每次回放仍然要调模型；而且 FAQ 明确写着"缓存是加速手段，不是保证长期稳定的工具"。也就是说 B 路线天生无法做到"零模型回放"。
- **A 是唯一能当回归底座的**，但它写不出来——业务同事不会写 YAML，研发也不想维护 300 个 flow。

**所以架构结论是必然的：C/B 当入口，A 当出口，中间必须有编译器。** 这不是设计偏好，是被三者的性质逼出来的唯一解。

### 2.3 关键判断一：纯视觉方案不能当回归底座

不是"视觉不准"，是三个工程理由：

1. **成本不可控**：一条 20 步的用例，每条 1 次截图+推理，100 条用例 × 每日 1 次 ≈ 2000 次视觉调用/天。模型便宜也架不住天天跑。
2. **时长不可控**：视觉定位每步几百毫秒到数秒，20 步 = 分钟级；确定性回放是秒级。CI 反馈时间差一个数量级。
3. **红绿不可信**：非确定性执行下，失败可能是"模型这次没认出来"，不是"app 坏了"。测试人员看两天就会失去信任，然后整套东西被弃用。

**结论**：视觉保留在"探索"和"兜底"两个位置，不进主回放路径。

### 2.4 关键判断二：纯确定性方案不能当用例入口

Appium/Maestro 的问题是**写不出来**：
- 写一条 flow 要人肉看层级、找 id、试选择器，一条用例 30–60 分钟；
- 改版一次坏一片，维护成本随用例数**超线性**增长；
- 业务方无法参与，测试资产永远卡在"会写代码的那两个人"身上。

**这正是 AI 该介入的地方**：不是替人跑用例，是替人**写**脚本。Maestro 官方已经把这个定位说穿了——`maestro mcp` 让你的 coding agent 操作真机、自己验证、然后"写成一个 YAML flow，跑通为止，这个 flow 就留在仓库里当确定性测试"。这句话就是我们整个 skill 的产品定义。

### 2.5 iOS 的现实：P0 不做

三条硬事实（都已核实）：

| 事实 | 出处 | 后果 |
|---|---|---|
| WebDriverAgent 需要 **macOS + Xcode + 签名** | Midscene iOS 文档："准备 macOS（iOS 开发与真机调试必需）" | Windows 上无法驱动 iOS 真机 |
| **Maestro 明确不支持物理 iOS 设备**（"Physical iOS devices are not yet supported"） | Maestro README | Maestro 的 iOS 只能跑模拟器，而模拟器也要 macOS |
| iOS 不允许普通 App 操作其他 App | awesome 清单"用之前先知道" | 纯手机端 Agent 路线不通 |

Windows 上想碰 iOS，只有三条路：

| 路径 | 成本 | 适用 |
|---|---|---|
| 云真机（BrowserStack / Sauce / AWS Device Farm / Testin / WeTest） | 按分钟计费，需网络稳定 | 回归矩阵，后期 |
| 团队自建 Mac mini 当 WDA 网关 | 一次性买机器 | 有稳定 iOS 测试需求时性价比最高 |
| 云 Mac 租用 | 中 | 临时验证 |

**决策**：P0/P1 只做 Android；架构上把 iOS 抽象成"一个 WDA endpoint（host:port）"，只要哪天真有 Mac 或云真机，L1 驱动层换个实现、指向远端 WDA 即可，用例和资产不用重写。**不要在项目第一天卡在 Xcode 签名上。**

---

## 3. 目标架构

### 3.1 三层 + 一条编译链

```
┌─────────────────────────────────────────────────────────────┐
│  L3 编排面（skill 的实体）：CLI + 命令面 + 退出码契约          │
│  doctor / case lint / explore / compile / verify / run /     │
│  promote / report / heal / quarantine / map                   │
└─────────────────────────────────────────────────────────────┘
        │                                      ▲
        ▼                                      │
┌───────────────────────┐        ┌───────────────────────────┐
│  L2 用例面             │        │  资产库                    │
│  cases/*.case.yaml     │  ───►  │  scripts/drafts/          │
│  （人写，NL 步骤）      │  编译   │  scripts/verified/        │
│  traces/*.json         │        │  （确定性 YAML + lock）    │
└───────────────────────┘        └───────────────────────────┘
        │                                      │
        ▼                                      ▼
┌─────────────────────────────────────────────────────────────┐
│  L1 驱动面（统一能力接口，两套实现可切换）                     │
│   ├─ 确定性驱动：Maestro / Appium      ← 回放主路径           │
│   └─ 语义驱动：Midscene / Agent+MCP    ← 探索 + 兜底          │
└─────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│  L0 设备面：adb 薄封装（连接/复位/截图/层级/日志/录制/安装）    │
└─────────────────────────────────────────────────────────────┘
```

### 3.2 L0 设备面：职责必须写死，不能散落

这层看起来无聊，但它决定"能不能独立复测"。必须提供：

| 能力 | 实现 | 为什么关键 |
|---|---|---|
| `list` / `connect` | `adb devices -l`、`adb connect` | 多设备时必须显式指定，否则打到错的手机上 |
| `reset --profile full\|app` | `pm clear` / 卸载重装 / 清缓存 / 重置权限 / 关通知 | 会话独立性 |
| `unlock` | `input keyevent 82` + `wm dismiss-keyguard` | 锁屏会让整轮跑挂 |
| `snapshot` | `uiautomator dump` + 截图 | **断言的事实来源** |
| `record` | `screenrecord` | 失败证据包 |
| `logs` | `logcat -d -v threadtime` | 崩溃/异常断言 |
| `props` | `getprop`、`wm size`、`wm density`、语言、时区 | 环境契约的指纹 |
| `ime` | 切换/禁用输入法 | 中文输入法改写英文输入（Midscene 文档亲口记录的坑） |

### 3.3 L1 驱动面：一个能力接口，两种实现

统一抽象（skill 内部 API）：

```
tap(selector)  fill(selector, value)  swipe(dir, from, to)
assert(expectation)  observe() -> {hierarchy, screenshot, activity}
waitFor(condition, timeout)  launch(appId, {fresh})
```

- **确定性实现**：Maestro CLI（`maestro test flow.yaml`）或 Appium（复杂场景备选：WebView 切 context、多点手势、跨 app）。
- **语义实现**：Midscene SDK（`aiTap` / `aiAct` / `aiAssert`）或 agent+MCP。

选 Maestro 当主确定性驱动，理由很实在：单二进制无驱动、YAML 是纯文本（diff 友好、可 code review）、选择器是**无障碍树**语义（text/id/relative/state）、`clearState` 直给新会话、本机 Java 17 就够。

### 3.4 L2 用例面：NL 与确定性**混写**

这是整个设计的核心决定。用例不是"要么全是自然语言、要么全是 YAML"，而是**同一条用例里两种步骤共存**：

```yaml
schemaVersion: "1.0"
id: ORDER-001
title: 用余额给指定商品下单，并校验订单状态
app: com.example.shop
tags: [smoke, order]

variables:
  product: { type: string, required: true }
  qty:     { type: integer, default: 1 }

preconditions:            # 环境契约：不满足就直接 SKIP，不算失败
  - device: { android: ">=12", language: zh-CN, darkMode: false }
  - app:    { state: fresh }        # clearState
  - data:   { fixture: login-user-a }  # 测试账号 + 已充值余额

steps:
  # 语义步骤：写意图，不写定位（探索期产物，后续可编译降级）
  - id: login
    ai: 用测试账号登录，如果出现引导页就跳过
    expect: 首页可见

  # 确定性步骤：已经编译过的，稳定锚点
  - id: search
    action: tap
    target: { text: 搜索 }
  - id: keyword
    action: fill
    target: { id: et_search }
    value: "${product}"
    expect: [{ type: valueEquals, value: "${product}" }]

  # 语义步骤：这种"判断类"的永远编译不成确定性动作，理应保留
  - id: pick-cheapest
    ai: 在结果里选价格最低且包邮的那一个
    expect: 商品详情页可见

  - id: submit
    action: tap
    target: { id: btn_buy_now, enabled: true }
    waitAfter: { type: visible, target: { text: 确认订单 }, timeoutMs: 10000 }
  - id: assert-status
    action: assert
    assertion: { type: textVisible, text: 待发货 }
```

**这个设计带来一个可量化的东西**：一条用例里 `ai` 步骤的占比。占比越低，资产越成熟：

```
determinismRatio = 1 - (ai 步骤数 / 总步骤数)
```

- 探索期：1.0 全是 ai 步骤（还没编译）
- 编译后：应该从 1.0 掉到 0.2 以下
- 达标资产：`determinismRatio >= 0.8`（即 80% 的步骤不碰模型）
- 如果一条用例编译后还是 0.8 的 ai 步骤 → 说明这个页面**不可测**，需要给研发提 testID 需求（见 §4.4）

### 3.5 L3 编排面：命令面与退出码

照搬本机 `uisk` 已经验证过的契约（因为那套被证明好用，且我们的读者已经熟悉）：

| 命令 | 作用 |
|---|---|
| `doctor` | 检查 adb / java / maestro / 模型 key / 设备 / 输入法 / 分辨率；BSK 式环境自检 |
| `device list\|connect\|reset\|snapshot\|record` | 设备面 |
| `case lint <case.yaml>` | 用例静态检查（变量声明、断言、前置） |
| `explore <case.yaml>` | 语义驱动逐步执行，产出 trace + 截图 + 层级快照 |
| `trace show\|diff <traceId>` | 看轨迹；diff 两次轨迹（判断"同一用例是不是走了不同路径"） |
| `compile --from <traceId>` | **轨迹 → 确定性脚本**（本项目的核心命令） |
| `script lint <id>` | 无坐标 / 无 sleep / 断言齐全 / 无明文凭据 / determinismRatio |
| `script verify <id> --repeat N [--profiles a,b]` | 多重独立回放：新会话 × 换数据 × 换设备 |
| `script promote <id> --reviewed-by <name>` | 达门槛晋级 VERIFIED |
| `run <id>` | 回归执行（确定性，可离线） |
| `heal <id>` | 定位失效时用 agent 重新定位，**产出 patch 待人工确认** |
| `report <runId>` | 报告 + 证据包 |
| `map` | （P2）页面地图/能力库 |

退出码契约（与 uisk 对齐，便于同一套 CI 集成）：

| 码 | 含义 |
|---|---|
| 0 | 通过 |
| 1 | 用例/断言失败 |
| 2 | 输入或 Schema 错误 |
| 3 | **环境问题**（无设备/adb 断开/驱动缺失/模型不可用） |
| 4 | 资产未验证或被策略阻止（如 determinismRatio 不达标就想当回归用） |
| 5 | 内部异常 |

`--json` 输出机器可读结果。**读 JSON，不抓文本。**

### 3.6 编译契约：轨迹 → 脚本的四道工序

这是整个项目技术含量最高的部分，也最容易被做糙。一条 trace 里有什么：

```jsonc
{ "stepId": "search", "intent": "点搜索框",
  "action": { "type": "tap", "x": 540, "y": 1876 },        // ← 噪音，必须丢
  "before": { "hierarchy": "...", "screenshot": "..." },
  "after":  { "hierarchy": "...", "screenshot": "..." },
  "candidates": [                                           // ← 从层级里反查出来的锚点
    { "id": "et_search", "text": "", "desc": "搜索", "bounds": "[108,1820][972,1932]" },
    ...
  ],
  "ts": "2026-12-02T17:20:31.402+08:00"                     // ← 噪音
}
```

**工序一：定位器提纯**
按稳定性排序，取第一个可用的，其余存为 fallback：

```
id (resource-id / accessibilityIdentifier)
  → accessibility label (content-desc)
  → text（注意 Maestro 的 text/id 默认是**正则**，特殊字符要转义）
  → relative（anchor 一个稳定标题，用 below/childOf 定位，解决同名歧义）
  → point（坐标，**lint 直接拒绝**，除非人工豁免并写理由）
```

丢弃：坐标、绝对时间戳、随机数据、拼音候选词。

**工序二：断言固化**（把隐含期望变成显式断言）
从 `before` 与 `after` 的**层级 diff** 反推"这一步实际改变了什么"，这是断言的候选来源：

| 动作类型 | 自动补的断言 |
|---|---|
| fill | 回读控件值 == 期望值 |
| tap 导航类 | 新页面出现"上一页没有的关键元素" |
| tap 提交类 | 出现成功/失败标志（按钮 disabled、toast、状态文字） |
| 任意 | `activity/package` 变化符合预期 |

**只从 diff 里取"新增的、稳定的、语义化"的节点**，不要写"页面上有 37 个 View"这种废话断言。每条断言落成结构化对象，可独立执行。

**工序三：环境契约生成**
把这次能跑通的**偶然条件**变成**显式前置**：

```yaml
preconditions:
  - device: { android: ">=12", language: "zh-CN", darkMode: false, fontScale: 1.0 }
  - app:    { state: fresh, version: "5.2.1" }
  - data:   { account: login-user-a, balance: ">=100" }
  - network: { env: test-api }
```

这是"可重复"的真正来源。**没有环境契约的脚本，只是"今天下午在这台手机上能过"的记录。**

**工序四：反脆弱化**
- `sleep 2000` → `waitFor(见某元素 / 某状态, timeout)`
- 固定商品名 → `${product}` 变量
- "列表第 3 个" → "价格最低且包邮的那个"（语义锚点）或"标题含 X 的那一行"
- 依赖上一条用例产出的数据 → 改为独立的数据准备（API fixture 或 UI 前置）

**四道工序都必须留下"编译报告"**（`compile-report.md`）：每步用了哪个定位器、补了哪些断言、哪些地方降级到了坐标/语义、哪些需要人工确认。**编译报告是给人 review 的，不是给人看的。**

---

## 4. 三个把方案从「能跑」拉到「可信」的机制

### 4.1 定位器链 + 降级计量

单个定位器一定会坏。工程上正确的做法不是"找一个永不变的选择器"（不存在），而是**一条链 + 计量**：

```
主定位器  ──失败──► 备选1 ──失败──► 备选2 ──失败──► 语义兜底（agent 重新定位）
                                                          │
                                                          ▼
                                                   产出 patch，待人工确认
```

每次回放记录"用了第几级"。这条数据非常有价值：

- 长期用主定位器 → 资产健康
- 频繁降到备选 → 页面在变，该更新资产
- 经常要语义兜底 → 这个页面**不可测**，缺 testID

### 4.2 三重独立复测与晋级门槛

状态机（与 `uisk` 同构，增加移动端维度）：

```
DRAFT ──explore──► EXPLORED ──compile──► COMPILED ──lint──► LINTED
                                                              │
                                                    verify --repeat 3
                                                              ▼
                                                        REPLAY_PASSED
                                                              │
                                             门槛 + 人工 review  ▼
                                                          VERIFIED
                                                    （可当回归底座）
                                        ┌─────────────────────┴────────┐
                                        ▼                              ▼
                                   QUARANTINED                    DEPRECATED
                                 （不稳定，暂停入 CI）           （功能变更，下线）
```

**晋级门槛（建议值，可调）**：

| 条件 | 门槛 | 为什么 |
|---|---|---|
| 独立回放轮次 | ≥ 3 轮全绿 | 排除偶然 |
| 新会话数 | ≥ 2（`clearState` + 重登录） | 会话独立 |
| 设备档案数 | ≥ 2（P1 起强制） | 设备独立 |
| 数据集数 | ≥ 2 | 数据独立 |
| determinismRatio | ≥ 0.8 | 成本与速度可控 |
| 定位器级别 | 主定位或备选1 ≥ 90% | 不靠兜底混过去 |
| 人工 review | 必须 | `promote --reviewed-by` |

`REPLAY_PASSED` **不等于**稳定资产。只有 `VERIFIED` 才能进 CI 当回归。这条要写在 skill 的硬性规则里，否则一定会有人拿 CANDIDATE 去跑回归然后误判。

### 4.3 证据包与「假通过」红线

每次失败必须产出**证据包**，否则测试人员不会认，最后还是要人肉复现，工具就退化成"AI 帮忙点一遍"：

```
reports/<runId>/
├── report.md / report.json / junit.xml     # 给人看 / 给机器读 / 给 CI
├── execution.log.jsonl                     # 逐步事实
├── screenshots/<step>-before.png / -after.png / <step>-failed.png
├── hierarchy/<step>.xml                    # uiautomator dump，本次的界面事实
├── logcat/<step>.log                       # 崩溃/异常
├── video/run.mp4                           # screenrecord
└── trace.json                              # 完整轨迹，可回放复盘
```

**红线（写进 SKILL.md，不许绕）**：

1. **假通过 = 0**。断言没通过就是失败，不许"重试到绿"。
2. **自愈必须人工确认**。`heal` 产出的是 patch + 证据，不是"已修复"。
3. **不许用坐标代替定位器**（lint 拦；豁免要写理由 + 人工签）。
4. **不许 `sleep`**（要等就 `waitFor` 一个条件）。
5. **VERIFIED 才能进 CI**。
6. **不写明文凭据**（只允许 `${变量}`）。

### 4.4 「可测性报告」——被低估的高杠杆功能

跑了几十条用例后，你会得到一份极有价值的数据：**哪些页面/控件根本无法稳定定位**。

```
可测性报告（可测性 = 有稳定 id/desc 的控件占比）
├── 页面 A：32 个可交互控件，28 个有 testID → 良好
├── 页面 B：15 个可交互控件，0 个有 testID，全靠 text → 风险
├── 页面 C：Flutter 渲染，无障碍树几乎为空 → 只能视觉，成本 5×
└── 支付页：FLAG_SECURE，截图黑屏 → 视觉方案不可用
```

这份报告可以直接变成给研发的工单。**它把"测试不稳定"这个问题从 QA 侧转成研发侧的输入**——这是整件事 ROI 最高的一个副产品，成本极低（解析层级就行），建议放进 P1。

---

## 5. 指标：怎么量化「沉淀住了」

| 指标 | 定义 | 目标 |
|---|---|---|
| **确定性覆盖率** | 1 − (ai 步骤/总步骤)，按用例加权 | ≥ 0.8（北极星） |
| 编译成功率 | explore 成功 → compile 成功且 lint 通过 的比例 | ≥ 80% |
| 回放通过率 | VERIFIED 资产在干净环境下的通过率 | ≥ 95% |
| **假通过** | 应为失败却判通过 | **= 0（红线）** |
| 假失败 | 资产没问题但判失败（flaky） | ≤ 5% |
| 首次编译耗时 | NL 用例 → VERIFIED 的人力时间 | ≤ 30 min |
| 单次全量成本 | 一条用例一次执行的钱 + 时长 | 确定性回放 ≈ 0；语义步骤单独计量 |
| 资产半衰期 | 从 VERIFIED 到首次因 UI 变更失效的天数 | 监控趋势，越长越好 |
| MTTR | 从失败到定位原因的时间 | 有证据包后应 < 15 min |

**特别说明为什么"假通过"是红线**：一旦有假通过，整个回归套件的绿色就失去了信息量，团队会重新开始人工验证，工具的投资全部白费。宁可假失败（多看一眼），不可假通过（漏掉 bug）。

---

## 6. 分阶段路线

### P0 · 打通闭环（约 1–2 周，单人）

目标：**一条真实用例，从自然语言到 VERIFIED，3 轮独立回放全绿。**

| # | 任务 | 产出 | 验收 |
|---|---|---|---|
| 1 | 环境基座 | platform-tools（adb）、Android SDK cmdline-tools、1 台真机或 1 个模拟器、Maestro CLI、Midscene | `doctor` 全绿，`adb devices -l` 看到 `device` |
| 2 | 设备面 | adb 薄封装：reset/snapshot/record/logs/ime | `device reset` 后 app 状态可复现 |
| 3 | 用例 DSL + lint | `case.yaml` schema + `case lint` | 一条用例能 lint 通过 |
| 4 | 探索 | `explore`：语义驱动执行 + 逐步 trace | 一条 8 步用例跑通，trace 有完整层级+截图 |
| 5 | 编译（半自动即可） | `compile`：定位器提纯 + 断言固化 + 环境契约 + 编译报告 | 产出可跑的 Maestro YAML，坐标 = 0，sleep = 0 |
| 6 | 验证 | `verify --repeat 3`（新会话） | 3 轮全绿 |
| 7 | 晋级 + 回归 | `promote` / `run` / `report` | 报告含证据包，junit 可被 CI 消费 |

**P0 允许"人工在环"**：compile 可以是"agent 生成 + 人 review"，不必全自动。全自动编译是 P1 的目标。

冷启动具体命令（本机已验证网络可达）：

```powershell
# 1. platform-tools
curl.exe -LO https://dl.google.com/android/repository/platform-tools-latest-windows.zip
Expand-Archive platform-tools-latest-windows.zip -DestinationPath D:\Android
# 2. Maestro（需 Java 17，本机已有 17.0.13）
#    Windows 原生安装，见 https://docs.maestro.dev/maestro-cli/how-to-install-maestro-cli
# 3. Midscene（Node 24 已就绪）
npm i -D @midscene/android
# 4. 设备：真机开「USB调试」+「USB调试(安全设置)」（小米/vivo/OPPO 必须开第二项，否则 INJECT_EVENTS）
adb devices -l
```

### P1 · 从能跑变可信（约 2–4 周）

- 设备档案矩阵（≥2 机型 / 分辨率 / 系统版本），`verify --profiles`
- 数据独立性：fixture 注入（API 造数 + 清理）、账号池
- 断言分级（blocking / warning）、flaky 隔离（quarantine 自动规则）
- `heal`：定位失效 → agent 重定位 → 出 patch → 人工确认
- 编译报告的人机协作界面（哪些待确认，一键接受/拒绝）
- **可测性报告**（§4.4）
- CI 接入：本地模拟器 or 真机池，出 junit
- 成本计量：每次 run 的模型调用次数与金额

### P2 · 规模化（按需）

- 页面地图 / 能力库（把登录、加购、下单抽成参数化 capability —— 这是脚本从 10 条到 300 条唯一活得下来的方式）
- 跨 app 流程（跳转微信/支付宝）
- iOS（云真机 or Mac 网关，L1 换实现即可）
- 性能与稳定性采集（启动耗时、帧率、内存、崩溃率）
- 与需求/缺陷系统联动

---

## 7. 风险与对策（都是实测过的坑）

| 风险 | 现象 | 对策 |
|---|---|---|
| **品牌机注入权限** | `SecurityException: INJECT_EVENTS` | 开发者选项里同时开「USB调试」+「USB调试(安全设置)」/「禁止权限监控」。小米/vivo/OPPO 必踩 |
| **FM 截屏黑屏** | `FLAG_SECURE` 页面（支付/密码）截图全黑 | 这类页面**只能靠层级**，视觉方案不可用；在可测性报告里单列 |
| **输入法改写** | 输入英文变成拼音候选词、乱序、漏字 | 固定/禁用第三方输入法；优先用 `adb shell input` 或 Maestro 的文本通道；输入后**必须回读校验** |
| **收起键盘丢输入** | 键盘收起发 ESC，输入框被清空 | 别用"收起键盘"触发提交；改用按钮点击 |
| **Flutter / Canvas / 游戏** | 无障碍树几乎为空 | 只能视觉；成本 ×5，且在可测性报告标红。v1 明确不支持游戏 |
| **WebView 内嵌** | 层级里只有一个 WebView | Maestro 支持有限；Appium 切 context 是备选驱动的主要理由 |
| **系统弹窗** | 电量低/系统更新/权限弹窗打断 | `device reset` 里统一预处理；explore 阶段把弹窗处理**编译进前置** |
| **风控与合规** | 频繁自动化触发风控、账号受限 | 只用测试账号；不要跑真实支付；控制频率；不在生产环境跑 |
| **数据外泄** | 截图里有手机号/余额/验证码 | 云端模型前打码；敏感场景用本地模型；测试数据用假数据 |
| **AMD 上的模拟器** | 模拟器启动失败/极慢 | 本机是 Ryzen 6800H，需开 WHPX 或装 AEHD；**建议真机优先，模拟器只做 CI 补充** |
| **docker-android 误区** | 想在 Windows 上用 docker-android | 它需要 Linux KVM，Windows 上不可行。别在这上面浪费时间 |

---

## 8. Skill 的落地形态

遵循本机已有约定（`uisk`、`ui-menu-graph` 都是 `skills/<name>/SKILL.md` 单文件，指向一个外部 CLI 仓库）：

```
D:\workplace\mobile_ai_test\           ← CLI 仓库（本目录）
├── mtest.cmd                          ← 入口，对齐 uisk.cmd
├── src/
│   ├── cli.ts                         ← 命令面 + 退出码
│   ├── device/                        ← L0 adb 薄封装
│   ├── driver/
│   │   ├── maestro.ts                 ← 确定性驱动
│   │   └── semantic.ts                ← Midscene / agent
│   ├── compile/                       ← 编译器四道工序（核心）
│   ├── verify/                        ← 三重独立性回放
│   └── report/                        ← 证据包
├── cases/                             ← 人写的 NL 用例
├── traces/                            ← 探索轨迹（事实记录）
├── scripts/{drafts,verified}/         ← 候选 / 稳定资产
├── profiles/                          ← 设备档案（机型/系统/分辨率）
├── reports/<runId>/                   ← 报告 + 证据包
└── docs/                              ← 本文件 + 踩坑记录
```

然后在 harness 的 skills 目录下放一个 `mobile-app-test/SKILL.md`，内容对齐 `uisk` 的结构：

1. **先做三件事**（否则一定失败）：adb 在 PATH、设备已授权、模型 key 已配
2. **命令与退出码表**
3. **标准流程**：doctor → case lint → explore → compile → script lint → verify → promote → run
4. **硬性规则**（§4.3 的六条红线）
5. **用例怎么写**（§3.4 的混写 DSL，带完整示例）
6. **各技术栈/机型的已知行为**（把 §7 的坑表搬进去，这是 skill 最值钱的部分）
7. **产物位置**

**注意：`SKILL.md` 的价值不在命令说明，在"实测踩过的坑"。** `uisk` 之所以好用，是因为它写了"ExtJS 的 `<a role=button>` 在 Chrome+0.4.2 下会拒绝鼠标点击"这种只有跑过才知道的事。手机端的对应物就是 §7 那张表——所以**跑一条用例就更新一次这张表**。

---

## 9. 需要你拍板的 5 件事

| # | 决策点 | 选项 | 我的建议 |
|---|---|---|---|
| 1 | **被测对象** | 有真实 app 包吗？有测试环境/测试账号吗？还是先拿公开 app（如计算器/联系人）练手？ | P0 用你们自己的 app；没有就先拿系统联系人 app 练闭环 |
| 2 | **设备** | 真机（型号？）还是模拟器？ | 真机优先（贴真实体验），模拟器只做 CI |
| 3 | **模型** | 用哪家？（影响 Midscene 配置与隐私边界） | 选一家能接受"截图外发"的；敏感就先本地模型 |
| 4 | **资产形态** | 最终脚本用 Maestro YAML / Appium+pytest / 自家 DSL 编译产物？ | **Maestro YAML 为主**（团队易读、diff 友好），Appium 留作备选驱动 |
| 5 | **iOS 优先级** | P0/P1 都不做 iOS？ | 不做，只留 WDA endpoint 接口 |

---

## 附：调研资料来源

- `awesome-phone-agents` 仓库（61 项目清单，含 `data/tools.yaml` 结构化数据与自带 `phone-agent-finder` skill）—— https://github.com/DU8866-nice/awesome-phone-agents
- Maestro README / Selectors / launchApp 文档 —— https://github.com/mobile-dev-inc/maestro ，https://docs.maestro.dev
- Midscene README / Android 平台 / iOS 平台 / 缓存机制文档 —— https://github.com/web-infra-dev/midscene ，https://www.midscenejs.com/zh/caching
- mobile-use README（AndroidWorld 100%）—— https://github.com/minitap-ai/mobile-use
- 本机环境实测：adb/SDK 缺失、Java 17.0.13、Node 24.21、Python 3.13、网络可达性（npm/pypi/dl.google.com/github 均通）

> 本地已存档的原始材料：`research/awesome-phone-agents-README.md`、`research/midscene-README.md`、`research/maestro-README.md`、`research/mobile-use-README.md`
