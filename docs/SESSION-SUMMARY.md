# mobile-app-test 项目总结（对话沉淀）

> 生成时间：2026-12-04
> 用途：新会话接手时的完整背景。先读本文件，再读 `SKILL.md` 与 `README.md`。

---

## 1. 项目目标

做一个**手机端 App 自动化测试**能力：

- 输入自然语言用例 → 在真机/模拟器上执行 → 把执行事实沉淀成**可重复、独立复测的语义资产**。
- 重点平台：Android（华为 Pura 70 Pro 真机）；iOS 不优先。
- 模型直接使用 DSH（deepseek-flash 多模态），**不接本地 VLM**。

### 架构演进（重要）

| 阶段 | 方案 | 状态 |
|---|---|---|
| 初版 | Maestro 编译确定性脚本 | ❌ 已废弃（用户明确要求删掉） |
| 当前 | **DSH 原生 agent + 语义资产库** | ✅ 当前方案 |

当前架构核心：**agent 自己看屏（`read_image`）+ `mtest device` 操作 + 资产库沉淀/自愈**。没有独立的脚本编译链。

---

## 2. 仓库结构

```
D:\workplace\mobile_ai_test\
├── mtest.cmd                     CLI 入口（node src/cli.ts 包装）
├── src/                          TypeScript 源码（Node 24 原生 type-stripping）
├── cases/*.case.yaml             测试用例（自然语言 + 断言）
├── assets/
│   ├── apps/<pkg>/flows/*.yaml   流程资产（意图步骤/断言/前置/观测）
│   ├── apps/<pkg>/pages/*.yaml   页面锚点（intent→anchors，带命中/失效计数）
│   ├── apps/<pkg>/known-issues.yaml  已知坑 / bad cases（带作用域）
│   └── kb/<pkg>/<name>@<WxH>.yaml   安全键盘坐标表
├── data/testdata.yaml            测试数据库（带标签 + verified + 用例 @引用）
├── reports/<runId>/              步骤级测试报告（meta/steps/report.md/steps/*.png）
├── web/index.html                管理面板（苹果风格）
├── scripts/                      自测脚本 + git 代理 + mock adb
├── docs/                         文档
└── regression/                   用户提供的参考框架（已 gitignore）
```

---

## 3. CLI 命令面（`mtest.cmd <cmd>`）

| 命令 | 说明 |
|---|---|
| `doctor` | 环境自检（node/adb/设备/资产） |
| `device list/shot/tap/input/find/dump/reset/props` | 设备操作（find 用 kind text/id/desc） |
| `standardize <case>` | 用例执行前预检：缺前置/断言/匹配不到 → 拦下 |
| `asset list/import` | 资产查看 / 用例登记为流程资产 |
| `sediment anchor/obs/...` | 沉淀锚点/观测 |
| `replay plan/run` | 按资产生成重放计划 |
| `report list/show` | 报告列表 / 步骤级详情 |
| `report cases` | 按用例归纳：每个用例 + 它的历史执行记录（未执行的也列出来） |
| `web --port 8090` | 启动管理面板 |
| `kb list/show/set` | 安全键盘坐标表 |
| `secure-input --app --keyboard --text` | 坐标盲点输入（绕过防注入） |
| `record start/step/finish` | 步骤级测试记录（每步截图+状态+备注） |
| `issue add/list` | 已知坑（bad cases）记录/查看（带作用域） |
| `context --app --flow` | **组装最小上下文包**（流程+页面+键盘+相关坑，按需加载） |
| `data list/get/tags` | 测试数据按标签取用（不整库塞上下文） |
| `data lint` | 测试数据整库自检（重复 id/非法标签/等级不一致/悬空归属/重复手机号） |

退出码：0 pass / 1 fail / 2 usage / 3 env / 4 policy / 5 internal。

---

## 4. 语义资产库

### 4.1 四类内容

1. **flows** — 流程资产：`intent_steps` + `assertions` + `preconditions` + `observations` + `pages`（流程经过的页面）
2. **pages** — 页面锚点：`intent → [{kind, value, hits, misses}]`；命中率决定稳定性
3. **known-issues** — 踩过的坑：`id/category/symptom/workaround/scopes`
4. **kb** — 安全键盘坐标表：`字符 → (x,y)`

### 4.2 已知坑的作用域设计

每个坑带 `scopes`（`global` / `page:<名>` / `flow:<id>` / `kb:<名>`），**按需加载**：

```
mtest context --app cn.gov.pbc.dcep --flow DCEP-TRANSFER-WALLET-001
# → 流程 + 4 个页面锚点 + 2 张键盘 + 11 个相关坑（不是全部）

mtest context --app cn.gov.pbc.dcep --flow DCEP-LOGOUT-001
# → 只 8 个相关坑
```

### 4.3 当前已有资产

- **flows**：DCEP-LOGIN-001/002、DCEP-LOGOUT-001、DCEP-OPEN-WALLET-001、DCEP-RECHARGE-001、DCEP-TRANSFER-BANK-001、DCEP-TRANSFER-WALLET-001、DCEP-TX-001
- **pages**：home、login、login_pwd、my、pay_code、service、settings、card_back、transfer、transfer_amount、result
- **kb**：`login@1260x2844`（5 键）、`pwd@1260x2844`（11 键）

---

## 5. 测试数据库（`data/testdata.yaml`）

### 设计原则

- 每条数据：`id + app + kind + tags + verified + fields + note`
- **标签 = 数据本身的属性（钱包等级）**，不是场景（场景标签太模糊，已废弃）
- **一条真实实体只登记一次**：一个手机号 = 一条 account，钱包编号/余额/等级挂在它下面（不再单独登记「钱包」条目）
- **`verified: true` 才代表真机核实过**；没核实的别当结论
- **用例里用 `@<id>.<field>` 引用**，不许抄值（抄一份就多一个漂移点）

### 当前 12 条数据（2026-12-04 真机核实）

| id | kind | 内容 | 等级 | 核实 |
|---|---|---|---|---|
| dcep-primary-account | account | 15129227815 / qwqw1212 / 147258；钱包 **6135**、¥0.00 | 四类 | ✅ |
| dcep-liyu | account | 李瑜 15575663112；身份证 371726199102254018；钱包 **0815**、¥0.00、**未绑卡** | 四类 | ✅ |
| dcep-tangpeng | account | 唐鹏 13064420343；身份证 140226197711267068；钱包 **0823** 等 **3 个软钱包**、¥61.42 | 二类 | ✅ |
| dcep-jianglan | account | 蒋兰 13836050047；身份证 350201199411273635；钱包 **0849**、¥352.66 | 二类 | ✅ |
| dcep-accidental-account | account | 14713186195；钱包 **7281**、¥499.96；密码即 qwqw1212 | 四类 | ✅ |
| dcep-secondary-account | account | 15891393786 / qwqw1414 / 雷昕宇（收款人，**skip**） | 未核实 | ✅ |
| dcep-amount-small | amount | 0.01 | — | ✅ |
| dcep-sms-code | other | 666888（通用验证码） | — | ✅ |
| dcep-keyboard-login | keyboard | login@1260x2844（q/w/1/2 + switch） | — | ✅ |
| dcep-keyboard-pay | keyboard | pwd@1260x2844（0-9 + del） | — | ✅ |
| dcep-pay-result | assertion | CashierResultActivity / 转钱包成功 | — | ✅ |
| dcep-device-huawei | device | 2NP0224A08005307 / HBN-AL00 | — | ✅ |

### 账号 ↔ 钱包 对照

| 账号 | 钱包编号 | 等级 | 余额 | 备注 |
|---|---|---|---|---|
| **15129227815** | 0201****6135 | 四类匿名 | ¥0.00 | 主账号，密码齐全 |
| **14713186195** | 0201****7281 | 四类匿名 | **¥499.96** | 误注册号，密码 qwqw1212，可登录 |
| **15575663112**（李瑜） | 0201****0815 | 四类匿名 | ¥0.00 | **一张卡都没绑**，3 张待绑卡 |
| **13064420343**（唐鹏） | 0201****0823 | 二类 | ¥61.42 | **3 个软钱包**（浙商 + 2 家虚拟机构） |
| **13836050047**（蒋兰） | 0201****0849 | 二类 | ¥352.66 | 可跑绑卡/充值/转银行卡类 |
| 15891393786 | 未查 | 未核实 | 未查 | 密码 qwqw1414 不合约定，标 skip |

> 早前 §13 把 7281 记在 15129227815 名下、把 6135 记在 14713186195 名下——**记反了**。2026-12-04 分别登录确认：15129227815 是 6135/¥0.00，14713186195 是 7281/¥499.96。

### 怎么查钱包等级（用户给的方法，已验证）

```
首页 → 点卡片上半部翻转 → 卡片背面「钱包升级」
  匿名钱包：页面是「选择升级实名钱包类型」，点说明里的「点击了解钱包类型」
            → 弹层标题「当前为X类匿名钱包」，表格里高亮的那一列就是等级
  已实名钱包：页面直接写「当前等级：X类钱包」
```

注意：升级页默认勾选「二类钱包」只是**升级目标**，不是当前等级，别被它骗了。

### 怎么查已绑卡

```
首页 → 翻转卡片 → 银行卡管理
  有卡：列「浙商银行 储蓄卡 6223 **** **** 8748」+「虚拟运营机构 7777 **** **** 5684」
  无卡：只有「绑定银行卡」按钮
```

用户给的「绑定银行卡」列是**待绑/可绑的卡**，不等于已绑——李瑜有 3 张待绑卡但一张都没绑。

标签体系（用 App 自己的四档叫法）：`四类`（=匿名，不能充值/转银行卡/绑卡）、`三类`（弱实名）、`二类`（实名+绑卡，可充值/转银行卡）、`一类`（需网点办理）。

### 用法 / 自检

```powershell
mtest data lint                      # 整库自检：重复 id / 非法标签 / 等级与 tags 不一致 / 悬空 ownerAccount / 重复手机号
mtest data tags                      # 看标签
mtest data list --tag 二类           # 按标签取
mtest data get dcep-primary-account  # 按 id 取
```

用例里不抄值，改引用：

```yaml
preconditions:
  data:
    phone: "@dcep-primary-account.phone"
    payPwd: "@dcep-primary-account.payPwd"
```

`mtest standardize` 会展开引用并拦下：悬空条目/字段、**掩码值**（`0201****7281` 不能拿去输入）、**不存在的安全键盘表**。


> 曾被清掉的 11 条新数据（童东/林瑞/余建平/李玉/黄鹏/田丹/王佳/郑坤/杨玉珍/李畅/王浩）：
> 这些号**在 App 里都未注册**，属于「环境搞错了」，已从数据库移除。

---

## 6. 报告系统（步骤级）

```powershell
mtest record start --name "DCEP-TX-001 查看交易记录" --app cn.gov.pbc.dcep  # 返回 runId
mtest record step --run <runId> --name "打开交易记录" --status pass|fail|blocked --shot <png> --note "..."
mtest record finish --run <runId> --result pass|fail|blocked
```

产出：

```
reports/<runId>/
├── meta.json     {runId, name, app, result, steps, startedAt, finishedAt}
├── steps.json    [{seq, name, status, note, shot, ts}]
├── report.md     步骤级 markdown（每步带截图）
└── steps/01-<步骤名>.png
```

**三种状态**：✅ pass / ❌ fail / ⛔ blocked（前置不满足，不算失败）。

---

## 7. 管理面板（http://127.0.0.1:8090）

```powershell
cd D:\workplace\mobile_ai_test
mtest.cmd web --port 8090
```

6 个 tab（苹果风格：浅色、大圆角、SF 字体、Apple 蓝）：

| Tab | 内容 |
|---|---|
| 用例 | 统计卡 + 表格 + app 筛选 + 点击看 YAML |
| 资产 | 按 app 分组，流程/页面/已知坑；流程详情含「该流程相关坑（按需加载）」 |
| 测试数据 | 钱包等级标签筛选 + 数据卡片 |
| 键盘表 | 坐标表列表 |
| 报告 | **按用例归纳**：一行一个用例（最近结果/执行次数/最近时间），点进去看该用例的历史执行记录，再点某次看步骤级截图（未执行过的用例显示「未执行」） |
| 实时屏幕 | 抓取手机画面 |

后端接口：`/api/cases /api/apps /api/data /api/datatags /api/kb /api/reports /api/report /api/page /api/flow /api/context /api/issues /api/case /api/live.png`

---

## 8. 用例清单（19 个）

### dcep（14 个）

| 用例 | 说明 | 状态 |
|---|---|---|
| DCEP-LOGIN-001 | 手机号登录到验证码页 | ✅ 3 步通过 |
| DCEP-LOGIN-002 | 登录（含盲点密码） | ✅ 6 步通过 |
| DCEP-LOGOUT-001 | 退出登录 | ✅ 5 步通过 |
| DCEP-TX-001 | 查看交易记录 | ✅ 3 步通过（校验记录内容） |
| DCEP-TRANSFER-WALLET-001 | 转钱包（手机号，含姓名+支付密码盲点） | ✅ 10 步通过（真实转账 0.01） |
| DCEP-OPEN-WALLET-001 | 开立浙商钱包 | ✅ 5 步通过（新号 15129220001 开出 0201****0335） |
| DCEP-RECHARGE-001 | 银行卡充值 | ✅ 5 步通过（真实充值 0.01，余额 352.65→352.66） |
| DCEP-RECHARGE-MOBILE-001 | 手机银行充值 | ⛔ 手机银行测试版需选服务地址+登录，无银行凭证 |
| DCEP-REGISTER-001 | 注册新账号 | ✅ 5 步通过（用 15129220001 新注册，账号已建、未开钱包） |
| DCEP-TRANSFER-BANK-001 | 转银行卡 | ✅ 4 步通过（真实转出 0.01，余额 352.66→352.65） |
| DCEP-TRANSFER-WALLETID-001 | 钱包编号转账 | ⛔ 参考脚本给的 0111220092200047 实测「钱包不存在」；仍缺有效完整编号 |
| DCEP-BIND-BANK-001 | 拉起手机银行绑卡 | ⛔ DCEP 侧走到「协议→拉起手机银行」全通，卡在银行侧白屏（未选环境/未登录） |
| DCEP-BIND-BANK-NUM-001 | 卡号绑卡 | ⛔ 缺「二类 + 未绑卡号」组合（李瑜有卡但四类） |
| DCEP-UNBIND-BANK-001 | 解绑银行卡 | ✅ 7 步通过（移除虚拟运营机构卡 7777****0127） |

> 2026-12-04 复跑结果：**3 通过 / 6 阻塞**，每个用例都有步骤级证据（`mtest report list`）。
> 三条通过的真实动了钱：转出 0.01、充值 0.01、解绑一张虚拟卡。

### 其他（5 个）

contacts-001、settings-002/003/004（模拟器用）、invalid-001（坏样例，校验必失败）

---

## 9. 参考框架（regression/）13 个案例已全部录入

`regression/regression/cases/*.py` → 对应我们的用例：

| 参考 | 我们 |
|---|---|
| login | DCEP-LOGIN-001/002 |
| logout | DCEP-LOGOUT-001 |
| wallet_transactions | DCEP-TX-001 |
| open_wallet | DCEP-OPEN-WALLET-001 |
| register | DCEP-REGISTER-001 |
| transfer_phone | DCEP-TRANSFER-WALLET-001 |
| transfer_walletID | DCEP-TRANSFER-WALLETID-001 |
| transfer_wallet_to_bank | DCEP-TRANSFER-BANK-001 |
| recharge_wallet | DCEP-RECHARGE-001 |
| recharge_mobile_bank | DCEP-RECHARGE-MOBILE-001 |
| bind_bank_card | DCEP-BIND-BANK-001 |
| bind_bank_card_by_number | DCEP-BIND-BANK-NUM-001 |
| unbind_bank_card | DCEP-UNBIND-BANK-001 |

---

## 10. 已知坑清单（known-issues）

| id | 类别 | 现象 | 解法 |
|---|---|---|---|
| anonymous-wallet | precondition | 匿名钱包不能充值/转银行卡/绑卡 | 升级二类+绑卡 |
| fast-input-drops | input | `input text` 快输入丢键（11位进4位） | **0.5–1.1s/字慢速**，输完校验 |
| flag-secure-pwd | security | 密码页 FLAG_SECURE 黑屏、input text/keyevent 被拒 | **坐标盲点 `secure-input`** |
| chinese-input | input | `input text` 中文抛 NullPointerException | 拼音 + **从最右点候选**（颜文字宽度不等） |
| animated-page-dump | ui | 主界面动画导致 dump 报 could not get idle state | 重试 / 截图估算坐标 |
| h5-no-a11y | ui | H5 页层级读不到内容 | 视觉/OCR，或用 activity 断言 |
| shared-id-tv-title | ui | 服务页卡片共用 tv_title | 用 text 锚点 |
| location-permission | navigation | 位置权限反复弹 | 先点允许 |
| guide-overlay | navigation | 新手引导浮层遮挡 | 点跳过/X |
| name-confirm | security | 转账填收款人姓名首字（中文） | 拼音+候选；选过一次后排第一 |
| bank-list-scroll | navigation | 运营机构列表需滑动 | 先滑到底 |
| uiautomator-server-blocked | environment | uiautomator2 server 被华为「应用未备案」拦截 | 纯 adb + 坐标 |
| my-page-scroll | navigation | 「我的」页需下滑才见「更多设置」 | 先上滑 |
| h5-result-no-text | ui | 转账结果页 H5 读不到文字 | `activityEquals: CashierResultActivity` |
| fingerprint-prompt | ui | 转账成功弹「指纹支付」推荐框挡「完成」 | 先点 X 再点完成 |

---

## 11. 关键技巧（实战验证）

### 11.1 手机号输入（最可靠）

```powershell
$phone = "15129227815"
& $adb shell input tap 711 701          # 聚焦输入框
& $adb shell input keyevent KEYCODE_MOVE_END
for ($i=0; $i -lt 20; $i++) { & $adb shell input keyevent KEYCODE_DEL }   # 清空（App 会回填）
foreach ($ch in $phone.ToCharArray()) { & $adb shell input text $ch; Start-Sleep -Milliseconds 1000 }
# 输完必须校验 common_view_decp_account_et 的 text
```

### 11.2 安全键盘盲点（密码）

```powershell
node src/cli.ts secure-input --serial $S --app cn.gov.pbc.dcep --keyboard login --text qwqw
& $adb shell input tap 167 2637          # 切数字层
node src/cli.ts secure-input --serial $S --app cn.gov.pbc.dcep --keyboard login --text 1212
```

- 登录密码 `qwqw1212` = 字母层 q,w,q,w + 切换 + 数字层 1,2,1,2
- 支付密码 `147258`（纯数字，pwd 键盘）
- 设置登录密码页（SetPwdActivity）也是 FLAG_SECURE，同样用盲点

### 11.3 中文输入（姓名首字）

1. 切小写（点 shift）
2. 切中文（点 中/英）
3. 打拼音（如 lei）
4. 候选里点「雷」——**从最右边点**（颜文字宽度不一，坐标易偏）；若 IME 已记住，雷会排第一，点最左即可

### 11.4 关键页面坐标（1260×2844）

- 登录页：手机号框 (711,701)、协议 (167,906)、验证并登录 (630,1182)
- 验证码页：`input text 666888` 自动提交
- 密码页：提交 (630,1204)
- 首页正面：收付钱 (258,2076)、充钱包 (505,2076)、转钱包 (753,2076)、转银行卡 (1001,2076)
- 首页卡片翻转：点卡片上半部 (630,1000)
- 卡片背面：交易记录 (315,1178)、回到首页 (670,2133)，更多功能行 (转钱/充钱包/转银行卡) 在 y≈1738
- 我的 tab (1050,2750)
- 更多设置页的「退出登录」按钮：**在屏幕底部 `[0,2473][1260,2844]`**（不是截图目测的中部）
- 退出确认弹窗按钮：`[0,2453][1260,2639]`

> **坐标换算坑**：截图是 1260×2844，模型看到的是 837×1890 预览。目测坐标 ×1.505 才对得上。
> 拿不准就用 `uiautomator dump` 取 `bounds`（权限弹窗、H5 弹层尤其容易偏）。
> 2026-12-04 就因为「从手机银行导入」点偏了 780px，误判成「点了没反应」。

### 11.5 绑卡 / 解绑 / 充值 / 转银行卡（2026-12-04 实测）

**绑卡（DCEP-BIND-BANK-001）**
```
卡片背面 → 银行卡管理 → + 绑定银行卡
  → 输入钱包支付密码（pwd 键盘盲点）
  → 选银行（浙商在列表底部，需上滑；也可在顶部框输卡号 = 卡号绑卡）
  → 底部弹「选择绑卡方式」→ 从浙商银行手机银行导入   ← 这行在屏幕最底部 y≈2512，别点上面
  → 「银行卡服务协议」弹层 → 同意并继续（y≈2673）
  → 拉起 com.czbank.mbank
```

**解绑（DCEP-UNBIND-BANK-001）**
```
卡片背面 → 银行卡管理 → 点具体那张卡（不是「…」菜单，那个是「随用随充设置」）
  → 详情页底部「移除银行卡」→ 弹框「移除尾号XXXX的银行卡?」→ 移除
  → 输入支付密码 → 回到卡列表（**没有成功页**，以卡片消失为判据）
```

**充值 / 转银行卡**
```
首页 充钱包(505,2076) / 转银行卡(1001,2076)
  → App 自带数字键盘输入金额（0 在 (313,2724)、. 在 (768,2724)、1 在 (167,2166)）
  → 下一步 / 确定 → 支付密码盲点
  → RechargeResultActivity「充钱包成功」/ DepositResultActivity「转银行卡成功」
  → 充值后可能弹「指纹支付」推荐框遮住完成按钮 → 点弹层左上 X (126,1206)
```

---

## 12. 环境信息

- 真机：华为 Pura 70 Pro（serial `2NP0224A08005307`，Android 12，1260×2844）
- adb：`%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`（`mtest` 会自动找）
- Node 24（原生 TS type-stripping，ESM `.ts` 导入）
- npm 依赖：仅 `yaml`
- 登录口令统一：**qwqw1212**（所有号一样；对不上的视为他人数据，标 `skip`）
- 支付密码统一：**147258**；短信验证码恒 **666888**
- 测试账号：15129227815（四类 ¥0.00）、14713186195（四类 ¥499.96）、李瑜 15575663112（四类 ¥0.00）、唐鹏 13064420343（二类 ¥61.42）、蒋兰 13836050047（二类 ¥352.66）
- 第二账号：15891393786 / qwqw1414 / 姓名 雷昕宇（首字 雷）— 密码不合约定，标 skip，只当收款人
- 浙商银行手机银行：已安装（`com.czbank.mbank`，测试版，需选服务环境+登录）

### Git

- 远程：`https://github.com/DLeonardoWu/mobile-app-test`
- `main` 最新提交：`42907aa`（feat: dcep test cases + verified transfer-wallet flow）
- **推送必须走代理**（GitHub DNS 被污染）：
  ```powershell
  $p = Start-Process node -ArgumentList 'scripts/git-proxy.mjs','8899' -PassThru -WindowStyle Hidden
  Start-Sleep 2
  git -c http.proxy=http://127.0.0.1:8899 push "https://x-access-token:<TOKEN>@github.com/DLeonardoWu/mobile-app-test.git" main
  Stop-Process -Id $p.Id -Force
  ```
  代理硬编码可用 IP `20.6.7.17`；推前确认 8899 无残留进程。
- `.gitignore` 已排除：node_modules/lib/reports/traces/regression/research/artifacts 等

---

## 13. 当前状态与待办

### 已完成

- ✅ 语义资产库（flows/pages/known-issues/kb）
- ✅ 测试数据库（钱包等级标签，按需取）
- ✅ 步骤级报告（每步截图 + pass/fail/blocked）
- ✅ 管理面板（6 tab，苹果风格，app/标签筛选）
- ✅ 13 个参考案例全部录入
- ✅ 5 个 dcep 用例真机通过（含 2 次真实 0.01 转账）

### 待办 / 未决

1. ~~**设备当前账号状态待确认**~~ → **已查清（2026-12-04）**：15129227815 = 钱包 6135 / 匿名 / ¥0.00；14713186195 = 钱包 7281 / 匿名 / **¥499.96**。§5 表格已更正。
2. ~~**14713186195 的登录密码没有记录**~~ → **已解决**：密码就是统一口令 `qwqw1212`，2026-12-04 已实测登录，¥499.96 可正常使用。
3. **15129227815 余额 ¥0.00** → 涉及转账/支付的用例（DCEP-TRANSFER-WALLET-001 等）现在跑必然失败。改用有钱的号：`14713186195`（¥499.96，四类）、`蒋兰`（¥352.66，二类）、`唐鹏`（¥61.42，二类）。
4. **15891393786 的钱包等级未核实** → 密码 `qwqw1414` 不合统一口令，已标 `skip`（疑似他人专用数据），不再追查。收款人角色不受影响。
5. **李瑜一张卡都没绑** → 3 张待绑卡都在表里，是 `DCEP-BIND-BANK-001` / `DCEP-BIND-BANK-NUM-001` 的现成素材（这两个用例现在因为「无可用银行卡」blocked）。
6. **唐鹏有 3 个软钱包**（浙商 + 2 家虚拟运营机构）→ 提现/转账时注意别选错钱包；表里只给了浙商那个编号。
7. **9 个 blocked 用例已复跑**：3 通过（转银行卡/充值/解绑）、6 仍阻塞。剩下的阻塞都是**数据/凭证**问题，不是流程问题：
   - 开钱包：5 个号都已有浙商钱包
   - 注册：没有未注册手机号
   - 钱包编号转账：缺完整 16 位钱包编号（App 只显示掩码）
   - 卡号绑卡：缺「二类 + 未绑卡号」组合
   - 绑卡/手机银行充值：浙商手机银行测试版未选环境、未登录
8. **DCEP-OPEN-WALLET-001 引用的 `captcha` 键盘表不存在**（assets/kb 只有 login/pwd 两张），standardize 现在会拦下。
9. **git 未提交**：`record/issue/context/data/data lint/面板/引用化改造` 等改动尚未 commit（`data/` 已在 .gitignore 里排除）。
10. **可选**：把面板做成开机自启；wireless adb 兜底。

### 重启面板

```powershell
cd D:\workplace\mobile_ai_test
mtest.cmd web --port 8090
```

---

## 14. 教训（给新会话）

- **不要造假绿**：跑不通就记 blocked/fail 并写清原因。
- **H5 页面**（交易记录/结果页/更多设置）层级不可靠：用 activity 判定或截图，别信 text。
- **手机号/密码输入必须慢**（1s/字）并**输完校验**，否则静默丢键。
- **安全键盘**（FLAG_SECURE）只能坐标盲点，坐标表存 `assets/kb/`。
- **资产要按需加载**：用 `mtest context` / `data list --tag`，不要把整库塞进上下文。
- **新账号数据先确认环境**：App 里未注册的号会弹「注册账号」，不要盲目注册（会产生真实账号/钱包）。
- **数据只登记一次**：一个手机号一条 account，钱包挂在账号下；用例里用 `@id.field` 引用，抄值就是给自己埋漂移。
- **掩码值不是数据**：`0201****7281` 只能给人看，不能输入/断言，别写进 preconditions。
- **账号 ≠ 钱包归属**：核实要「登录账号」和「首页钱包编号」两处都看，只看一处就会像这次一样把两个账号的钱包记反。
- **FLAG_SECURE 键盘表是能力边界**：表里没有的字符，对应密码就输不进去。校准到什么程度要写进 note，别让人以为整张表可用。
- PowerShell 5.1 读写 UTF-8 文本易乱码，处理中文 JSON/YAML 用 Node。
