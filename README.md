# mobile-ai-test

手机端 AI 测试 skill 的 CLI 仓库。目标：自然语言用例 → 语义驱动执行（探索）→ 编译成确定性
Maestro YAML 脚本 → 多轮独立回放验证 → 晋级为可复测回归资产。

## 现状（P0 进行中）

- [x] 用例 DSL（确定性 `action` 与语义 `ai` 步骤混写）与类型定义
- [x] `case lint`：静态校验（无坐标/无 sleep/断言齐全/变量声明齐全/未知字段拦截）
- [x] `case compile`：确定性步骤 → Maestro `flow.yaml` + 编译报告（determinismRatio / 覆盖 / 待复核）
- [x] `doctor`：环境自检（node/adb/java/maestro/设备/模型）
- [x] **trace → 确定性步骤编译器**：坐标→语义锚点（resource-id/desc/text）、层级 diff→断言、fresh 环境契约（四道工序核心）
- [x] **脚本资产生命周期**：`script lint / verify / promote / run / list / show` + 晋级门槛（≥3 轮通过、≥2 会话、ratio≥0.8、人工 review）+ `script.lock.json`
- [x] **设备面**：`device list/reset/snapshot/props`（adb 薄封装，纯函数可自测，`MTEST_ADB` 可注入）
- [x] **SKILL.md**：skill 正式契约（命令面/DSL/硬性规则/产物布局，对齐 uisk）
- [ ] 安装 platform-tools + Maestro + Android 模拟器（需用户定 AEHD/WHPX 虚拟化方案）
- [x] **`explore` 命令**：确定性步骤在真机上执行并记录真实 trace（SETTINGS-002 实测）
- [x] **语义 explore（本地 VLM）**：`ai:` 步骤用本机 Ollama `qwen2.5vl:3b` 看屏定位，无需云端 key（SETTINGS-003 实测）
- [x] **真机全链路 + P0 验收**：纯自然语言用例 `SETTINGS-003` 走通 `explore → compile → verify(3轮) → promote → run`，模拟器 `medium_phone`（android-36）全程通过
- [x] **`report` 证据包**：每次 run 归档 截图/层级/logcat/maestro + `report list/show`
- [x] **`heal` 定位自愈**：VLM 重新定位 → patch 提案 → `--yes` 人工确认门槛
- [x] **`web` 本地面板**：`mtest web`（8090），列用例/资产/报告、查看证据、实时截图、一键回放
- [ ] `report` 视频（screenrecord）
- [ ] 多步 `ai` 规划（单个 ai 步骤拆多次操作）

## 技术选型

- 确定性底座：Maestro（无障碍树 + YAML，`clearState` 给新会话）
- 语义探索：Midscene / DeepSeek（`deepseek-flash` 视觉，OpenAI 兼容）
- 设备事实面：adb
- iOS：P0/P1 不做，Appium 留作备选驱动

## 已装环境

- adb 1.0.41 → `D:\Android\platform-tools`（已在用户 PATH）
- Maestro 2.13.0 → `D:\Android\maestro\bin`（已在用户 PATH）
- Java 17.0.13 → `C:\Java\jdk-17.0.13+11`（JAVA_HOME 已设）
- `ANDROID_HOME=D:\Android`、`MAESTRO_CLI_NO_ANALYTICS=1`（已持久化）
- 待办：Android 模拟器（需 cmdline-tools + emulator + system image + AVD）与**硬件加速**（AEHD 或 WHPX）

## 使用

```powershell
.\mtest.cmd doctor
.\mtest.cmd case lint cases\contacts-001.case.yaml
.\mtest.cmd case compile cases\contacts-001.case.yaml --out scripts\drafts\CONTACTS-001
.\mtest.cmd case compile --from fixtures\trace-contacts-001.trace.yaml   # 轨迹 → 确定性用例 → Maestro
.\mtest.cmd script lint CONTACTS-001
.\mtest.cmd script verify CONTACTS-001 --repeat 3        # 需 Maestro
.\mtest.cmd script promote CONTACTS-001 --reviewed-by me  # 晋级 verified
.\mtest.cmd run CONTACTS-001                             # 回归（只跑 verified）
.\mtest.cmd device list                                  # 设备面
node scripts\selftest.mjs                                # 自测（纯函数，无需设备）
```

Node ≥ 22 直接运行 TS（类型剥离），无需构建。依赖仅 `yaml`（`npm install`）。

完整设计文档见 [docs/mobile-ai-test-route.md](docs/mobile-ai-test-route.md)。
