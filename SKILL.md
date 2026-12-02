---
name: mobile-app-test
description: >-
  手机端 AI 测试：把自然语言用例经语义驱动执行后，编译成 Maestro YAML 确定性脚本，
  再通过多轮独立回放晋级为可复测回归资产。Use for 手机 UI 自动化、Android 测试、
  用例沉淀、脚本回放、Maestro、ADB、元素定位、安卓模拟器。
---

# mobile-app-test — 手机端 AI 测试 skill

一个命令行工具：把**自然语言用例**先由语义驱动在 Android 设备上探索执行，把成功的操作
**编译**成 Maestro YAML 确定性脚本，再通过静态校验 + 多轮独立回放 + 晋级门槛，沉淀成可重复
复测的回归资产。没有常驻服务，你通过 shell 跑命令，资产落盘在仓库里。

```
D:/workplace/mobile_ai_test/mtest.cmd <command> [options]
```

## 现状与边界（读这个，别被 skill 名字骗了）

- **P0 已完整实测**（Android 模拟器 `medium_phone` / android-36，真机全链路）：
  `doctor → explore → compile → script lint/verify(3轮) → promote → run`。
  纯自然语言用例（无任何定位器）也已走通：`explore` 用本地视觉模型看屏定位 → 编译成确定性 Maestro 脚本。
- **语义探索不需要云端 key**：`explore` 的 `ai:` 步骤默认用本机 Ollama 的 `qwen2.5vl:3b`（`MTEST_VLM_BASE_URL` /
  `MTEST_VLM_MODEL` 可换成任何 OpenAI 兼容视觉端点，含 Midscene/DeepSeek）。确定性步骤（`action:`）走 adb，不需要模型。
- **P1 已做**：`report`（证据包：截图/层级/logcat/maestro，`report list/show`）、`heal`（VLM 重新定位 → patch 提案 → `--yes` 确认门槛）、`web`（本地面板：用例/资产/报告/实时截图/一键回放，默认 8090）。
- **仍待做**：`report` 视频（screenrecord）、多步 `ai` 规划（单个 ai 步骤拆多次操作）。
- **P0 范围**：Android 模拟器/真机 + 系统 app 练手；iOS 不做（WDA 需 macOS）；Appium 留作备选驱动。

## 先做三件事（否则设备侧一定失败）

1. **adb 在 PATH**（或设 `MTEST_ADB`），`adb devices -l` 能看到设备。
2. **Maestro CLI**（确定性回放底座，需 Java 17+）：`maestro --version` 可用。
3. **模拟器硬件加速**：本机（Windows/AMD）需 AEHD 驱动或 WHPX，否则模拟器起不来。
   真机需开「USB 调试」+「USB 调试(安全设置)」（小米/vivo/OPPO 必开第二项，否则 INJECT_EVENTS）。

一条命令自检：`mtest.cmd doctor --json`。它会列出 node/adb/java/maestro/设备/模型配置的缺失项；
关键项缺失返回 exit 3，别在这之前就开始跑设备相关用例。

**语义探索（explore）才需要模型**；确定性回放（verify/run）不需要模型、不花钱。模型用 DeepSeek
`deepseek-flash`（OpenAI 兼容视觉端点）或任何 OpenAI 兼容多模态端点，经 `MIDSCENE_MODEL_*` 环境变量配置。

## 命令与退出码

| 命令 | 作用 |
|---|---|
| `doctor` | 环境自检（node/adb/java/maestro/设备/模型） |
| `device list\|reset <serial> --pkg X\|snapshot <serial>\|props <serial>` | 设备面 |
| `case lint <case.yaml>` | 用例静态校验（无坐标/无 sleep/断言齐全/变量声明齐全） |
| `case compile <case.yaml>` | 确定性步骤 → Maestro flow.yaml |
| `case compile --from <trace.yaml>` | 轨迹 → 确定性用例 → Maestro（核心） |
| `script list\|show <id>\|lint <id>` | 资产查看/校验 |
| `script verify <id> --repeat N` | 每轮新会话独立回放（需 Maestro） |
| `script promote <id> --reviewed-by <name>` | 达门槛晋级 verified |
| `run <id>` | 执行 verified 资产（需 Maestro） |
| （待接入）`explore` / `heal` / `report` | 语义执行 / 定位自愈 / 证据包 |

退出码是契约：`0` 通过 / `1` 用例或断言失败 / `2` 输入或 Schema 错误 / `3` 环境问题 /
`4` 资产未验证或被策略阻止 / `5` 内部异常。加 `--json` 拿到机器可读结果。**读 JSON，不要抓文本。**

## 标准流程

```
doctor
  → case lint                          （失败：看 errors，改用例）
  → explore <case> --serial <deviceId> （语义步骤走本地 VLM，确定性步骤走 adb；产出 trace）
  → case compile --from traces/<ID>.trace.yaml   （轨迹 → 确定性用例 → Maestro flow.yaml）
  → script lint <id>
  → script verify <id> --repeat 3      （每轮新会话独立回放；需 Maestro + 设备）
  → script promote <id> --reviewed-by <你>
  → run <id>                           （以后回归走这条）
```

## 用例怎么写（YAML，确定性步骤与语义步骤混写）

```yaml
schemaVersion: "1.0"
id: ORDER-001
title: 用余额给指定商品下单
app: com.example.shop
variables:
  product: { type: string, required: true }
preconditions:
  app: { state: fresh }          # fresh → 回放时 clearState
steps:
  - id: search
    action: tap
    target: { id: et_search }    # 定位优先级 id > desc > text > relative；坐标被 lint 拒绝
  - id: keyword
    action: fill
    target: { id: et_search }
    value: "${product}"
    expect: [{ type: valueEquals, value: "${product}" }]   # 输入后回读校验
  - id: pick
    ai: 选价格最低且包邮的那个          # 语义步骤：探索后会被编译成确定性步骤
    expect: [{ type: textVisible, text: 确认订单 }]
  - id: submit
    action: tap
    target: { id: btn_buy_now, enabled: true }
    waitAfter: { type: visible, target: { text: 确认订单 }, timeoutMs: 10000 }
```

- `action` 是确定性步骤（tap/fill/swipe/back/pressKey/assert），`ai` 是语义步骤（探索后降级）。
- 写操作（tap/fill）必须有 `expect` / `waitAfter`，否则编译时补 `assertVisible(target)` 并要求人工确认。
- 坐标定位被 lint 拒绝；确需使用加 `exemptPoint: true` 并人工复核。

## 硬性规则（违反就是造假通过）

- **失败即停**：有步骤失败就停，把 `stepId/错误/截图/快照` 交测试人员决定。不要改断言重跑到绿。
- **不要凭猜测写定位**：定位失败说明页面事实和假设不一致，看失败快照再改用例的 `target`。
- **判定看回读事实**：`命令退出 0` 不是业务成功；断言落在控件值回读、层级事实、activity 上。
- **没到门槛不许说稳定**：只有 `verified`（≥3 轮通过、≥2 新会话、determinismRatio≥0.8、人工 review）
  才能当回归脚本；`run` 只跑 verified 资产。
- **不写明文凭据**：脚本/报告只允许 `${变量}` 引用。
- **同名元素加作用域**：用 `below/above/childOf` 区分，用 nth 绕过歧义会被 lint 拦。

## 产物位置

```
cases/<ID>.case.yaml              用例（人写）
fixtures/trace-<ID>.trace.yaml    轨迹样例（真实轨迹由 explore 产出）
scripts/drafts/<ID>/              编译产物（flow.yaml + compiled.case.yaml + asset.json + 报告）
scripts/verified/<ID>/            晋级资产 + script.lock.json（锁：设备/版本/验证记录）
reports/<runId>/                  报告与证据包（待接入）
```

## 更多

- 完整设计（架构、选型、路线图、风险）：`docs/mobile-ai-test-route.md`
- 自测：`node scripts/selftest.mjs`
- 本 skill 复用/参考了 `dsh-plugin-midscene`（DSH 的 Midscene 执行通道，MIT）。
