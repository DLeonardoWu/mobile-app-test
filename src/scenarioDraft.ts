import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {cardListPage,openCards,readOrder,backToCards} from './cardOrder.ts';
import {guard,check,masked,cents,SitDevice,SitStop} from './sitDevice.ts';
import {nameAccount,sitApp} from './sitPlan.ts';
import {sleep} from './executor.ts';
import {amountLayout} from './transferDraft.ts';
import {fillRecipient,verifiedCard,verifiedTail,oneCent} from './fundsRun.ts';
import {notificationOwner} from './notifications.ts';
import {amountKeysReady} from './sitKeyboard.ts';

const amount='#transfer_item_money_editable_amount_et',bank='浙商银行',field='#common_view_decp_account_et';
const digits=(s:string)=>s.replace(/\D/g,'');
const clean=(s:string)=>s.replace(/\s/g,'');
const doubleCards=new WeakMap<Session,string[]>();
const initialChargeCard=new WeakMap<Session,string>();
export function chargeCandidates(u:SitDevice,registered:string){
  const cards=u.nodes.filter(n=>/储蓄卡|借记卡|信用卡/.test(n.label));
  const tails=cards.map(n=>digits(n.label).slice(-4));
  guard(cardListPage(u)&&cards.length===2&&cards.every(n=>n.label.startsWith('浙商银行,储蓄卡,'))&&
    new Set(tails).size===2&&tails.every(t=>t.length===4)&&tails.includes(registered.slice(-4)),
    '必须先核对同一钱包的两张本行储蓄卡和指定已绑卡尾号');
  return tails;
}
export async function chargePreview(s:Session) {
  const u=s.ui;
  amountLayout(u);u.expectHome(s.target,s.targetBalance);
  await openCards(s);
  const tails=chargeCandidates(u,s.target.fields.cardNo);
  doubleCards.set(s,tails);
  await u.tap('返回','银行卡扣款管理',1350);await u.front();await u.refresh(1200);u.expectHome(s.target,s.targetBalance);
  await u.tap('#ll_charge','#ll_pay_and_collect',1800);
  await u.until(()=>u.has('充钱包','#recharge_input_edit','下一步','#recharge_btn_next_1'),'未进入本行充钱包金额页',5);
  const box=()=>u.one('#recharge_input_edit');
  guard(u.focus.endsWith('RechargeWalletActivity')&&u.one('#recharge_footer').label===bank&&
    !box().label&&box().attrs.focused==='true'&&u.one('#recharge_btn_next_1').attrs.enabled==='false',
    '充值入口、键盘焦点或初始金额异常');
  await u.keys('amount','0.01');await u.refresh(900);
  check(box().label==='0.01'&&u.one('#recharge_btn_next_1').attrs.enabled==='true','一分金额未确认，未打开预览');
}
export async function openChooser(s:Session) {
  const u=s.ui,pair=doubleCards.get(s);
  guard(pair&&u.focus.endsWith('RechargeWalletActivity')&&u.one('#recharge_input_edit').label==='0.01'&&
    u.one('#recharge_footer').label===bank,'充值草稿或已核对的双卡集合发生变化');
  await u.tap('#recharge_btn_next_1','充钱包',1450);await u.wait('#recharge_confirm_amount','#recharge_confirm_card_selector_group');
  const selected=digits(u.one('#recharge_confirm_card_num').label);
  guard(u.one('#recharge_confirm_card_name').label==='浙商银行储蓄卡'&&selected.length===4&&pair.includes(selected)&&
    digits(u.one('#recharge_confirm_card_selector_group').label)===selected&&
    oneCent(u.one('#recharge_confirm_amount').label)&&u.one('#recharge_confirm_btn_ok').label==='确定'&&
    u.one('#recharge_confirm_card_selector').attrs.clickable==='true','未确认金额与本行扣款卡');
  if(s.id==='CASE-099')initialChargeCard.set(s,selected);
  // 只点已核实的换卡列表入口。不会点击支付确认按钮。
  await u.tap('#recharge_confirm_card_selector','#recharge_confirm_amount',1400);
  return pair;
}
const recharge:Scenario={
  inspect:chargePreview,
  async exercise(s){
    const u=s.ui,pair=await openChooser(s);
    await u.wait('请选择银行卡','#common_view_picker_iv_back_arrow','#common_view_picker_item_tv_name');
    const options=u.all('#common_view_picker_item_tv_name');
    const registered=s.target.fields.cardNo.slice(-4);
    const active=u.nodes.filter(n=>n.label.includes('浙商银行储蓄卡')&&n.label.includes('已选中'));
    guard(options.length===2&&options.every(n=>/^浙商银行储蓄卡[（(]\d{4}[）)]$/.test(clean(n.label)))&&
      pair.every(t=>options.some(n=>digits(n.label)===t))&&active.length===1&&pair.includes(digits(active[0].label)),
      '本行换卡页两张卡及已选状态无法逐一确认');
    const candidate=options.find(n=>digits(n.label)===registered);
    guard(candidate,'指定已绑卡不可选');
    if(digits(active[0].label)===registered){
      await u.tap('#common_view_picker_iv_back_arrow','请选择银行卡',1200);
      s.evidence='两张本行卡都在选择器，原卡已是指定已绑卡，不改选没有登记完整卡号的卡。';
    }else{
      u.touch(candidate);await u.refresh(1400);
      s.evidence='在一分钱草稿中从原卡切换至登记的浙商银行储蓄卡。';
    }
    await u.wait('#recharge_confirm_amount','#recharge_confirm_card_num','#recharge_confirm_iv_close');
    check(u.one('#recharge_confirm_card_name').label==='浙商银行储蓄卡'&&digits(u.one('#recharge_confirm_card_num').label)===registered&&
      oneCent(u.one('#recharge_confirm_amount').label),'换卡后本行卡尾号或草稿金额不符');
    s.evidence+='已核对金额及卡尾号，未确认支付，未制造余额不足。';
  }
};
// 099 换卡后，分组的无障碍描述可能仍指向原卡。以重新打开的两卡列表及可见卡号交叉核实。
export async function confirmChargeChoice(s:Session){
  const u=s.ui,pair=doubleCards.get(s),original=initialChargeCard.get(s),tail=s.target.fields.cardNo.slice(-4);
  guard(s.id==='CASE-099'&&pair?.length===2&&original&&pair.includes(original)&&pair.includes(tail),'缺少本次双卡选择依据');
  const checkPanel=()=>{
    guard(u.focus.endsWith('RechargeWalletActivity')&&u.one('#recharge_confirm_card_selector_name').label==='银行卡'&&
      u.one('#recharge_confirm_card_name').label==='浙商银行储蓄卡'&&digits(u.one('#recharge_confirm_card_num').label)===tail&&
      oneCent(u.one('#recharge_confirm_amount').label)&&u.one('#recharge_confirm_btn_ok').label==='确定'&&
      u.one('#recharge_confirm_btn_ok').attrs.enabled==='true'&&!u.has('请选择银行卡'),'可见扣款卡、机构或金额不符');
    const group=u.one('#recharge_confirm_card_selector_group').label;
    const stale=!verifiedCard(group,s.target.fields.cardNo);
    guard(!stale||original!==tail&&verifiedTail(group,original)&&
      clean(u.one('#recharge_confirm_card_selector').label)==='银行卡浙商银行储蓄卡('+original+')','分组描述不符，禁止提交');
    return stale;
  };
  const stale=checkPanel();
  await u.tap('#recharge_confirm_card_selector_name','#recharge_confirm_amount',1400);
  await u.wait('请选择银行卡','#common_view_picker_iv_back_arrow','#common_view_picker_item_tv_name');
  const options=u.all('#common_view_picker_item_tv_name'),selected=u.all('~已选中');
  guard(options.length===2&&pair.every(t=>options.some(n=>clean(n.label)==='浙商银行储蓄卡（'+t+'）'||
    clean(n.label)==='浙商银行储蓄卡('+t+')'))&&selected.length===1&&
    /^(?:null)?浙商银行储蓄卡[（(]\d{4}[）)]已选中$/.test(clean(selected[0].label))&&digits(selected[0].label)===tail,
    '复查选卡器未确认唯一勾选的是本人登记卡，停止付款');
  s.captureCheckpoint('重新打开选卡器，核对勾选的本人登记卡和另一张本行卡');
  await u.tap('#common_view_picker_iv_back_arrow','请选择银行卡',1200);
  await u.wait('#recharge_confirm_amount','#recharge_confirm_card_num');
  checkPanel();
  s.evidence+='重开选卡器核实唯一勾选项，返回后可见卡号、金额无变化。'+(stale?'无障碍分组仍读原卡，已记录差异。':'');
  return checkPanel;
}
export function addCardPreview(u:SitDevice,tails:string[]){
  guard(u.focus.endsWith('RechargeWalletActivity')&&u.has('请选择银行卡','添加新卡充钱')&&
    u.one('#common_view_picker_tail_tv_hint').label==='添加新卡充钱'&&u.one('#common_view_picker_cl_tail').attrs.clickable==='true',
    '未核实添加新卡入口');
  const items=u.all('#common_view_picker_item_tv_name');
  const active=u.nodes.filter(n=>n.label.includes('浙商银行储蓄卡')&&n.label.includes('已选中'));
  guard(items.length===2&&items.every(n=>/^浙商银行储蓄卡[（(]\d{4}[）)]$/.test(clean(n.label)))&&
    new Set(tails).size===2&&tails.every(t=>items.some(n=>digits(n.label)===t))&&active.length===1&&tails.includes(digits(active[0].label)),
    '添加前银行卡列表或选中卡与原卡不符');
  return digits(active[0].label);
}
const addCard:Scenario={
  sensitive:['exercise'],
  inspect:chargePreview,
  async exercise(s){
    const u=s.ui,pair=await openChooser(s);
    await u.wait('请选择银行卡','添加新卡充钱');
    const before=addCardPreview(u,pair);
    await u.tap('#common_view_picker_cl_tail','添加新卡充钱',1600);
    await u.wait('绑定银行卡','请输入钱包支付密码','~当前输入0位','返回');
    guard(u.focus.endsWith('H5Activity')&&digits(u.one('~浙商银行钱包(').label)===s.target.fields.phone.slice(-4)&&
      !u.has('~确认付款')&&!u.has('~确认充值'),'不是当前本行钱包的空白绑卡验证页');
    await u.tap('返回','绑定银行卡',1550);
    await u.wait('#recharge_confirm_iv_close','#recharge_confirm_card_num','#recharge_confirm_amount');
    check(u.one('#recharge_confirm_card_name').label==='浙商银行储蓄卡'&&
      digits(u.one('#recharge_confirm_card_num').label)===before&&oneCent(u.one('#recharge_confirm_amount').label),
      '退出添加银行卡后，原选卡或金额不一致');
    await u.tap('#recharge_confirm_iv_close','#recharge_confirm_amount',1250);
    await u.wait('充钱包','#recharge_input_edit');
    s.evidence='添加新卡充钱已进入本行绑卡空密码框，返回后草稿金额与选中卡尾号未变。未验密、未绑卡或扣款。';
  }
};
export function transferEntry(s:Session) {
  const u=s.ui;
  const amount=u.one('#recharge_input_edit');
  guard(u.focus.endsWith('RechargeWalletActivity')&&u.one('#recharge_footer').label===bank&&
    amount.label===''&&u.has('充钱包','从手机银行转入','~本次最多可充'),'未确认本行充值空金额与转入入口');
  const balance=clean(u.one('#recharge_wallet_balance').label).match(/^当前余额([\d,.]+)元$/);
  const cap=clean(u.one('#recharge_wallet_limit_tip').label).match(/^本次最多可充([\d,.]+)元$/);
  check(balance&&cents(balance[1])===s.targetBalance&&cap&&cents(cap[1])>0,'当前余额不符或充值额度不可用');
  const link=u.one('从手机银行转入');
  const controls=u.nodes.filter(n=>/^recharge_(?:btn|tv)_from_mobile_in_[123]$/.test(n.id)&&
    n.attrs.enabled==='true'&&n.attrs.clickable==='true'&&
    n.bounds.every((v,i)=>i<2?v<=link.bounds[i]:v>=link.bounds[i]));
  const next=u.one('#recharge_btn_next_1');
  check(controls.length===1&&u.has('下一步')&&next.attrs.enabled==='false'&&next.bounds[3]<=link.bounds[1],'手机银行转入控件无法与银行卡充值入口区分');
}
const bankTransfer:Scenario={
  async inspect(s){
    const u=s.ui;
    await u.tap('#ll_charge','#ll_pay_and_collect',1600);
    await u.until(()=>u.has('充钱包','#recharge_input_edit','从手机银行转入','#recharge_footer'),'没有显示从手机银行转入入口',5);
    transferEntry(s);
  },
  async exercise(s){
    const u=s.ui;
    const apps=u.shell('pm','list','packages','com.czbank.mbank').trim().split(/\r?\n/);
    guard(apps.includes('package:com.czbank.mbank'),'未检测到登记包名的本行手机银行应用');
    await u.refresh(1000);transferEntry(s);
    await u.tap('#title_left_ly','充钱包',1400);
    await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
    s.evidence='本行钱包金额为空、可充额度为正，手机银行转入入口可用。已安装本行客户端，未验证客户端环境、登录或实际转入。';
  }
};
const deposit:Scenario={
  async inspect(s){
    const u=s.ui;
    await u.tap('#ll_to_bank','#ll_pay_and_collect',1500);await u.wait('转银行卡','#deposit_et_amount','#deposit_ll_card_name_group');
    guard(u.focus.endsWith('DepositActivity')&&verifiedCard(u.one('#deposit_ll_card_name_group').label,s.target.fields.cardNo)
      &&!u.one('#deposit_et_amount').label,'未确认存银行入口本行指定已绑卡和空金额');
    await u.tap('#deposit_ll_card_name_group','转银行卡',1250);await u.wait('请选择银行卡','添加新卡');
  },
  async exercise(s){
    const u=s.ui;
    await u.tap('添加新卡','请选择银行卡',1400);
    await u.until(()=>u.has('~支付密码')||u.has('~绑定银行卡')||u.has('~输入银行卡号'),'没有读到添加新卡要求，未提交');
    guard(!u.has('~转银行卡成功')&&!u.has('~扣款成功')&&!u.has('~确认付款'),'页面已进入支付状态，未输入任何内容');
    await u.back(u.has('~支付密码')?'~支付密码':u.has('~绑定银行卡')?'~绑定银行卡':'~输入银行卡号');
    if(u.has('请选择银行卡'))await u.back('请选择银行卡');
    await u.wait('转银行卡','#deposit_ll_card_name_group');
    check(verifiedCard(u.one('#deposit_ll_card_name_group').label,s.target.fields.cardNo)&&!u.one('#deposit_et_amount').label,'取消后原卡或金额发生变化');
  }
};
const upgrade:Scenario={
  async inspect(s){
    const u=s.ui,charge=s.id==='CASE-102';
    guard(s.target.id===nameAccount&&s.target.fields.walletLevel==='四类'&&u.has('匿名钱包'),'仅限专用匿名四类钱包');
    await u.tap(charge?'#ll_charge':'#ll_to_bank','#ll_pay_and_collect',1750);
    await u.until(()=>u.has(charge?'充钱包':'转银行卡')||u.has('~绑卡')||u.has('~升级')||u.has('~实名'),'未核实四类钱包的业务入口');
  },
  async exercise(s){
    const u=s.ui;
    if(s.id==='CASE-102'&&u.has('充钱包')&&!u.has('~绑卡升级')){
      await u.wait('银行卡充钱','#recharge_footer','#recharge_input_edit');
      const button=u.one('银行卡充钱');
      guard(u.focus.endsWith('RechargeWalletActivity')&&u.one('#recharge_footer').label===bank&&
        !u.one('#recharge_input_edit').label&&/^recharge_btn_bankcard_[23]$/.test(button.id)&&
        button.attrs.enabled==='true'&&button.attrs.clickable==='true',
        '匿名钱包的机构或空金额入口不符');
      await u.tap('#'+button.id,'银行卡充钱',1550);
      await u.wait('绑卡升级为二类钱包','取消');
      s.evidence='空金额点击银行卡充钱后出现绑卡升级为二类钱包，未选择升级。';
      return;
    }
    if(s.id==='CASE-112'&&u.has('转银行卡','#deposit_ll_card_name_group')&&!u.has('~升级')&&!u.has('~实名')){
      await u.tap('#deposit_ll_card_name_group','转银行卡',1200);
    }
    const options=['~升级钱包','~实名认证','~实名信息','~绑定银行卡','~添加银行卡','~绑卡','~添加新卡','~升级为','~本人银行卡'];
    await u.until(()=>options.some(q=>u.has(q)),'没有读到四类钱包对应的绑卡或核身提示');
    s.evidence='四类钱包'+(s.id==='CASE-102'?'充钱包':'转银行卡')+'触发“'+options.find(q=>u.has(q))!.slice(1)+'”要求，未升级、未绑卡。';
  }
};
function counterparty(s:Session){
  const u=s.ui;
  const list=s.id==='CASE-123'?[notificationOwner(u)]:u.accounts.filter(a=>a.id===nameAccount&&a.fields.walletLevel==='四类'&&a.fields.walletState==='正常');
  guard(list.length===1&&s.target!==list[0]&&list[0].fields.bank===bank&&
    u.accounts.filter(a=>a.fields.phone===list[0].fields.phone).length===1,'无法唯一确认浙商银行专用测试对端');
  return list[0];
}
// 预处理页可能在首次读取 UI 树前就返回。只在测试应用前台采样页面类型，不记录查询内容。
export async function queryRecipient(u:SitDevice,phone:string) {
  const key='#transfer_phone_next_btn';
  const bankMarker='浙商银行,浙商银行已选中';
  const unchanged=()=>u.focus.endsWith('TransferMoneyActivity')&&u.has(key,field,bankMarker)&&
    u.one(key).label==='确定'&&digits(u.one(field).label)===phone;
  guard(unchanged(),'未确认本行手机号查询按钮');
  u.touch(u.one(key));
  let pre=false;
  const deadline=Date.now()+1800;
  do {
    const page=u.ctx.activity(true);
    guard(!page||page.startsWith(sitApp+'/'),'查询过程中离开目标应用，停止操作');
    if(page.endsWith('TransferPreEnterAmountActivity'))pre=true;
    if(page.endsWith('TransferEnterAmountActivity')||pre&&page.endsWith('TransferMoneyActivity'))break;
    await sleep(90);
  }while(Date.now()<deadline);
  await u.refresh(450);
  const ready=()=>u.has('收款钱包','立即转钱',amount);
  for(let i=0;i<3&&!ready()&&!u.has('~没有查询到钱包信息');i++)await u.refresh(750);
  check(!u.has('~没有查询到钱包信息'),'已核实的本行收款人提示没有查询到钱包信息');
  check(!pre||!unchanged()||u.has('~身份确认')||u.has('~姓名')||u.has('~网络'),
    '已进入收款预处理页，随后退回原手机号查询页，本行和收款号未变，未到金额页');
  guard(ready(),'本行手机号查询未到转账金额页，不重试、不提交');
}
const transfer:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    const b=counterparty(s);
    if(s.id==='CASE-121-C2C'){
      const u=s.ui;
      await openCards(s);
      const {pair,order}=await readOrder(s);
      s.captureCheckpoint('两张浙商银行储蓄卡的授权与随用随充顺序');
      await backToCards(u);
      check(chargeCandidates(u,s.target.fields.cardNo).sort().join()===pair,'退出扣款管理后两张本行卡不一致');
      await u.tap('返回','银行卡扣款管理',1350);await u.front();
      await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
      s.evidence='两卡均开通随用随充，卡尾号顺序为 '+order.replace(',',' → ')+'。此顺序只供备数，实际选卡及卡内余额需另核。';
    }
    await fillRecipient(s.ui,b,false,s.id==='CASE-123',s.id==='CASE-117'||s.id==='CASE-118');
    check(s.ui.has('浙商银行,浙商银行已选中')&&digits(s.ui.one(field).label)===b.fields.phone,'本行手机号查找对象不匹配');
    if(s.id==='CASE-121-C2C')s.captureExitIfMissing('已核对收款方的手机号转钱页');
  },
  async exercise(s){
    const u=s.ui,b=counterparty(s);
    const anonymous=s.id==='CASE-123';
    if(anonymous)await queryRecipient(u,b.fields.phone);
    else {
      guard(u.focus.endsWith('TransferMoneyActivity')&&u.one('#transfer_phone_next_btn').label==='确定'&&
        digits(u.one(field).label)===b.fields.phone&&u.has('浙商银行,浙商银行已选中'),'未确认本行手机号查询按钮');
      await u.tap('#transfer_phone_next_btn','浙商银行,浙商银行已选中',1700);
      await u.until(()=>u.has('收款钱包','立即转钱',amount)||u.has('~没有查询到钱包信息'),'本行手机号查询未到转账金额页，不重试、不提交');
      check(!u.has('~没有查询到钱包信息'),'已核实的本行收款人提示没有查询到钱包信息');
    }
    guard(u.focus.endsWith('TransferEnterAmountActivity')&&u.has(anonymous?'已实名':'未实名')&&
      u.one('#transfer_item_payee_wallet_cl').label.startsWith(bank)&&
      clean(u.one('#transfer_item_payee_wallet_id_tv').label)===masked(b.fields.phone)&&
      digits(u.one('#transfer_item_phone_recommend_tv').label)===b.fields.phone&&
      u.one('#transfer_item_payer_wallet_cl').label.startsWith(bank)&&
      (anonymous?clean(u.one('#transfer_item_payer_wallet_name_tv').label).endsWith('('+s.target.fields.phone.slice(-4)+')'):
        digits(u.one('#transfer_item_payer_wallet_name_tv').label)===s.target.fields.phone.slice(-4))&&!u.one(amount).label,
      '转钱草稿收款对象、机构、实名状态或初始金额不符');
    if(anonymous){
      s.evidence='匿名钱包已到本行实名收款方金额页，手机号匹配，未提交转账。';return;
    }
    const visible=clean(u.one('#transfer_item_payer_wallet_extra_info_tv').label).match(/^余额([\d.,]+)元$/);
    guard(visible&&cents(visible[1])===s.targetBalance&&s.targetBalance>=0&&s.targetBalance<10000000,'无法确认草稿钱包余额');
    const value=((s.targetBalance+1)/100).toFixed(2);
    guard(u.one(amount).attrs.focused==='true'&&amountKeysReady(u.calibration,value,true),'自定义金额键盘布局不匹配');
    await u.keys('amount',value);await u.refresh(1350);
    check(cents(u.one(amount).label)===s.targetBalance+1,'余额临界金额未正确回显');
    if(s.id==='CASE-121-C2C'){
      // 此处的余额属于付款钱包。付款前的补足文案不能证明首张卡已被拒付。
      const info=clean(u.one('#transfer_item_payer_wallet_extra_info_tv').label);
      const prompt=info.match(/^余额([\d.,]+)元[，,]?可从银行卡补足/);
      const hint=prompt&&cents(prompt[1])===s.targetBalance?'仅确认钱包余额不足，页面提示可从银行卡补足。':'仅填写超钱包余额的草稿，未确认银行卡补足提示。';
      throw new SitStop(hint+'尚未验证首卡余额不足、换卡支付及到账。未提交交易。请先查两卡可用余额，勿直接给付款钱包充值。');
    }
    guard(['~余额不足','~银行卡','~随用随充','~更换付款方式'].some(key=>u.has(key)),'超余额一分草稿已回读，付款渠道需到支付阶段才能确认，未提交交易');
    s.evidence='按实测余额加一分填写草稿并读到银行卡或不足提示，未出资、未确认。';
  }
};
export const fundScenarios:Record<string,Scenario>={
  'CASE-098':addCard,'CASE-103':bankTransfer,
  'CASE-099':recharge,'CASE-102':upgrade,'CASE-111':deposit,'CASE-112':upgrade,
  'CASE-121-C2C':transfer,'CASE-123':transfer
};
