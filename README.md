# mobile-app-test

手机端 AI 测试 skill —— **DSH 原生 + 语义资产**架构。

> 自然语言写用例 → agent 看屏执行 → 事实沉淀成「语义资产」→ 资产重放与自愈，越用越准。

---

## 一、它解决什么问题

手机 UI 自动化测试长期有三个痛点：

1. **脚本脆弱**：元素定位器（id/text/xpath/坐标）一改 UI 就失效，维护成本高。
2. **用例难复用**：一条用例写死一个流程，换机型/换文案就废。
3. **断言不可信**：很多"AI 测试"用模型描述来当断言，模型说"成功了"就算过——**造假**。

本 skill 的答案：**不让模型决定对错，让设备事实决定对错；不把用例编译成脚本，而把执行的经验沉淀成可重放的语义资产。**

---

## 二、技术路线（为什么这么设计）

### 核心判断

**agent 自己就是"语义驱动"**。它有多模态视觉（`read_image`），能直接看截图做决策；`mtest` 只提供两样东西——

- **手**：`mtest device`（截图 / 点击 / 输入 / 读层级 / 清数据）
- **记忆**：语义资产库（意图 → 锚点 → 断言 → 前置 → 观测）

### 为什么不用 Maestro / 确定性脚本

初版曾用"NL → 编译成 Maestro 确定性脚本"的路线。实践后废弃，因为：

- 编译成脚本要**定位器提纯**（坐标→id/text），是整个系统里**代价最高、最脆**的一环；
- 脚本**最脆**——UI 一变就失效，还得重写；
- 高频冒烟才值得付这个代价，绝大多数用例没必要。

**语义资产**（意图 + 锚点候选 + 断言）才是低成本、抗变化的沉淀物。

### 为什么不用独立 VLM / Ollama

DSH 的 `deepseek-flash` 本身就是多模态，DSH 的 `PromptContentPart` 原生支持 `type:'image'`。所以 agent 直接用**自身视觉**看屏即可——不需要再挂一个本地小模型（Ollama）或单独配 VLM API。鉴权、多模态全由 DSH 提供。

### 断言落在哪

**设备事实**：截图、界面层级（uiautomator dump）、activity。**绝不落在"模型说好了"。**

---

## 三、安装 / 前置

```powershell
# 1. adb（Android SDK platform-tools），且设备已授权
adb devices   # 应看到 <serial>  device

# 2. Node ≥ 22
node --version

# 3. 入口
D:\workplace\mobile_ai_test\mtest.cmd --help
```

- 真机需开「USB 调试」+「USB 安装」（小米/vivo/OPPO 还要「USB 调试(安全设置)」）。
- adb 不在 PATH 也没关系：本工具会按 `MTEST_ADB` → PATH → SDK 常见路径自动查找。
- 作为 DSH skill 使用：`SKILL.md` 已注册到 `harness/skills/mobile-app-test/`。

---

## 四、命令

| 命令 | 作用 |
|---|---|
| `doctor` | 环境自检（adb / 设备 / 资产库） |
| `device list <serial>` | 列设备 |
| `device shot <serial> --out <png>` | 截图（给 agent `read_image` 看） |
| `device tap <serial> --x <n> --y <n>` | 点击 |
| `device input <serial> --text <s>` | 输入文本 |
| `device find <serial> --kind text\|id\|desc --value <v>` | 按锚点找元素 → 输出 `x y` |
| `device dump <serial> [--out <xml>]` | 读界面层级 |
| `device reset <serial> --pkg <pkg>` | 清 app 数据（新会话） |
| `standardize <case.yaml>` | **执行前预检**：缺前置/断言/匹配不到资产就停 |
| `asset import --case <case.yaml>` | 用例 → 流程资产 |
| `asset list/show --app <pkg>` | 查看资产库 |
| `sediment observation --app --flow --result pass\|fail [--note]` | 沉淀观测 |
| `sediment anchor --app --page --intent --kind --value [--miss]` | 沉淀锚点命中/失效 |
| `replay plan --app <pkg> --flow <id>` | 从资产库生成重放计划 |
| `report list/show <runId>` | 证据包 |
| `web --port 8090` | 本地面板（用例/资产/报告/实时屏幕） |

退出码：`0` 通过 / `1` 用例失败 / `2` 输入错误 / `3` 环境问题 / `4` 策略阻止 / `5` 内部异常。

---

## 五、使用指南：标准工作流

### 0. 标准化 —— 第一道关卡

```powershell
mtest standardize cases\<ID>.case.yaml
```

缺前置 / 缺断言 / 意图在资产库匹配不到 → 报 `missing`。**停下问人，不脑补。**

### 1. 登记流程资产

```powershell
mtest asset import --case cases\<ID>.case.yaml
```

生成 `assets/apps/<pkg>/flows/<ID>.yaml`（意图步骤 + 断言 + 前置）。

### 2. 探索（agent 驱动）

对每个意图步骤，重复：

1. `mtest device shot <serial> --out dumps/s1.png`
2. **`read_image dumps/s1.png`** ← agent 看图，决定点哪里
3. `mtest device tap <serial> --x <x> --y <y>`
4. 记下这一步用的锚点：
   `mtest sediment anchor --app <pkg> --page <page> --intent "<语义>" --kind text --value "<值>"`
5. 校验断言（`device dump` 或再截图 + `read_image` 确认）

### 3. 沉淀

```powershell
mtest sediment observation --app <pkg> --flow <ID> --result pass
```

### 4. 重放（下次）

```powershell
mtest replay plan --app <pkg> --flow <ID>
```

每个意图给出**锚点候选（按稳定性排序）**。对每步：

- 有锚点 → `mtest device find --kind text --value "..."` → 拿到坐标 → `device tap`
- 锚点失效（find 失败）→ `device shot` + `read_image` 看图兜底 → tap →
  `sediment anchor --miss` 记旧锚点失效，`sediment anchor` 记新锚点（**自愈**）
- 全部失败 → **停下报告，不猜**

### 5. 自愈边界（重要）

- 只允许**换锚点**（资产库已有候选，或重定位出的新锚点）；
- **绝不允许改断言**；
- 每次自愈**留痕**（`--note` 记"为什么失效、换成什么、谁确认"）；
- 连续失效的锚点降权，连续命中的升权——资产自己会"长大"。

---

## 六、资产库结构（分开存、可共享）

```
assets/                          # 独立目录，可单独 git 仓库、团队共享
├── library/elements.yaml        # 全局通用元素词典（跨 app）
└── apps/<pkg>/
    ├── pages/<page>.yaml        # 元素锚点：intent → [{kind,value,hits,misses}]
    └── flows/<ID>.yaml          # 意图步骤 + 断言 + 前置 + 观测
```

可用 `MTEST_ASSETS_DIR` 指向别处（如单独的资产仓库）。

元素锚点带稳定性统计：

```yaml
element:
  intent: 搜索框
  anchors:
    - { kind: resource-id, value: "et_search", hits: 42, misses: 1 }
    - { kind: text,        value: "搜索",      hits: 30, misses: 3 }
    - { kind: vision,      value: "放大镜图标", hits: 5,  misses: 0 }
```

重放按 `hits/(hits+misses+1)` 排序，优先用最稳的锚点。

---

## 七、硬性规则（违反就是造假）

- **缺前置/断言：停下问人，不脑补。**
- **断言落在设备事实**（截图 / 层级 / activity），不落"模型说好了"。
- **自愈只换锚点、不改断言**，且必须留痕。
- **重放优先锚点，失效才看图**；连续失效降权。
- **资产分开存、可共享**：`assets/` 独立目录，可单独版本管理。

---

## 八、开发 / 自测

```powershell
node scripts\selftest.mjs          # 设备面 + XML + 用例校验
node scripts\selftest-assets.mjs   # 资产库 + 标准化 + 重放/沉淀
pwsh scripts\e2e-mock.ps1          # 离线端到端（mock adb，不依赖真机）
```

目录：

```
src/
├── cli.ts            命令分发
├── device.ts         adb 薄封装 + 纯函数解析
├── executor.ts       tap / typeText / findElement
├── assetlib.ts       语义资产库（存储/稳定性/自愈/观测）
├── standardize.ts    执行前预检
├── replay.ts         重放计划 + 沉淀
├── report.ts         证据包
├── web.ts            本地面板
└── commands/         device / standardize / asset / sediment / replay / report / web
```

设计文档：[docs/mobile-ai-test-route.md](docs/mobile-ai-test-route.md)（初版设计记录，部分已废弃，见文首变更声明）。
