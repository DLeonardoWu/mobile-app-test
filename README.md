# mtest · 移动测试工作台

mtest 把 Android 测试从目标用例、操作步骤、页面定位一直串到执行报告。用例用 YAML 描述，回放由 Node.js 和 ADB 驱动。人工验收和回放结果分开记录，便于追踪还有哪些前提、数据和断言没有补齐。仓库当前以数字人民币 Android 应用的隔离 SIT 测试为主。

![本地管理台的执行趋势、工程用例分布和目标进度](docs/images/dashboard.png)

## 快速启动

在 Windows PowerShell 中进入项目根目录，安装 Node.js 22.15 或更高版本。只查看管理台和运行自测时可以不接手机。

```powershell
npm.cmd ci
.\mtest.cmd web --port 8090
```

打开 [本地管理台](http://127.0.0.1:8090/)。服务只监听本机，运行期间请保留终端，按 `Ctrl+C` 停止。打不开时先查看终端是否仍在运行。端口被占用时可以改用 `--port 8091`，并同步修改访问地址。升级程序后应重启服务再刷新页面。

**首次克隆**会看到工程脚本、目标目录和已登记的人工验收。测试账号、原始截图、界面转储和本地执行报告不随本版分发。没有 `reports/` 时，工程执行次数为零。缺少本机数据的流程会列出预检阻塞原因。

## 怎么读管理台

| 入口 | 统计和操作 |
| --- | --- |
| [测试总览](http://127.0.0.1:8090/#overview) | 今日执行按香港时间统计。切换 7 天或 14 天，点有记录的日期进入当天报告。点圆环旁的结果查看对应用例。 |
| [目标用例](http://127.0.0.1:8090/#coverage) | 每行对应原表一条需求。可按核查结论、编写阶段、批次、阻塞原因组合筛选。展开行内步骤查看验收条件，点脚本编号查看实现。 |
| [工程用例](http://127.0.0.1:8090/#cases) | 按脚本编号统计，包含通用冒烟用例。每个脚本只取最近一次报告的结果。历史人工验收另列。 |
| [执行报告](http://127.0.0.1:8090/#reports) | 每次执行各计一条，包括同一脚本的多次回放。按日期、结果、用例名或执行 ID 检索，打开查看步骤与证据。 |
| [批量回归](http://127.0.0.1:8090/#batch) | 只列已登记的导航用例。勾选顺序决定执行顺序，确认后才启动真机操作。 |
| [资产库](http://127.0.0.1:8090/#assets) 和 [测试数据](http://127.0.0.1:8090/#data) | 查看共用路径、页面锚点、键盘和已知问题，检查数据引用、核实状态及多卡条件。 |

按 `Ctrl+K` 搜索目标和工程用例，纯数字精确匹配目标序号。用方向键选择，按 `Enter` 打开。详情页可按 `Esc` 或用浏览器后退返回列表。右上角刷新会重新读盘并保留当前筛选。

### 2026-12-15 第八批后的本机快照

| 维度 | 数量 | 解释 |
| --- | --- | --- |
| 目标目录 | 395 条 | 本阶段 254 条，暂跳硬钱包 93 条和华为元服务 48 条 |
| 业务验收 | 25 通过、10 失败、21 部分验证、198 阻塞 | 完整判定 35 / 254。复核同一目标只更新结论 |
| 工程实现 | 范围内已编写 68 条 | 16 条预检通过、43 条需人工核对、9 条待完善。剩余 186 条中有 4 条编号冲突 |
| 工程脚本 | 90 个，配套流程 88 份 | 44 个最近通过、6 个失败、15 个阻塞、25 个未执行 |
| 最近通过率 | 44 / 65 ≈ 68% | 分母为最近结果属于通过、失败或阻塞的工程用例数 |
| 执行记录 | 124 次 | 回放已有脚本只增加执行次数。新建脚本才会增加工程总数 |

预检检查流程结构、可定位性、输入和数据依赖。业务通过需要实际执行并核对预期。详见[目标维护](docs/targets.md)、[第七批记录](docs/round7.md)和[第八批记录](docs/round8.md)。

## 运行与维护

### 先做只读检查

```powershell
.\mtest.cmd --help
.\mtest.cmd standardize cases\smoke-nav.case.yaml --replay
.\mtest.cmd replay plan --app cn.gov.pbc.dcep --flow SMOKE-NAV
npm.cmd run targets:check
```

真机操作需安装 Android SDK Platform Tools、启用 USB 调试并完成设备授权。先运行 `.\mtest.cmd doctor` 和 `.\mtest.cmd device list`，核对设备、应用环境及当前页面。按[导航说明](docs/navigation.md)、[共用路径](docs/routes.md)和[批量回归说明](docs/batch.md)执行。批量任务由独立进程运行，关闭浏览器不会停止任务。

本地数据存放在 `data/testdata.yaml`，可用 `MTEST_DATA_FILE` 指定其他文件。用例以 `@数据项ID.字段名` 引用，例如注册流程读取 `@dcep-unregistered.phone`，需提供隔离环境中尚未注册的专用号码。运行 `.\mtest.cmd data lint` 检查本机数据。不要把账号、口令、身份证件、银行卡号、设备序列号或原始取证文件提交到 Git。

注册、重置、支付及账户变更会改变环境状态。执行前核实操作范围和数据归属。包含 `manualCheck` 的流程会在动作前拦截，需要逐项人工核对。`--no-input` 只禁用输入，点击仍可能改变业务状态。

### 从目标到报告

1. `assets/apps/cn.gov.pbc.dcep/catalog.json` 保存目标目录及验收步骤，`review.yaml` 记录核查快照、编号冲突和替代映射。工作簿变更时，按[目录维护步骤](docs/coverage.md)重新提取并核对哈希。仅此步骤需要 Python 和 openpyxl。
2. 在 `cases/` 编写 `*.case.yaml`，先核对编号和业务语义，再用 `asset import --case` 登记流程，已有流程使用 `asset sync --case`。页面、流程与路径存放在 `assets/apps/`，键盘配置存放在 `assets/kb/`。
3. 预检后按授权范围执行。`reports/` 保存步骤和结果。`manual-history.yaml` 仅关联有来源的历史验收，不能代替新报告。
4. 执行 `npm.cmd run targets:check` 校验目标、脚本、流程和历史来源，再运行 `npm.cmd run coverage:report` 更新 `reports/coverage/<核查日期>/report.md`。同日生成会更新该文件。

### 开发验证

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run e2e:mock
```

自测在独立临时目录运行。模拟端到端测试使用假 ADB，不需要真实设备。管理台启动后，可选装 Python Playwright 和本机 Edge，执行 `python scripts/check-dashboard.py` 进行只读浏览器检查。

程序入口在 [src/cli.ts](src/cli.ts)。[src/web.ts](src/web.ts) 提供本机接口，[src/panel.ts](src/panel.ts) 汇总执行数据，[src/coverage.ts](src/coverage.ts) 关联目标与流程。管理台直接加载 [web/](web/) 中的 HTML、CSS 和 JavaScript，无需构建。更多操作说明见 [SKILL.md](SKILL.md) 和[可靠性与清理记录](docs/reliability.md)。
