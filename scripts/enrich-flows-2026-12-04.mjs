// 一次性脚本：给流程资产补「经过的页面」+ 2026-12-04 的执行观测（幂等）
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

const FLOWS = 'assets/apps/cn.gov.pbc.dcep/flows';
const TS = '2026-12-04T09:20:00.000Z';

/** flowId -> { pages, obs } */
const SPEC = {
  'DCEP-LOGIN-001': { pages: ['login'], obs: { result: 'pass', note: '2026-12-04 真机复跑通过（run-1796345969969）' } },
  'DCEP-LOGIN-002': { pages: ['login', 'login_pwd', 'home'], obs: { result: 'pass', note: '2026-12-04 用 15129227815/15575663112/13064420343/13836050047 多次登录通过' } },
  'DCEP-LOGOUT-001': { pages: ['home', 'my', 'settings', 'login'], obs: { result: 'pass', note: '2026-12-04 多次执行；更多设置在「我的」页最底部，需先上滑' } },
  'DCEP-TRANSFER-WALLET-001': { pages: ['home', 'transfer', 'transfer_amount', 'result'], obs: { result: 'pass', note: '真实转账 0.01 通过' } },
  'DCEP-TX-001': { pages: ['home', 'card_back'], obs: { result: 'pass', note: '交易记录是 H5，层级读不到内容，用 activity/截图判定' } },
  'DCEP-RECHARGE-001': {
    pages: ['home', 'recharge', 'result_recharge'],
    obs: { result: 'pass', note: '2026-12-04 蒋兰真机执行通过（run-1796372729748）：充值 0.01，余额 352.65→352.66；结果页 RechargeResultActivity，会弹指纹支付推荐框' },
  },
  'DCEP-TRANSFER-BANK-001': {
    pages: ['home', 'deposit', 'result_deposit'],
    obs: { result: 'pass', note: '2026-12-04 蒋兰真机执行通过（run-1796372627178）：转出 0.01，余额 352.66→352.65；结果页 DepositResultActivity' },
  },
  'DCEP-OPEN-WALLET-001': {
    pages: ['home', 'open_wallet'],
    obs: { result: 'pass', note: '2026-12-04 新号 15129220001 开通浙商匿名钱包 0201****0335 通过（run-1796375454490）；支付密码两屏各输一次，不能是重复/连续数字' },
  },
  'DCEP-REGISTER-001': {
    pages: ['login', 'register', 'set_pwd', 'home'],
    obs: { result: 'pass', note: '2026-12-04 用 15129220001 注册通过（run-1796375185099）；需先给位置权限，否则卡在「同意并注册」' },
  },
  'DCEP-UNBIND-BANK-001': {
    pages: ['home', 'card_back', 'bank_cards'],
    obs: { result: 'pass', note: '2026-12-04 解绑蒋兰的虚拟运营机构卡 7777****0127 通过（run-1796372835308）；无成功页，以卡片从列表消失为判据' },
  },
  'DCEP-BIND-BANK-001': {
    pages: ['home', 'card_back', 'bank_cards', 'bind_card_method'],
    obs: { result: 'fail', note: '2026-12-04 走到「同意银行卡服务协议→拉起浙商手机银行」全通（run-1796373381189），卡在银行侧：手机银行是测试版，需先选服务地址+登录，未登录时 MarsH5Container 白屏' },
  },
  'DCEP-BIND-BANK-NUM-001': {
    pages: ['home', 'card_back', 'bank_cards', 'bind_card_method'],
    obs: { result: 'fail', note: '2026-12-04 未执行（run-1796373506829）：缺「二类 + 未绑卡号」组合，李瑜有 3 张未绑卡但钱包是四类' },
  },
  'DCEP-TRANSFER-WALLETID-001': {
    pages: ['home', 'transfer', 'transfer_amount', 'result'],
    obs: { result: 'fail', note: '2026-12-04 参考脚本给的 0111220092200047 实测「钱包不存在」（run-1796375055682）；键盘「确定」只收键盘+提交，失败弹 toast 后停在原页' },
  },
  'DCEP-RECHARGE-MOBILE-001': {
    pages: ['home', 'recharge'],
    obs: { result: 'fail', note: '2026-12-04 未完成（run-1796373172036）：同 BIND-BANK，卡在浙商手机银行测试版未选环境/未登录' },
  },
};

let changed = 0;
for (const [id, spec] of Object.entries(SPEC)) {
  const p = join(FLOWS, `${id}.yaml`);
  const doc = parse(readFileSync(p, 'utf8'));
  const before = JSON.stringify(doc);
  doc.pages = spec.pages;
  doc.observations = doc.observations || [];
  const dup = doc.observations.some((o) => o.ts === TS && o.note === spec.obs.note);
  if (!dup) doc.observations.push({ ts: TS, result: spec.obs.result, note: spec.obs.note });
  if (JSON.stringify(doc) !== before) {
    writeFileSync(p, stringify(doc), 'utf8');
    changed++;
  }
  console.log(`${id.padEnd(28)} pages=${doc.pages.length} obs=${doc.observations.length}`);
}
console.log(`\n更新 ${changed} 个流程文件`);
