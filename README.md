# mobile-app-test

手机端 AI 测试 —— **DSH 原生 agent + 语义资产库**架构。

> 用自然语言写用例 → agent 自己看屏执行 → 事实沉淀成「语义资产」→ 下次按资产重放，失效才看图自愈。
> 不编译脚本，不接独立 VLM，断言只认设备事实。

**当前状态**：19 条用例（13 条数币 App + 6 条其他），13 条数币用例 **9 通过 / 4 阻塞**；资产库 14 流程 / 24 页面 / 165 锚点 / 24 条已知坑；28 条步骤级执行记录。

---

## 一、它解决什么问题

手机 UI 自动化测试长期有三个痛点：

1. **脚本脆弱**：定位器（id / text / xpath / 坐标）一改 UI 就失效，维护成本高。
2. **用例难复用**：一条用例写死一个流程，换机型 / 换文案就废。
3. **断言不可信**：很多「AI 测试」拿模型的话当断言，模型说「成功了」就算过——**造假**。

本项目的答案：

- **不让模型决定对错，让设备事实决定对错**（截图 / 层级 / activity）；
- **不把用例编译成脚本，而把执行经验沉淀成可重放的语义资产**。

---

## 二、技术架构

### 2.1 分层

```
┌─────────────────────────────────────────────────────────────┐
│  Agent 层（DSH deepseek-flash，多模态）                        │
│  看屏 read_image → 决策点哪 → 校验 → 记录                      │
└───────────────┬─────────────────────────────────────────────┘
                │ 只通过 CLI 交互
┌───────────────▼─────────────────────────────────────────────┐
│  能力层  mtest（Node 24 原生 TS，无框架依赖）                   │
│  device  截图/点击/输入/层级/清数据   ← 手                       │
│  kb + secure-input  FLAG_SECURE 坐标盲点  ← 绕过防注入            │
│  standardize  执行前预检（缺前置/断言/资产就停）                  │
└───────┬───────────────────┬───────────────────┬──────────────┘
        │                   │                   │
┌───────▼──────┐   ┌────────▼────────┐   ┌──────▼─────────────┐
│  资产层       │   │  数据层          │   │  证据层             │
│  assets/     │   │  data/testdata  │   │  reports/<runId>/  │
│  意图→锚点    │   │  verified 标记   │   │  每步截图+状态+备注  │
│  断言/前置    │   │  @id.field 引用  │   │  report.md          │
│  观测/已知坑  │   │  data lint      │   │  按用例归纳          │
└───────┬──────┘   └────────┬────────┘   └──────┬─────────────┘
        └───────────────────┴───────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────────┐
│  展示层  mtest web（本地面板，苹果风 6 tab）                    │
│  用例 / 资产(流程·页面·坑) / 测试数据 / 键盘表 / 报告 / 实时屏幕   │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 核心判断：agent 自己就是「语义驱动」

它有多模态视觉（`read_image`），能直接看截图做决策；`mtest` 只提供两样东西：

- **手**：`mtest device`（截图 / 点击 / 输入 / 读层级 / 清数据）
- **记忆**：语义资产库（意图 → 锚点 → 断言 → 前置 → 观测）

### 2.3 为什么不用 Maestro / 确定性脚本

初版走过「NL → 编译成 Maestro 脚本」的路线，实践后废弃：

- 编译要**定位器提纯**（坐标 → id/text），是整个系统里**代价最高、最脆**的一环；
- 脚本**最脆**——UI 一变就失效，还得重写；
- 高频冒烟才值得付这个代价，绝大多数用例没必要。

**语义资产**（意图 + 锚点候选 + 断言）才是低成本、抗变化的沉淀物。

### 2.4 为什么不用独立 VLM / Ollama

DSH 的 `deepseek-flash` 本身多模态，`PromptContentPart` 原生支持 `type:'image'`。agent 直接用**自身视觉**看屏，不需要再挂本地小模型或单独配 VLM API——鉴权、多模态都由 DSH 提供。

### 2.5 四层资产模型

| 层 | 存什么 | 谁消费 |
|---|---|---|
| **flows** | 意图步骤 + 断言 + 前置 + 经过的页面 + 执行观测 | 标准化、重放、面板 |
| **pages** | `intent → [{kind, value, hits, misses, lastSeen}]` | 重放找锚点、自愈 |
| **known-issues** | 踩过的坑，带 `scopes`（global / page: / flow: / kb:） | 按需加载，避免重复踩 |
| **kb** | FLAG_SECURE 安全键盘的字符坐标表（按分辨率绑定） | `secure-input` 盲点输入 |

### 2.6 数据层：测试数据是「唯一真相源」

`data/testdata.yaml` 管账号 / 钱包 / 金额 / 键盘 / 设备，三条硬规矩：

1. **一条真实实体只登记一次**（一个手机号 = 一条 account，钱包/余额/等级挂在它下面）；
2. **`verified: true` 才代表真机核实过**，没核实的字段不许当结论；
3. **用例里写 `@<id>.<field>` 引用，不抄值**——抄一份就多一个漂移点。

`mtest data lint` 会抓：重复 id、非法标签、等级与 tags 打架、重复手机号、悬空归属、身份证校验位、银行卡 Luhn、密码与统一口令不一致。

### 2.7 证据层：步骤级、按用例归纳

每次执行生成 `reports/<runId>/`：`meta.json`（含 caseId）+ `steps.json` + `report.md` + 每步截图。
状态三态：**pass / fail / blocked**——前置不满足记 blocked，不算失败。

面板与 `mtest report cases` 都按**用例**归纳：一行一个用例，点进去看它的历史执行记录，再点某次看步骤级截图。没执行过的用例也会出现（显示「未执行」），新加的用例文件自动进列表。

### 2.8 按需加载，不把整库塞进上下文

```powershell
mtest context --app cn.gov.pbc.dcep --flow DCEP-TRANSFER-WALLET-001
# → 该流程的意图 + 4 个页面锚点 + 2 张键盘表 + 相关坑（按 scopes 过滤）+ 已解析的测试数据
```

一次只给一条流程需要的东西，而不是整个资产库。

---

## 三、优势

### 3.1 对比

| | 传统脚本（Appium/Maestro） | 纯 VLM 点屏 | **本项目** |
|---|---|---|---|
| 用例形态 | 代码/DSL，编译成脚本 | 每次现推 | 自然语言 + 意图 |
| 抗 UI 变化 | 差，定位器一改就废 | 好但每次重推 | **好**：锚点候选 + 命中率排序，失效才看图 |
| 成本 | 写脚本贵 | 每步都要大模型推理，贵 | **首次探索贵，之后重放便宜** |
| 断言可信 | 可信 | **不可信**（模型说了算） | **可信**（截图/层级/activity） |
| 经验沉淀 | 无 | 无 | **有**：资产越跑越准 |
| 安全性页面 | 卡死 | 卡死 | **有解**：FLAG_SECURE 坐标盲点 |
| 可追溯 | 日志 | 日志 | **步骤级截图 + 备注 + 报告** |

### 3.2 六条实打实的优势

1. **资产会「长大」**：每次执行都在沉淀锚点（hits/misses）、断言、已知坑。这一轮把页面从 11 补到 24、锚点 38 补到 165 后，13 条用例 94 步里 **93 步能直接匹配到资产**，不用再探索。
2. **自愈有边界，不糊弄**：只允许换锚点，**绝不允许改断言**，每次自愈留痕（为什么失效、换成什么、谁确认）。避免「跑绿了但其实是假的」。
3. **数据单一真相源**：用例引用 `@id.field`，改一处全生效；`data lint` 把「把待查事实写成确定值」这类错误挡在门外（这轮就抓到过账号和钱包归属记反、等级自相矛盾）。
4. **失败也留证据**：跑不通就记 blocked/fail 并写清原因（比如「手机银行测试版未选环境未登录」「钱包编号不存在」），不做假绿。
5. **安全键盘可自动化**：登录/支付密码走 CFCA 安全控件，截图黑屏、`input text` 被拒——用坐标盲点表 + 页面跳转判据解决。
6. **一套命令贯穿**：预检 → 执行 → 记录 → 报告 → 面板查看，退出码是契约（0 通过 / 1 失败 / 2 输入错 / 3 环境 / 4 策略 / 5 内部），便于接 CI。

---

## 四、能力边界（不吹的地方）

| 场景 | 现状 |
|---|---|
| **FLAG_SECURE 密码页** | 截图黑屏，只能用坐标盲点；键盘表里没有的字符打不出来（当前 login 表只校准了 q/w/1/2） |
| **H5 页面** | 无障碍树读不到内容（xml 只有几 KB），要用 activity 或视觉兜底 |
| **Huawei 限制** | uiautomator2 server 被「应用未备案」拦截，走纯 adb |
| **第三方 App 联动** | 拉起手机银行要靠对方 App 已登录；未初始化时白屏，只能记 blocked |
| **模型依赖** | 探索阶段依赖 agent 视觉判断，坐标换算容易出错（预览 837×1890 vs 实际 1260×2844，需 ×1.505） |

---

## 五、快速开始

```powershell
# 1. adb（Android SDK platform-tools），设备已授权
adb devices          # 应看到 <serial>  device

# 2. Node ≥ 22（本机用的 24，原生 TS type-stripping）
node --version

# 3. 入口
D:\workplace\mobile_ai_test\mtest.cmd --help
```

- 真机需开「USB 调试」+「USB 安装」（小米/vivo/OPPO 还要「USB 调试(安全设置)」）。
- adb 不在 PATH 也没关系：按 `MTEST_ADB` → PATH → SDK 常见路径自动查找。
- 作为 DSH skill 使用：`SKILL.md` 已注册到 `harness/skills/mobile-app-test/`。

---

## 六、命令速查

| 命令 | 作用 |
|---|---|
| `doctor` | 环境自检（node / adb / 设备 / 资产 / **测试数据**） |
| `device list\|shot\|tap\|input\|find\|dump\|reset\|props` | 设备操作（find 用 kind text/id/desc） |
| `standardize <case>` | **执行前预检**：缺前置/断言/意图匹配不到/引用失效/掩码值/键盘表不存在，一律拦下 |
| `asset list\|show\|import` | 资产查看 / 用例登记为流程 |
| `sediment anchor\|observation` | 沉淀锚点命中或失效 / 执行观测 |
| `replay plan --app --flow` | 按资产生成重放计划（锚点按稳定性排序） |
| `context --app --flow` | **组装最小上下文包**（流程+页面锚点+键盘+相关坑+已解析数据） |
| `data list\|get\|tags\|lint` | 测试数据按标签取用 / 整库自检 |
| `kb list\|show\|set` | 安全键盘坐标表 |
| `secure-input --app --keyboard --text` | 坐标盲点输入（绕过 FLAG_SECURE 防注入） |
| `record start\|step\|finish` | 步骤级记录（`--case` 归属用例，每步截图+状态+备注） |
| `report list\|cases\|show` | 报告列表 / **按用例归纳** / 单次详情 |
| `issue add\|list` | 已知坑记录与查看（带作用域） |
| `web --port 8090` | 本地面板 |

退出码：`0` 通过 / `1` 用例失败 / `2` 输入错误 / `3` 环境问题 / `4` 策略阻止 / `5` 内部异常。

---

## 七、标准工作流

### 0. 标准化 —— 第一道关卡

```powershell
mtest standardize cases\<ID>.case.yaml
```

缺前置 / 缺断言 / 意图匹配不到 / `@引用` 悬空 / 值是掩码 / 键盘表不存在 → 报 `missing`。**停下问人，不脑补。**

### 1. 登记流程资产

```powershell
mtest asset import --case cases\<ID>.case.yaml
```

### 2. 探索（agent 驱动）

对每个意图步骤：截图 → **`read_image` 看图决定点哪** → 点击 → 记锚点 → 校验断言。

### 3. 沉淀

```powershell
mtest sediment observation --app <pkg> --flow <ID> --result pass
mtest record start --name "DCEP-XXX-001 …" --app <pkg>   # 步骤级证据
```

### 4. 重放（下次）

```powershell
mtest replay plan --app <pkg> --flow <ID>
```

有锚点 → `device find` → 点击；锚点失效 → 截图看图兜底 → 记 `--miss` 并记新锚点（自愈）；全失败 → **停下报告**。

### 5. 自愈边界（重要）

- 只允许**换锚点**；**绝不允许改断言**；
- 每次自愈**留痕**；连续失效降权、连续命中升权。

---

## 八、目录结构

```
mtest.cmd                      CLI 入口
src/
├── cli.ts                     命令分发 + 帮助
├── device.ts / xml.ts         adb 薄封装 + 纯函数解析
├── executor.ts                tap / typeText / findElement
├── assetlib.ts                语义资产库（存储/稳定性/自愈/观测）
├── standardize.ts             执行前预检（含数据引用/掩码/键盘表校验）
├── replay.ts                  重放计划 + 沉淀
├── data.ts                    测试数据（lint/引用解析/校验位）
├── caseReports.ts             报告按用例归集
├── record.ts                  步骤级执行记录
├── kb.ts                      安全键盘坐标表
├── report.ts / web.ts         证据包 / 本地面板
└── commands/                  device/standardize/asset/sediment/replay/report/data/record/kb/secure-input/issue/context/web

cases/*.case.yaml              用例（自然语言 + 断言 + @data 引用）
assets/apps/<pkg>/
├── flows/<ID>.yaml            意图步骤 + 断言 + 前置 + pages + 观测
├── pages/<page>.yaml          intent → 锚点（带 hits/misses）
└── known-issues.yaml          已知坑（带作用域）
assets/kb/<pkg>/<name>@<WxH>.yaml  安全键盘坐标表
data/testdata.yaml             测试数据库（本地，不入 git）
reports/<runId>/               步骤级报告 + 截图
web/index.html                 管理面板
scripts/                       自测 + 资产补录 + git 代理
docs/                          设计文档与会话沉淀
```

---

## 九、硬性规则（违反就是造假）

- **缺前置/断言：停下问人，不脑补。**
- **断言落在设备事实**（截图 / 层级 / activity），不落「模型说好了」。
- **自愈只换锚点、不改断言**，且必须留痕。
- **跑不通就记 blocked/fail 并写清原因**，不做假绿。
- **数据只登记一次、用例只引用**，别抄值。
- **资产分开存、可共享**：`assets/` 独立目录，可单独版本管理。

---

## 十、开发 / 自测

```powershell
node scripts\selftest.mjs          # 设备面 + XML + 用例校验
node scripts\selftest-assets.mjs   # 资产库 + 标准化 + 重放/沉淀
node scripts\selftest-data.mjs     # 测试数据自检 + 引用解析 + 写回不丢 tagDefs
mtest data lint                    # 测试数据整库自检
pwsh scripts\e2e-mock.ps1          # 离线端到端（mock adb，不依赖真机）
```

设计文档：[docs/mobile-ai-test-route.md](docs/mobile-ai-test-route.md)（初版设计记录，部分已废弃，见文首变更声明）。
会话沉淀：[docs/SESSION-SUMMARY.md](docs/SESSION-SUMMARY.md)（接手时先读它）。
