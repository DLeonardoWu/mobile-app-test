// 一次性脚本：把 2026-12-04 真机跑下来的界面元素补进资产库（幂等，可重复执行）
// 规则：同一 intent 下按 kind+value 去重；新页面整页创建。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

const BASE = 'assets/apps/cn.gov.pbc.dcep';
const PAGES = join(BASE, 'pages');
const TODAY = '2026-12-04T09:20:00.000Z';

/** page -> [[intent, kind, value], ...] */
const SPEC = {
  home: [
    ['钱包资产', 'text', '钱包资产'],
    ['消费红包', 'text', '消费红包'],
    ['碰一碰', 'text', '碰一碰'],
    ['扫一扫', 'text', '扫一扫'],
    ['我的', 'text', '我的'],
    ['服务', 'text', '服务'],
  ],
  card_back: [
    ['钱包升级', 'text', '钱包升级'],
    ['银行卡管理', 'text', '银行卡管理'],
    ['钱包限额', 'text', '钱包限额'],
    ['钱包快付管理', 'text', '钱包快付管理'],
    ['生物支付', 'text', '生物支付'],
    ['小额免密', 'text', '小额免密'],
    ['支付密码', 'text', '支付密码'],
    ['更多功能', 'text', '更多功能'],
  ],
  my: [
    ['钱包总资产', 'text', '钱包总资产'],
    ['软钱包', 'text', '软钱包'],
    ['硬钱包', 'text', '硬钱包'],
    ['创建我的数字身份', 'text', '创建我的数字身份'],
    ['开通或添加钱包', 'text', '开通/添加钱包'],
    ['支付设置', 'text', '支付设置'],
    ['钱包快付管理', 'text', '钱包快付管理'],
    ['帮助与反馈', 'text', '帮助与反馈'],
    ['更多设置', 'text', '更多设置'],
    ['头像气泡', 'text', '点击设置您的专属头像吧'],
  ],
  settings: [
    ['账号与安全', 'text', '账号与安全'],
    ['语言设置', 'text', '语言设置'],
    ['辅助功能', 'text', '辅助功能'],
    ['桌面小组件', 'text', '桌面小组件'],
    ['皮肤设置', 'text', '皮肤设置'],
    ['隐私', 'text', '隐私'],
    ['关于我们', 'text', '关于我们'],
  ],
  login: [
    ['页面标题', 'text', '手机号登录'],
    ['未注册提示', 'text', '未注册的手机号验证后将自动注册账号'],
    ['密码登录入口', 'text', '密码登录'],
    ['语言切换', 'text', 'Language'],
  ],
  login_pwd: [
    ['密码框', 'text', '请输入登录密码'],
  ],
  pay_code: [
    ['付款钱包', 'text', '付款钱包'],
    ['收钱', 'text', '收钱'],
    ['使用说明', 'text', '使用说明'],
  ],
  transfer: [
    ['钱包编号转钱tab', 'text', '钱包编号转钱'],
    ['收款人钱包编号框', 'text', '请输入收款人钱包编号'],
    ['发红包', 'text', '发红包'],
    ['最近转钱', 'text', '最近转钱'],
    ['转钱提示', 'text', '转钱提示:'],
  ],
  transfer_amount: [
    ['立即转钱', 'text', '立即转钱'],
  ],
  service: [],
  result: [],
};

// 新增页面（本轮首次用到的界面）
const NEW_PAGES = {
  card_back_note: null,
  account_security: [
    ['登录账号', 'text', '登录账号'],
    ['登录密码', 'text', '登录密码'],
    ['生物识别', 'text', '生物识别'],
    ['APP解锁方式', 'text', 'APP解锁方式'],
    ['辅助手机', 'text', '辅助手机'],
    ['辅助电子邮箱', 'text', '辅助电子邮箱'],
    ['安全问题', 'text', '安全问题'],
    ['挂失账号', 'text', '挂失账号'],
    ['注销账号', 'text', '注销账号'],
  ],
  user_protect: [
    ['查询本人实名钱包', 'text', '查询本人实名钱包'],
    ['风险管控申诉', 'text', '风险管控申诉'],
    ['登录设备管理', 'text', '登录设备管理'],
    ['账钱包挂失', 'text', '账号/钱包挂失'],
    ['账号注销', 'text', '账号注销'],
  ],
  wallet_upgrade: [
    ['升级页标题', 'text', '选择升级实名钱包类型'],
    ['了解钱包类型', 'text', '点击了解钱包类型'],
    ['升级按钮', 'text', '升级到二类钱包'],
    ['二类选项', 'text', '二类钱包'],
    ['三类选项', 'text', '三类钱包'],
    ['当前等级(已实名)', 'text', '当前等级：二类钱包'],
    ['当前等级(匿名)', 'text', '当前为四类匿名钱包'],
    ['一类列', 'text', '一类'],
    ['四类列', 'text', '四类'],
    ['完成', 'text', '完成'],
    ['确定', 'text', '确定'],
  ],
  wallet_assets: [
    ['活期余额', 'text', '活期余额'],
    ['币串信息', 'text', '币串信息'],
    ['立即升级', 'text', '立即升级'],
    ['计息公告', 'text', '计息公告'],
    ['升级提示', 'text', '请升级，得利息'],
  ],
  bank_cards: [
    ['绑定银行卡', 'text', '绑定银行卡'],
    ['浙商银行', 'text', '浙商银行'],
    ['储蓄卡', 'text', '储蓄卡'],
    ['虚拟运营机构', 'text', '虚拟运营机构'],
    ['移除银行卡', 'text', '移除银行卡'],
    ['移除确认', 'text', '移除尾号'],
    ['随用随充设置', 'text', '随用随充设置'],
    ['取消', 'text', '取消'],
  ],
  bind_card_method: [
    ['绑卡方式标题', 'text', '选择绑卡方式'],
    ['从手机银行导入', 'text', '从浙商银行手机银行导入'],
    ['输入卡号', 'text', '输入银行名称或本人卡号'],
    ['拍照添卡', 'text', '拍照添卡'],
    ['免输卡号快捷绑卡', 'text', '免输卡号，快捷绑卡'],
    ['银行卡服务协议', 'text', '银行卡服务协议'],
  ],
  open_wallet: [
    ['开通钱包标题', 'text', '开通钱包'],
    ['软钱包tab', 'text', '软钱包'],
    ['硬钱包tab', 'text', '硬钱包'],
    ['去开通', 'text', '去开通'],
    ['同意并开通', 'text', '同意并开通'],
    ['开通金额卡片', 'text', '开通或添加数字钱包'],
  ],
  register: [
    ['注册标题', 'text', '注册账号'],
    ['同意并注册', 'text', '同意并注册'],
    ['不同意', 'text', '不同意'],
    ['注册须知', 'text', '注册须知'],
    ['该手机号注册', 'text', '使用该手机号注册数字人民币App账号'],
  ],
  set_pwd: [
    ['设置登录密码标题', 'text', '设置登录密码'],
    ['新密码', 'text', '新密码'],
    ['新密码框', 'text', '请输入登录密码'],
    ['确认密码', 'text', '确认密码'],
    ['确认密码框', 'text', '再次输入新密码'],
    ['完成', 'text', '完成'],
  ],
  recharge: [
    ['充钱包标题', 'text', '充钱包'],
    ['当前余额', 'text', '当前余额'],
    ['最多可充', 'text', '本次最多可充'],
    ['下一步', 'text', '下一步'],
    ['从手机银行转入', 'text', '从手机银行转入'],
    ['确定', 'text', '确定'],
  ],
  deposit: [
    ['转银行卡标题', 'text', '转银行卡'],
    ['最多可转', 'text', '本次最多可转'],
    ['全部转出', 'text', '全部转出'],
    ['收款卡', 'text', '浙商银行储蓄卡'],
    ['确定', 'text', '确定'],
  ],
  result_recharge: [
    ['充值成功', 'text', '充钱包成功'],
    ['完成', 'text', '完成'],
    ['充钱到', 'text', '充钱到'],
  ],
  result_deposit: [
    ['转银行卡成功', 'text', '转银行卡成功'],
    ['完成', 'text', '完成'],
    ['转出到', 'text', '转出到'],
  ],
};

function loadPage(name) {
  const p = join(PAGES, `${name}.yaml`);
  if (!existsSync(p)) return { page: name, elements: [] };
  return parse(readFileSync(p, 'utf8'));
}

function merge(pageName, spec) {
  const doc = loadPage(pageName);
  doc.page = pageName;
  doc.elements = doc.elements || [];
  let added = 0;
  for (const [intent, kind, value] of spec) {
    let el = doc.elements.find((e) => e.intent === intent);
    if (!el) {
      el = { intent, page: pageName, anchors: [], lastSeen: TODAY };
      doc.elements.push(el);
    }
    el.anchors = el.anchors || [];
    if (!el.anchors.some((a) => a.kind === kind && a.value === value)) {
      el.anchors.push({ kind, value, hits: 1, misses: 0, lastSeen: TODAY });
      el.lastSeen = TODAY;
      added++;
    }
  }
  return { doc, added };
}

let totalAdded = 0;
const report = [];
for (const [page, spec] of Object.entries({ ...SPEC, ...NEW_PAGES })) {
  if (!spec) continue;
  const { doc, added } = merge(page, spec);
  writeFileSync(join(PAGES, `${page}.yaml`), stringify(doc), 'utf8');
  totalAdded += added;
  report.push(`${page.padEnd(18)} +${String(added).padStart(2)} 锚点  共 ${doc.elements.length} 个意图`);
}
console.log(report.join('\n'));
console.log(`\n新增锚点 ${totalAdded} 个；页面文件 ${readdirSync(PAGES).length} 个`);
