# 第二批改造 · 导航动作与真机验收

2026-12-15，Windows，Node.js 22.15.0，Android V2133A。基于 [第一批改造](reliability.md)。

## 本次验证

在已有钱包的测试首页运行。三条流程均使用 `--no-input --no-capture --no-sediment`，没有修改测试账号或交易数据。手机已回到钱包首页并恢复息屏。报告保存在本机，Git 默认忽略 reports 目录。

| 流程 | 最后一次用时 | 检查范围 | 本地报告 |
|---|---:|---|---|
| SMOKE-SETTINGS | 25.96 秒 | 进入“我的”、找到更多设置、确认账号与安全入口、返回首页 | 报告（本地 `reports/run-1797297937962-39876-1/report.md`） |
| DCEP-TX-001 | 22.34 秒 | 翻卡、打开交易记录、检查流水打印与余额文字、返回首页 | 报告（本地 `reports/run-1797297965462-34180-1/report.md`） |
| CASE-087 | 16.02 秒 | 核对 H5 页面与收入、支出、余额内容 | 报告（本地 `reports/run-1797297989544-31540-1/report.md`） |

第二批验收时 CASE-087 结束在列表页。第三批已增加返回首页和页面标记检查，见 [批量回归](batch.md)。验收后另用带页面检查的返回动作恢复首页。首次探索发现收入和支出标签与动态金额共用一个控件，已保留原页面检查并增加三条包含断言。这些断言验证内容存在，未比对后端金额、月份或逐笔账目。耗时只代表本机该次执行。

共 49 条用例，37 份流程，47 条通过探索预检，7 条通过回放静态预检。其余四条静态候选为 CASE-052、DCEP-LOGIN-001、DCEP-LOGOUT-001、SMOKE-NAV。本轮未执行绑卡、登录和退出登录，也未把有钱包的页面当作无钱包首页。DCEP-LOGOUT-001 已复用滚动查找设置的动作，仅验证了到设置页面的路径。

CASE-079 的真机探查发现，钱包开通日期在屏幕外时边界为零，滚动后控件内容是标签、逗号和日期的组合。当前精确断言仍要求单独的标签，因此保持待确认。建议明确日期字段校验标准后再处理，不能依靠不可见节点判定通过。

## 在本地检查计划

```powershell
.\mtest.cmd standardize cases\smoke-settings.case.yaml --replay
.\mtest.cmd replay plan --app cn.gov.pbc.dcep --flow SMOKE-SETTINGS
npm run typecheck
npm test
npm run e2e:mock
```

以上命令不会操作真实手机。实际运行前核对设备、账号及首页状态，使用 `replay run` 并指定设备。`--no-input` 拦截带输入的计划，不能阻止普通点击产生业务后果。`--no-capture` 关闭失败截图、层级和设备日志采集，仍会记录步骤名称、选择器和期望值，避免把敏感信息写进用例。

## 声明导航操作

在用例 AI 步骤或对应流程步骤中使用 `actions`。用例里的 `expect` 和流程里的 `assertions` 继续对该步骤的最终状态做检查。动作按顺序执行，中间任何一个失败都不再执行后续动作。自然语言描述不会被自动猜成一组点击。

```yaml
- id: settings
  ai: 在我的页面向上滚动找到更多设置并进入
  actions:
    - type: scrollUntil
      guard: { id: "cn.gov.pbc.dcep:id/nav_my_item", selected: true }
      target: { text: 更多设置 }
      direction: up
      maxSwipes: 3
      timeoutMs: 18000
    - type: tap
      guard: { id: "cn.gov.pbc.dcep:id/nav_my_item", selected: true }
      target: { text: 更多设置 }
  expect:
    - { type: textVisible, text: 账号与安全 }
```

| 动作 | 语义 |
|---|---|
| tap | 按目标点击。重复命中时阻塞，除非明确给出从零开始的 index |
| wait | 等待目标可见，设置 absent 为 true 可等待目标消失。无法读取层级不能证明目标消失 |
| swipe | 依设备分辨率在屏幕中部滑动一次，方向为 up、down、left、right |
| scrollUntil | 先检查目标，再按手指移动方向滚动。要求 guard 和 1 到 8 次的 maxSwipes。目标出现后停止，不自动点击 |
| back | 发送一次系统返回键，可用 guard 限制前置页面 |
| dismiss | 只在已知弹窗标记 guard 出现时点击明确的 target 一次，再确认标记消失。无此标记则不点击 |

选择器可组合 id、text、desc、enabled、checked 和 selected。对需要确认页面的操作使用 guard。每个动作都有独立超时，实际耗时还受单次 ADB 调用影响。未识别的弹窗没有通用自动关闭逻辑。同步时，源步骤的显式动作优先，只有意图与步骤身份仍匹配才复用已有流程动作。普通用例动作 tap、swipe、back、pressKey BACK 和 waitAfter 可直接导入；fill、相对定位和其他按键仍需探索。旧资产的输入、单手势和独立断言路径保留，单个步骤不可混合这些路径与导航动作。

导航回归测试在 `scripts/selftest-navigation.mjs` 中，覆盖不同窗口格式、隐藏节点、错误页面、重复目标、弹窗出现与缺席、滚动上限、动作顺序、返回、等待、源文件变化和仅记录报告。弹窗和部分异常路径仅在模拟设备验证。
