// 经审核的只读检查。共享流程有独立编号，不会复用目标用例的通过状态。
import type { Assertion, FlowAsset, FlowStep } from './assetlib.ts';
import type { NavigationAction } from './navigation.ts';
import { disposition } from './caseDisposition.ts';
import type { Selector } from './types.ts';

export const sectionApp = 'cn.gov.pbc.dcep';
const id = (key: string): Selector => ({id: sectionApp + ':id/' + key});
const text = (text: string): Selector => ({text});
const button = (text: string): Selector => ({text, className:'android.widget.Button'});
const part = (textContains: string): Selector => ({textContains, className:'android.widget.Button'});
const tap = (target: Selector, guard: Selector): NavigationAction => ({type:'tap', target, guard});
const wait = (target: Selector): NavigationAction => ({type:'wait', target, timeoutMs:22000});
const requirePage = (target: Selector): NavigationAction => ({type:'wait', target, guard:target, timeoutMs:11000});
const back = (guard: Selector): NavigationAction => ({type:'back', guard});
const scroll = (target: Selector, guard: Selector): NavigationAction =>
  ({type:'scrollUntil', direction:'up', maxSwipes:4, guard, target, timeoutMs:30000});
const has = (value: string): Assertion => ({fact:'text_contains', value});
const seen = (value: string): Assertion => ({fact:'text_visible', value});
const present = (key: string): Assertion => ({fact:'element_present', ...id(key)});
const step = (intent: string, actions: NavigationAction[], ...assertions: Assertion[]): FlowStep =>
  ({intent, actions, assertions});

const bank = {...id('main_back_iv_top_logo'),desc:'浙商银行'}, front = id('ll_pay_and_collect'), more = text('更多功能');
const org = {...id('main_front_ll_org_info'),desc:'浙商银行'};
const turn = tap(id('main_front_iv_top_org_bg'),front);
const wallet = step('核对浙商银行钱包及卡背功能', [requirePage(org),turn, requirePage(bank), wait(more)], {fact:'element_present',...bank}, seen('交易记录'));
const home = (...actions: NavigationAction[]) => step('返回钱包首页并核对卡片', [
  ...actions, wait(front)], present('main_front_iv_top_org_bg'), present('ll_pay_and_collect'));
const fromCard = (...actions: NavigationAction[]) => home(...actions, tap(id('main_back_bottom_tv_return_front'),more));
const manage = text('钱包管理');
const settings = step('进入钱包管理核对功能列表', [tap(more,bank),wait(text('硬钱包管理'))],seen('钱包管理'),seen('硬钱包管理'));
const debit = text('银行卡扣款管理'), cards = text('银行卡管理');
const cardList = step('核对银行卡管理与绑定入口', [tap(cards,bank),wait(debit)], seen('银行卡管理'),seen('银行卡扣款管理'),has('绑定银行卡'));
const cardBack = (...actions: NavigationAction[]) => fromCard(...actions,tap(button('返回'),debit),wait(more));
const detail = text('浙商银行 储蓄卡'), card = part('浙商银行,储蓄卡,');
const free = text('小额免密服务协议');
const walletStart = '已登录浙商银行钱包并停在首页';
const my = {...id('nav_my_item'),selected:true}, soft = text('软钱包');
const goMy = step('从浙商银行钱包核对我的页面', [requirePage(org),tap(id('nav_my_item'),front),wait(soft),{type:'scrollUntil',guard:my,target:id('tv_me_phone'),direction:'down',maxSwipes:2,timeoutMs:18000}],seen('软钱包'),present('tv_me_phone'));
const fromMy = (...actions: NavigationAction[]) => home(...actions,tap(id('nav_home_item'),my));
function group(key: string, title: string, ids: (number|string)[], scope: string, remaining: string, steps: FlowStep[], start = walletStart) {
  return {id:'CHECK-' + key, title, targets: ids.map(n => 'CASE-' + String(n).padStart(3,'0')), start, scope, remaining, steps};
}

export const sections = [
  group('CARD-BIND','绑卡前的卡列表',[51,52], '核对浙商银行、银行卡管理、绑定及扣款入口。','支付密码验证、导入授权、协议正文或实际绑卡。', [
    wallet,cardList,cardBack(),
  ]),
  group('CARD-DETAIL','浙商银行储蓄卡详情',[54], '打开唯一的浙商银行储蓄卡，检查协议和移除入口。','移除和重新绑定。', [
    wallet,cardList,step('核对唯一浙商银行储蓄卡的详情', [tap(card,card),wait(detail)], seen('浙商银行 储蓄卡'),
      seen('移除银行卡'),seen('浙商银行数字人民币钱包绑定银行卡服务协议'),seen('浙商银行绑定银行卡兑换数字人民币业务服务协议')),
    cardBack(tap(button('返回'),detail),wait(debit)),
  ],walletStart+'，已绑定唯一一张登记的浙商银行储蓄卡'),
  group('SMALL','小额免密设置',[15,16,17,18,19,20,70], '通过卡背检查免密开关、限额及协议入口。','支付设置路径、开关及额度变更、实际消费与验密边界。', [
    wallet,step('核对小额免密和当前限额', [tap(text('小额免密'),bank),wait(free)], has('付钱码'),has('免密限额'),seen('小额免密服务协议')),
    fromCard(back(free)),
  ]),
  group('OPEN','开通前的机构与协议确认',[12], '从无钱包首页进入全部运营机构，精确选择浙商银行，检查协议名称，取消并复查首页。','同意开通、短信校验、支付密码与开通结果。', [
    step('从无钱包首页展开全部运营机构', [requirePage(id('cl_main_no_wallet')),tap(id('nav_my_item'),id('cl_main_no_wallet')),
      tap(text('开通/添加钱包'),id('nav_my_item')),wait(text('开通钱包')),scroll(part('全部运营机构'),text('软钱包')),
      tap(part('全部运营机构'),text('软钱包')),wait(text('选择运营机构'))],seen('选择运营机构')),
    step('核对浙商银行开户确认页面', [scroll(button('浙商银行'),text('选择运营机构')),tap(button('浙商银行'),text('选择运营机构')),wait(text('同意并开通'))],
      seen('取消'),seen('浙商银行数字人民币钱包用户服务协议'),seen('浙商银行数字人民币钱包个人信息保护政策')),
    step('取消后复查无钱包首页', [tap(button('取消'),text('同意并开通')),
      {type:'wait',target:text('同意并开通'),absent:true},tap({...button('返回'),index:1},text('选择运营机构')),
      {type:'wait',target:{...button('返回'),index:1},absent:true},tap(button('返回'),text('软钱包')),
      tap(id('nav_home_item'),text('开通/添加钱包')),wait(id('cl_main_no_wallet'))],present('cl_main_no_wallet'),seen('开通或添加数字钱包')),
  ],'已登录隔离测试新号，停在无钱包首页'),
  group('AUTOFILL','随用随充的卡片及状态',[28,30,31], '从卡背进入扣款管理，查看随用随充设置和浙商银行扣款卡。','卡序、授权变更及实际扣款验证。', [
    wallet,cardList,step('核对随用随充及扣款卡', [tap(debit,cards),wait(text('随用随充设置'))],seen('随用随充设置'),has('浙商银行')),
    fromCard(back(text('随用随充设置'))),
  ],walletStart+'，已绑定浙商银行储蓄卡'),
  group('SPENDING','消费限额明细',[21,60], '卡背进入钱包限额，核对消费单笔和累计限额。','支付设置路径及额度修改、校验和恢复。', [
    wallet,step('检查消费限额页', [tap(text('钱包限额'),bank),wait(text('消费单笔限额'))],seen('消费单笔限额'),has('日'),has('年')),
    fromCard(back(text('消费单笔限额'))),
  ]),
  group('TRANSFER-LIMIT','转钱包限额明细',[22,61], '卡背进入钱包限额，切换至转钱包并检查单笔和累计限额。','支付设置路径及额度修改、校验和恢复。', [
    wallet,step('核对转钱包限额页签', [tap(text('钱包限额'),bank),tap(text('转钱包'),text('消费单笔限额')),wait(text('转钱包单笔限额'))],
      seen('转钱包单笔限额'),has('日'),has('年')),fromCard(back(text('转钱包单笔限额'))),
  ]),
  group('FEEDBACK','交易凭证和问题反馈表单',[93], '核对一笔充钱包收入的成功状态、凭证、疑问入口和问题类别。','工单提交、反馈内容及结果回查。', [
    wallet,step('从流水核对交易凭证', [tap(text('交易记录'),more),wait(text('流水打印')),
      tap({...part('充钱包-'),index:0},text('流水打印')),wait(text('当前状态'))],seen('凭证号'),seen('当前状态'),has('充钱包'),has('收入'),seen('交易成功')),
    step('核对问题反馈页面', [scroll(button('对此订单有疑问'),text('交易详情')),tap(button('对此订单有疑问'),text('交易详情')),wait(text('问题反馈'))],
      seen('问题反馈'),has('问题类别')),
    fromCard(back(text('问题反馈')),wait(text('当前状态')),back(text('当前状态')),wait(text('流水打印')),back(text('流水打印'))),
  ],walletStart+'，可见一笔成功的充钱包收入'),
  group('DEPOSIT','转银行卡的本行卡选择页',[109,111,112], '检查金额栏、添加新卡入口及列表。只展开卡列表，未选中卡。','身份核实、绑定新卡、存银行及账务结果。', [
    step('核实浙商银行与转银行卡页面', [requirePage(org),tap(id('ll_to_bank'),front),wait(id('deposit_et_amount'))],
      seen('转银行卡'),present('deposit_et_amount'),present('deposit_ll_card_name_group')),
    step('展开银行卡列表并核对新增入口', [tap(id('deposit_ll_card_name_group'),text('转银行卡')),wait(text('请选择银行卡'))],seen('请选择银行卡'),seen('添加新卡')),
    home(back(text('请选择银行卡')),tap(id('title_left_ly'),id('deposit_et_amount'))),
  ]),
  group('CHARGE','本行钱包充值页',[99,100,102], '核对浙商银行钱包、充钱包页面和金额栏。','绑卡、切换扣款卡、支付和入账。', [
    step('进入浙商银行充钱包并核对金额栏', [requirePage(org),tap(id('ll_charge'),front),wait(id('recharge_input_edit'))],
      {fact:'activity_equals',value:'RechargeWalletActivity'},seen('充钱包'),present('recharge_input_edit'),has('本次最多可充'),present('recharge_wallet_name'),{fact:'element_present',...id('recharge_footer'),desc:'浙商银行'}),
    home(tap(id('title_left_ly'),id('recharge_input_edit'))),
  ]),
  group('TRANSFER','转钱包的收款人查询页',[122,123,132,135,136], '核对手机号、钱包编号两种转钱入口和收款人栏。','收款人匹配、附言、换卡、付款及双方流水。', [
    step('从浙商银行钱包核对收款人查询方式', [requirePage(org),tap(id('ll_transfer'),front),wait(id('common_view_decp_account_et'))],
      seen('手机号转钱'),seen('钱包编号转钱'),present('common_view_decp_account_et')),
    home(back(id('common_view_decp_account_et'))),
  ]),
  group('PHONE-RECEIVE','手机号收款设置',[35,36], '检查支付设置页的手机号收款、允许收款及默认钱包选项。','转钱收款检查开关是否存在、变更及真实转入。', [
    goMy,step('检查手机号收款和默认钱包', [tap(text('支付设置'),my),tap(text('手机号收款设置'),text('支付设置')),wait(text('手机号收款设置'))],
      has('允许手机号收款'),has('默认收款钱包')),fromMy(back(text('手机号收款设置')),back(text('支付设置'))),
  ]),
  group('PROTECTION','用户保护中心挂失入口',[4,5,6], '检查用户保护中心及账号、钱包挂失入口，不选择挂失范围。','身份校验、挂失、登录拦截与恢复。', [
    goMy,step('核对用户保护中心和挂失入口', [tap(text('用户保护中心'),my),wait(text('用户保护中心'))],
      seen('用户保护中心'),has('挂失')),fromMy(back(text('用户保护中心'))),
  ]),
  group('WALLET-LIST','软钱包分组',[66,67,68,69], '查看软钱包列表、当前分组及机构。','挂失、解挂、账户身份与前后分组变化。', [
    goMy,step('核对首页展示分组与运营机构', [tap(id('cl_me_wallet_manager'),my),wait(text('软钱包'))],
      has('首页展示'),has('浙商银行')),fromMy(back(text('软钱包'))),
  ]),
  group('NAME','钱包名称管理',[63,65], '核对钱包管理页的名称、账户信息与相关设置入口。','改名、长度限制、跨页回读与恢复。', [
    wallet,settings,step('核对钱包名称入口', [wait(manage)],has('钱包名称'),has('浙商银行')),fromCard(back(manage)),
  ]),
  group('CLOSURE','钱包注销影响说明',[83,84,85,86], '核对浙商银行注销说明和继续按钮。只返回，不点击仍要注销。','账户类型、限制条件、验密、实际注销及状态核查。', [
    wallet,settings,step('查看注销影响并检查银行名称', [scroll(button('注销钱包'),manage),tap(button('注销钱包'),manage),wait(text('注销钱包'))],
      has('您正在申请注销浙商银行的钱包'),has('注销后'),has('仍要注销'),seen('返回')),
    fromCard(back(text('注销钱包')),back(manage)),
  ],walletStart+'，使用专用测试钱包'),
].map(section=>({...section,targets:section.targets.filter(id=>!disposition(id))}))
  .filter(section=>section.targets.length>0);

// 自主测试只读导航的固定入口，不计为挂起目标或支付用例的独立执行。
const account=text('账号与安全');
const readOnlyRoutes=[
  group('LOGIN-ID','登录账号安全入口',[], '核对登录账号与安全设置，不进入修改流程。','手机号变更、身份认证与钱包同步。', [
    goMy,step('打开更多设置并核对登录账号', [{type:'swipe',direction:'up',guard:my},tap(text('更多设置'),my),
      tap(account,text('退出登录')),wait(account)],seen('账号与安全'),has('登录账号')),
    fromMy(back(account),back(text('退出登录'))),
  ]),
  group('PASSWORD','钱包支付密码管理',[], '查看浙商银行钱包的支付密码管理及修改入口。','旧密码核验、找回、实名升级、修改和登录复查。', [
    wallet,step('检查支付密码管理功能', [tap(text('支付密码'),bank),wait(text('修改支付密码'))],
      seen('修改支付密码'),has('支付密码')),fromCard(back(text('修改支付密码'))),
  ]),
];

export function sectionFlow(app: string, id: string): FlowAsset | undefined {
  if (app !== sectionApp) return;
  const s = sections.find(s => s.id === id) ?? readOnlyRoutes.find(s=>s.id===id);
  if (!s) return;
  return {schemaVersion:2, id, app, title:'分段检查 · ' + s.title, stepTimeoutMs:18000,
    preconditions:{app:{state:'keep'}, requirements:[s.start,s.scope,'未覆盖：'+s.remaining]},
    intent_steps:structuredClone(s.steps), assertions:[], observations:[]};
}
