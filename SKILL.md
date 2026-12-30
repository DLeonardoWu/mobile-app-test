---
name: mobile-app-test
description: >-
  手机端 AI 测试：agent 用自身视觉（read_image）看屏、用 mtest device 操作真机/模拟器，
  把执行事实沉淀进「语义资产库」（意图→锚点→断言→观测），再靠资产库重放与自愈，越用越准。
  Use for 手机 UI 自动化、Android 测试、用例探索、语义回放、资产沉淀、adb、安卓模拟器。
---

> 数字人民币 SIT 选行、选卡只用浙商银行。先核对钱包机构，银行卡还要核对本人测试卡尾号。没有匹配项、同类卡不唯一或样本未核实就停止，不按位置猜测。原表要求他行的场景保留并暂停。分段检查只记录实际覆盖的步骤。

# mobile-app-test — 手机端 AI 测试（DSH 原生 + 语义资产）

## 一句话

**agent 自己就是"语义驱动"**：它有视觉（`read_image`），看截图做决策；`mtest` 只提供两样东西——
**手**（`device`：操作设备）和**记忆**（语义资产库：意图/锚点/断言/观测）。
没有确定性脚本、没有 Maestro、没有独立 VLM。

## 前置

- `adb devices` 能看到设备（真机开「USB 调试」+「USB 安装」；小米/vivo/OPPO 还要「USB 调试(安全设置)」）。
- Node ≥ 22.15.0，入口 `D:/workplace/mobile_ai_test/mtest.cmd`。

## 命令

| 命令 | 作用 |
|---|---|
| `doctor` | 环境自检（node / adb / 设备 / 资产 / 测试数据） |
| `device list [serial]` | 列设备 |
| `device shot [serial] --out <png>` | 截图（给 agent `read_image` 看；serial 可省略） |
| `device tap [serial] --x <n> --y <n>` | 点击 |
| `device input [serial] --text <s>` | 输入文本 |
| `device find [serial] --kind text\|id\|desc --value <v>` | 按锚点找元素 → 输出 `x y` |
| `device dump [serial] [--out <xml>]` | 读界面层级 |
| `device reset [serial] --pkg <pkg>` | 清 app 数据（新会话） |
| `standardize <case.yaml> [--replay]` | 默认探索预检，自动回放前加 `--replay` 检查整条计划。退出码 4 表示条件不满足 |
| `asset import --case <case.yaml>` | 用例 → 流程资产（步骤级断言 + 输入绑定） |
| `asset list/show --app <pkg>` | 查看资产库 |
| `asset sync --case <case> \| --app <pkg>` | 用用例重建流程，保留观测/页面/已绑定锚点 |
| `asset bind --app <pkg> [--flow <id>] [--force]` | 把解析出的锚点固化到步骤（回放不再依赖意图匹配） |
| `sediment observation --app --flow --result pass\|fail [--note]` | 沉淀观测 |
| `sediment anchor --app --page --intent --kind --value [--miss]` | 沉淀锚点命中/失效 |
| `replay plan --app <pkg> --flow <id>` | 从资产库生成重放计划（标出 bound/scoped、vision-only、输入类型） |
| `replay run --app <pkg> --flow <id> [--timeout ms] [--skip-unanchored] [--no-sediment] [--no-input]` | 真回放：锚点 + 输入 + 步骤级断言 + 失败留证 |
| `report list/show <runId>` | 证据包 |
| `record start/step/finish` | 手工验收现场在 `start` 指定 `--app`，每步用 `step --capture` 或 `--shot` 附上当时的截图。原图留在本机，核验后需返回的步骤应在离开前取图 |
| `context --app <pkg> --flow <id>` 或 `--task "需求"` | 检索业务规则、证据要求、页面、键盘和已知问题。已有流程还解析本机数据，禁止在对外输出中暴露值 |
| `data list/get/tags/lint` | 测试数据按标签取用 / 整库自检（含键盘表存在性） |
| `issue add/list --app <pkg>` | 已知坑（带 scopes） |
| `kb list/show/set` | 安全键盘坐标表（校准 FLAG_SECURE 密码框） |
| `secure-input --app --keyboard --text` | 安全键盘坐标盲点输入（绕过防注入） |
| `batch plan`、`batch run` | 通过 `--app <pkg> --cases ID1,ID2` 选定顺序，先预检再执行，见 [批量回归](docs/batch.md) |
| `web --port 8090` | 本地面板（总览/用例/批量回归/资产/数据/报告） |

退出码：`0` 通过 / `1` 用例失败 / `2` 输入错误 / `3` 环境问题 / `4` 策略阻止 / `5` 内部异常。

## 标准工作流（核心）

### 0. 标准化 —— 第一道关卡

编写脚本和探索前，先用 `mtest context --app <pkg> --task "需求描述"` 查规则。数币项目的 `references` 最多给出 5 个本地参考。细化新需求时对照原表细分条件和预期，编写脚本时查看相关 TypeScript 函数、步骤断言和已知问题。已有脚本再用完整编号查 `--flow`，排除自身。使用前核对渠道和前置差异，区分历史自动执行与人工补核，不能照搬旧账号、金额和授权。核对前置钱包、业务渠道、正反例、边界、证据和恢复方式。发现排除词时核对错误替代方法，已知问题只用于定位，不得放宽断言。没有命中时说明缺口，不推测业务已完成。

新业务结论更新到 `business.yaml`，可复现的操作问题写入 `known-issues.yaml`，当次实测及人工补核写入报告和验收台账。核对结论来自本人说明还是设备实测，记录来源。新增正式脚本须同步关联现行编号，关键执行步骤在 `checks` 中按序声明。运行 `npm test` 验证检索与证据反例。

```
mtest standardize cases/<ID>.case.yaml
```

缺前置、缺断言、数据不可用或键盘表不存在时先补齐。没有可用锚点时只允许探索，直接回放会阻塞。
（`matched` 现在看的是「这一步在页面资产里有没有锚点」，不再是比较意图字符串；同名锚点/未绑定输入会给 warning。）

### 目标用例维护

每次改完用例或执行脚本，都要在登记的 SIT 真机上验证受影响的用例，并在管理台「脚本复核」更新本次结果、报告和未覆盖步骤。遇到本人核身时记录阻塞，不代办。保留原自动报告和用户的人工核对状态，现场补核单独关联。涉及资金和挂失的操作按当次授权范围执行，已用完次数的交易不能通过重复执行来补证。

数字人民币项目以「目标用例」目录为准。每批探索后同步编写或更新对应的工程用例和流程，并复核管理台。涉及人工核对的断言写为 `manualCheck`，自动回放在操作前停止。按真机结果更新核查记录，保留原编号的历史证据。用 `npm run targets:check` 核对映射、步骤和断言，再运行 `npm run coverage:report`。新增脚本和复核过的目标分开登记，见[维护说明](docs/targets.md)。

管理台的已关联脚本、回放预检、脚本最近结果、原表目标验收分别统计。按已核实的原表步骤和预期更新验收，保留与工程结果不一致的原因。回放默认在目标应用内逐步截图，验证码、密码、收付款码等页面也尝试取图。原图仅保留在本机。设备无法提供有效画面时注明原因，同一步的其他现场图须说明具体页面。

### 1. 登记流程资产

```
mtest asset import --case cases/<ID>.case.yaml   # 首次
mtest asset sync  --case cases/<ID>.case.yaml    # 已有流程：重建并保留观测/页面/锚点
mtest asset bind  --app <pkg> --flow <ID> --force  # 把锚点固化到步骤
```

生成 `assets/apps/<pkg>/flows/<ID>.yaml`：`intent_steps[]`，每步带自己的 `assertions`、`anchors`、`input`。

### 2. 探索（agent 驱动）

对每个意图步骤，重复：

1. `mtest device shot <serial> --out dumps/s1.png`（serial 可省略，自动取测试数据/在线设备）
2. **`read_image dumps/s1.png`** ← 你（agent）看图，决定点哪里
3. `mtest device tap <serial> --x <x> --y <y>`
4. 记下这一步用的锚点（截图里的文字 / id / 描述）：
   `mtest sediment anchor --app <pkg> --page <page> --intent "<语义>" --kind text --value "<值>"`
5. 校验断言（`device dump` 或再截图 + `read_image` 确认）
6. 该步要输入就补 `input`：`{type: text|secure|keypad|ime, ref: <data键>, keyboard: <表名>, before: tap|none}`
   —— **没有 input 绑定的输入步骤回放会 blocked，不会假装输入过**

### 3. 沉淀

```
mtest sediment observation --app <pkg> --flow <ID> --result pass
```

### 4. 重放（下次）

```
mtest replay plan --app <pkg> --flow <ID>
```

有共用路径时，先核对 `preconditions.startPage` 与 `replay inspect` 的结果，按 `toPage` 展开的路径执行。遇到不明确的页面或网络错误时停止，详见 [共用路径](docs/routes.md)。计划包含有序导航动作或锚点候选。复合导航优先用已核实的 `actions`。保留业务断言，滚动前用 `guard` 核对页面，遇到未知弹窗应停止。`--no-capture` 保留结构化报告并关闭设备取证。详见 [导航说明](docs/navigation.md)。

先执行 `mtest standardize cases/<ID>.case.yaml --replay`。通过后核对设备、环境、前台应用与账号状态，再执行 `replay run`。

- 有锚点 → 每轮获取新层级匹配 → 算中心 → tap；失败留证据（截图/层级/heal-proposal）
- 有 `input` → text 逐字慢输并回读 / secure 坐标盲点 / keypad 按键盘表 / ime 暂 blocked
- 每步点完立刻核对步骤级断言；不再等末屏
- 锚点失效 → 记 miss + 出 `heal-proposal.json`；agent 截图看新锚点后 `sediment anchor` 写回（**自愈**）
- 全部失败 → **停下报告，不猜**

手工兜底（没有 `replay run` 或需要人判断时）：

- 有锚点 → `mtest device find --kind text --value "..."` → 拿到坐标 → `device tap`
- 锚点失效（find 失败）→ `device shot` + `read_image` 看图兜底 → tap →
  `sediment anchor --miss` 记旧锚点失效，`sediment anchor` 记新锚点（**自愈**）

### 5. 自愈边界（重要）

- 只允许**换锚点**（资产库已有候选，或 VLM 重定位出的新锚点）；
- **绝不允许改断言**；
- 每次自愈**留痕**（`--note` 记"为什么失效、换成什么、谁确认"）；
- 连续失效的锚点降权，连续命中的升权（类型权重 + 3 次试用期）——资产自己会"长大"。

## 安全键盘（FLAG_SECURE 密码框）—— 密码也能自动化

登录密码、支付密码用的是 **CFCA 安全输入控件（SipEditText）**：FLAG_SECURE（截图全黑）、
安全键盘不在无障碍树、`input text` / `input keyevent` 都被拒。

**解法：坐标盲点**（参考 regression 框架的 `common/kb.py`）。键盘虽然看不见，但**键位坐标固定**：

```
# 1. 校准（每台设备/分辨率一次）
mtest kb set --app cn.gov.pbc.dcep --keyboard login --screen 1260x2844 --char q --x 85 --y 2082
# 2. 盲点输入（自动恢复原生输入法）
mtest secure-input --serial <S> --app cn.gov.pbc.dcep --keyboard login --text qwqw
# 3. 需要切数字层时，先点 switch 键再继续
mtest secure-input --serial <S> --app cn.gov.pbc.dcep --keyboard login --text 1212
```

要点：
- 键盘表存 `assets/kb/<app>/<name>@<宽>x<高>.yaml`，**坐标和分辨率绑定**；
- 校准是**每设备一次**（可从别机分辨率按比例换算，再用"密码框显示的点数"验证）；
- 先 `ensureNativeIme`（切换数字层前/输入前），避免不可见 IME 让键盘不弹；
- 成功判据用**页面跳转**（登录→MainActivity / 转账→成功页），不读密码框。

## 资产库结构（分开存、可共享）

```
assets/                          # 独立目录，可单独 git 仓库、团队共享
├── apps/<pkg>/
│   ├── pages/<page>.yaml        # 元素锚点：intent → [{kind,value,hits,misses}]
│   ├── flows/<ID>.yaml          # 意图步骤（步骤级断言/锚点/输入）+ 前置 + pages + 观测
│   ├── business.yaml            # 业务规则与证据要求
│   └── known-issues.yaml        # 已知坑（带 scopes）
└── kb/<pkg>/<name>@<WxH>.yaml   # 安全键盘坐标表
```

可用 `MTEST_ASSETS_DIR` 指向别处（如单独的资产仓库）。

## 硬性规则（违反就是造假）

- **缺前置/断言：停下问人，不脑补。**
- **断言落在设备事实**（截图 / 层级 / activity），不落"模型说好了"。
- **断言挂在步骤上**：点完/输入完就核对，别等末屏（末屏只看得到最后一页）。
- **输入必须绑定**：没有 `input` 的输入步骤回放 blocked，不许"点一下输入框"算过。
- **自愈只换锚点、不改断言**，且必须留痕。
- **重放优先锚点，失效才看图**；连续失效降权，新锚点有试用期。
- **失败留证据**：截屏/层级/run 目录，跑不通也写清原因。
- **数据只登记一次、用例只引用**，别抄值。
- **资产分开存、可共享**：`assets/` 独立目录，可单独版本管理。

## 更多

- 设计文档：`docs/mobile-ai-test-route.md`
- 自测：`npm test`、`npm run typecheck`、`npm run e2e:mock`
