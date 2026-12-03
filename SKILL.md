---
name: mobile-app-test
description: >-
  手机端 AI 测试：agent 用自身视觉（read_image）看屏、用 mtest device 操作真机/模拟器，
  把执行事实沉淀进「语义资产库」（意图→锚点→断言→观测），再靠资产库重放与自愈，越用越准。
  Use for 手机 UI 自动化、Android 测试、用例探索、语义回放、资产沉淀、adb、安卓模拟器。
---

# mobile-app-test — 手机端 AI 测试（DSH 原生 + 语义资产）

## 一句话

**agent 自己就是"语义驱动"**：它有视觉（`read_image`），看截图做决策；`mtest` 只提供两样东西——
**手**（`device`：操作设备）和**记忆**（语义资产库：意图/锚点/断言/观测）。
没有确定性脚本、没有 Maestro、没有独立 VLM。

## 前置

- `adb devices` 能看到设备（真机开「USB 调试」+「USB 安装」；小米/vivo/OPPO 还要「USB 调试(安全设置)」）。
- Node ≥ 22，入口 `D:/workplace/mobile_ai_test/mtest.cmd`。

## 命令

| 命令 | 作用 |
|---|---|
| `doctor` | 环境自检（adb / 设备 / 模型） |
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
| `kb list/show/set` | 安全键盘坐标表（校准 FLAG_SECURE 密码框） |
| `secure-input --app --keyboard --text` | 安全键盘坐标盲点输入（绕过防注入） |
| `web --port 8090` | 本地面板（用例/资产/报告/实时屏幕） |

退出码：`0` 通过 / `1` 用例失败 / `2` 输入错误 / `3` 环境问题 / `4` 策略阻止 / `5` 内部异常。

## 标准工作流（核心）

### 0. 标准化 —— 第一道关卡

```
mtest standardize cases/<ID>.case.yaml
```

缺前置 / 缺断言 / 意图在资产库匹配不到 → 报 `missing`。**停下问人，不脑补。**
（资产库越丰富，这一步能自动补的默认项越多。）

### 1. 登记流程资产

```
mtest asset import --case cases/<ID>.case.yaml
```

生成 `assets/apps/<pkg>/flows/<ID>.yaml`（意图步骤 + 断言 + 前置）。

### 2. 探索（agent 驱动）

对每个意图步骤，重复：

1. `mtest device shot <serial> --out dumps/s1.png`
2. **`read_image dumps/s1.png`** ← 你（agent）看图，决定点哪里
3. `mtest device tap <serial> --x <x> --y <y>`
4. 记下这一步用的锚点（截图里的文字 / id / 描述）：
   `mtest sediment anchor --app <pkg> --page <page> --intent "<语义>" --kind text --value "<值>"`
5. 校验断言（`device dump` 或再截图 + `read_image` 确认）

### 3. 沉淀

```
mtest sediment observation --app <pkg> --flow <ID> --result pass
```

### 4. 重放（下次）

```
mtest replay plan --app <pkg> --flow <ID>
```

每个意图给出**锚点候选（按稳定性排序）**。对每步：

- 有锚点 → `mtest device find --kind text --value "..."` → 拿到坐标 → `device tap`
- 锚点失效（find 失败）→ `device shot` + `read_image` 看图兜底 → tap →
  `sediment anchor --miss` 记旧锚点失效，`sediment anchor` 记新锚点（**自愈**）
- 全部失败 → **停下报告，不猜**

### 5. 自愈边界（重要）

- 只允许**换锚点**（资产库已有候选，或 VLM 重定位出的新锚点）；
- **绝不允许改断言**；
- 每次自愈**留痕**（`--note` 记"为什么失效、换成什么、谁确认"）；
- 连续失效的锚点降权，连续命中的升权——资产自己会"长大"。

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
├── library/elements.yaml        # 全局通用元素词典（跨 app）
└── apps/<pkg>/
    ├── pages/<page>.yaml        # 元素锚点：intent → [{kind,value,hits,misses}]
    └── flows/<ID>.yaml          # 意图步骤 + 断言 + 前置 + 观测
```

可用 `MTEST_ASSETS_DIR` 指向别处（如单独的资产仓库）。

## 硬性规则（违反就是造假）

- **缺前置/断言：停下问人，不脑补。**
- **断言落在设备事实**（截图 / 层级 / activity），不落"模型说好了"。
- **自愈只换锚点、不改断言**，且必须留痕。
- **重放优先锚点，失效才看图**；连续失效降权。
- **资产分开存、可共享**：`assets/` 独立目录，可单独版本管理。

## 更多

- 设计文档：`docs/mobile-ai-test-route.md`
- 自测：`node scripts/selftest.mjs` + `node scripts/selftest-assets.mjs`
