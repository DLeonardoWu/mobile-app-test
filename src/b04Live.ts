import {identityForm} from './sitIdentityInput.ts';
import {createHash} from 'node:crypto';
import {getData,loadConventions,type DataItem} from './data.ts';
import type {Session} from './sitRun.ts';
import {sitApp} from './sitPlan.ts';
import {check,guard,cents,SitDevice,masked,SitStop} from './sitDevice.ts';
import {openCards} from './cardOrder.ts';
import {openPassword,originalPinScreen,newPaymentPinPage} from './scenarioPassword.ts';
import {returnFromScenario} from './independentRun.ts';
import {livePlan} from './b04Plan.ts';
import {LiveBook,pinForTest} from './b04Book.ts';
import {enterMoney,cardAuth,moneyPanel,verifiedTail,verifyLayouts,fillRecipient,amountOne,oneCent,finishPayment,
  openRecords,exitReceipt,receipt} from './fundsRun.ts';
import {pinChangedSignal,pinEventSignal,pinRejection} from './openingEvent.ts';
import {sleep} from './executor.ts';

const bank='浙商银行', amount='#transfer_item_money_editable_amount_et';
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const compact=(v:string)=>v.replace(/\s/g,'');
const cross='CASE-124-CROSS',change='CASE-072-PAY';
function isCard(id:string){return id==='CASE-390-CHARGE'||id==='CASE-391-DEPOSIT';}
function current(a:DataItem){
  return a?.verified===true&&!a.skip&&a.app===sitApp&&a.env==='sit'&&/^\d{16}$/.test(a.fields.walletId);
}
// 只允许本机单次批次明确指定的收款用途。该样本仍禁止登录和其他业务复用。
export function dedicatedReceiver(id:string,a:DataItem,b:DataItem,batchId?:string){
  return id==='CASE-073'&&!!batchId&&/^batch-\d+-[a-f0-9]{8}$/.test(batchId)&&
    process.env.MTEST_073_RECEIVER===batchId+':5486:8403:1'&&current(a)&&a.id==='sit-round8-01'&&
    a.fields.walletId.endsWith('5486')&&a.fields.bank===bank&&a.fields.walletLevel==='四类'&&
    b.id==='sit-fresh-01f469ca-c46'&&b.skip===true&&b.verified===true&&b.app===sitApp&&b.env==='sit'&&
    b.kind==='account'&&b.fields.bank===bank&&b.fields.walletLevel==='四类'&&b.fields.walletState==='正常'&&
    b.fields.freshRun==='run-1798160393255-13724-1'&&/^0201\d{8}8403$/.test(b.fields.walletId);
}
export function liveRecipient(id:string,a:DataItem,batchId?:string){
  const key=id===cross?'sit-b04-xingye-0825':id==='CASE-073'?'sit-fresh-01f469ca-c46':a.id==='sit-round8-01'?'sit-round6-01':'sit-round8-01';
  const b=getData(key);
  guard(b&&(current(b)||dedicatedReceiver(id,a,b,batchId))&&b.fields.walletId!==a.fields.walletId,
    id==='CASE-073'?'本次执行未指定可用的专用收款钱包，未改密或付款':'缺少不同于付款方的已核实 SIT 收款钱包');
  if(id===cross){
    const origin=getData('sit-zhengkun');
    guard(b.kind==='receiver'&&b.fields.bank==='兴业银行'&&/^0111\d{8}0825$/.test(b.fields.walletId)&&
      origin&&current(origin)&&origin.fields.walletId===b.fields.walletId&&origin.id===b.fields.ownerRef,
      '项目兴业收款钱包与已核对的完整编号不一致');
  }else guard(b.kind==='account'&&b.fields.bank===bank&&b.fields.walletLevel==='四类'&&b.fields.walletState==='正常'&&
    b.fields.phone!==a.fields.phone,'本行专用收款方状态异常');
  if(id==='CASE-073')guard(b.fields.walletId.endsWith('8403')&&b.fields.freshRun,'缺少专用新号收款钱包');
  return b;
}
export function assertDraft(u:SitDevice,a:DataItem,b:DataItem,before:number){
  const f=b.fields,mask=f.walletId.slice(0,4)+'********'+f.walletId.slice(-4);
  const extra=compact(u.one('#transfer_item_payer_wallet_extra_info_tv').label).match(/^余额([\d.,]+)元$/);
  guard(u.focus.endsWith('TransferEnterAmountActivity')&&u.one('#transfer_item_payee_wallet_cl').label.startsWith(f.bank)&&
    compact(u.one('#transfer_item_payee_wallet_id_tv').label)===mask&&u.has('未实名','立即转钱')&&
    u.one('#transfer_item_payer_wallet_cl').label.startsWith(bank)&&
    compact(u.one('#transfer_item_payer_wallet_name_tv').label).endsWith('('+a.fields.phone.slice(-4)+')')&&
    extra&&cents(extra[1])===before,'收款机构、钱包编号、付款钱包或本次实际余额不匹配，未支付');
}
async function transferDraft(s:Session,b:DataItem){
  const u=s.ui;
  await fillRecipient(u,b,true);
  guard(u.one('#common_view_decp_account_et').attrs.focused==='true'&&u.one('钱包编号转钱').attrs.selected==='true'&&
    u.one('#common_view_decp_account_et').label.replace(/\D/g,'')===b.fields.walletId,'钱包编号或入口变化');
  u.tapPoint(u.calibration.funds!.confirm);await u.refresh(1800);await u.wait('收款钱包','立即转钱',amount);
  assertDraft(u,s.target,b,s.targetBalance);
  await amountOne(u);assertDraft(u,s.target,b,s.targetBalance);
  s.evidence='收款机构为'+b.fields.bank+'，完整编号录入回读与页面掩码一致，转账金额 0.01 元。';
}
type CardSession=Session & {depositTail?:string;boundTails?:string[]};
export function confirmedDepositCard(u:SitDevice,tails:string[]){
  const tail=u.one('#deposit_tv_card_number').label.replace(/\D/g,'').slice(-4);
  guard(u.focus.endsWith('DepositActivity')&&u.has('转银行卡')&&tails.length===2&&
    new Set(tails).size===2&&tails.includes('6400')&&tails.includes('5918')&&tails.includes(tail)&&
    verifiedTail(u.one('#deposit_ll_card_name_group').label,tail),'本次转银行卡的默认卡与刚核对的两张浙商储蓄卡不匹配');
  return tail;
}
async function depositDraft(s:CardSession){
  const u=s.ui,field='#deposit_et_amount';
  await u.tap('#ll_to_bank','#ll_pay_and_collect',1500);await u.wait(field);
  s.depositTail=confirmedDepositCard(u,s.boundTails??[]);
  guard(!u.one(field).label&&u.one(field).attrs.focused==='true','转出金额须为空且已聚焦');
  await u.keys('amount','0.01');await u.refresh();
  moneyPanel(u,false,s.target.fields.cardNo,s.depositTail);
  s.evidence='本次已核实两张本人浙商储蓄卡。默认卡尾号 '+s.depositTail+'，转出金额 0.01 元，未更改卡序。';
}
async function findCard(s:CardSession){
  const u=s.ui,card=s.target.fields.cardNo;
  guard(/^\d{16,19}$/.test(card),'未登记本人浙商银行储蓄卡');
  await openCards(s);
  const matches=u.nodes.filter(n=>n.label.startsWith('浙商银行,储蓄卡,')&&n.label.replace(/\D/g,'').endsWith(card.slice(-4)));
  guard(matches.length===1&&!u.has('~登记卡'),'未核对到登记尾号的本人浙商储蓄卡');
  if(s.id==='CASE-391-DEPOSIT')s.boundTails=u.nodes.filter(n=>n.label.startsWith('浙商银行,储蓄卡,')).map(n=>n.label.replace(/\D/g,'').slice(-4));
  s.captureCheckpoint('本行本人已绑储蓄卡');
  await u.tap('返回','银行卡扣款管理',1300);await u.front();await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
}
function authPanel(s:CardSession,b?:DataItem){
  const u=s.ui;
  if(!b){cardAuth(u,s.id==='CASE-390-CHARGE',s.target,s.depositTail);return;}
  const wallet=b.fields.walletId;
  guard(/Transfer\w*Activity$/.test(u.focus)&&u.has('请输入钱包支付密码','密码输入栏')&&
    oneCent(u.one('#common_pwd_tv_pwd_amount').label)&&u.one('#common_pwd_password_input').label==='密码输入栏'&&
    u.one('#transfer_item_payee_wallet_cl').label.startsWith(b.fields.bank)&&
    compact(u.one('#transfer_item_payee_wallet_id_tv').label)===wallet.slice(0,4)+'********'+wallet.slice(-4)&&
    u.one('#transfer_item_payer_wallet_cl').label.startsWith(bank)&&u.one(amount).label==='0.01'&&!u.has('继续转钱'),
    '验密对象、金额或输入栏状态不符，停止后续操作');
}
async function enterAuth(s:CardSession,b?:DataItem){
  const u=s.ui;
  u.read();
  if(b){
    assertDraft(u,s.target,b,s.targetBalance);
    guard(u.one(amount).label==='0.01'&&u.one('#transfer_next_bt').label==='立即转钱','转账金额或按钮不符');
    if(u.one(amount).attrs.focused==='true'){
      guard(u.one('#transfer_next_bt').bounds[1]>u.calibration.funds!.buttonTop,'金额键盘位置异常');
      u.tapPoint(u.calibration.funds!.dismiss);await u.refresh(1100);
      assertDraft(u,s.target,b,s.targetBalance);
      guard(u.one(amount).attrs.focused==='false'&&u.one(amount).label==='0.01','未收起金额键盘');
    }
    s.captureCheckpoint('转账金额与收款钱包');
    await u.tap('#transfer_next_bt','立即转钱',1450);
    await u.until(()=>u.has('继续转钱')||u.has('请输入钱包支付密码'),'未看到转账确认或验密页，不重复提交');
    if(u.has('继续转钱')){
      const hint=u.has('对方未实名')?'对方未实名':'请再次核对转钱信息';
      guard(u.has(hint)&&!u.has('收款人身份确认'),'转钱确认内容不符');
      await u.tap('继续转钱',hint,1400);
    }
  }else{
    const charge=s.id==='CASE-390-CHARGE';
    moneyPanel(u,charge,s.target.fields.cardNo,s.depositTail);
    s.captureCheckpoint('已核实的本人卡尾号和一分金额');
    if(charge)await u.tap('#recharge_confirm_btn_ok','#recharge_confirm_card_name',1300);
    else{
      guard(u.one('#deposit_et_amount').attrs.focused==='true'&&!u.has('#deposit_pwd_view_input'),'转出金额键盘异常');
      u.tapPoint(u.calibration.funds!.confirm);await u.refresh(1300);
    }
  }
  await u.wait('请输入钱包支付密码');authPanel(s,b);
  s.captureCheckpoint('本单支付密码验证页');
}
export function liveDelta(before:number,after:number,negative:boolean){
  check(Number.isSafeInteger(before)&&Number.isSafeInteger(after)&&before>=0&&after>=0&&after-before===(negative?0:-1),
    '余额差与预期不符，须查账，禁止补付或重试');
  return '操作前 '+(before/100).toFixed(2)+' 元，操作后 '+(after/100).toFixed(2)+' 元，差额 '+((after-before)/100).toFixed(2)+' 元。';
}
export async function activityBaseline(s:Session,capture:boolean|string=false){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);await openRecords(u,s.target);
  const rows=()=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&/收入|支出/.test(n.label)).map(n=>compact(n.label));
  await u.until(()=>rows().length>0||u.has('暂无交易记录')||u.has('暂无记录'),'无法读取交易列表，未以空白页认定未成交');
  const digest=hash(JSON.stringify(rows()));
  if(capture)s.captureCheckpoint(typeof capture==='string'?capture:'取消后的交易记录');
  await u.back('流水打印');await u.front();await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
  return digest;
}
async function cancel(s:Session){
  const u=s.ui;
  if(u.has('请输入钱包支付密码'))await u.back('请输入钱包支付密码');
  if(u.has('放弃支付','继续支付'))await u.tap('放弃支付','继续支付');
  if(u.has('确认放弃','继续支付'))await u.tap('确认放弃','继续支付');
  if(u.has('#recharge_confirm_iv_close','#recharge_confirm_amount'))await u.tap('#recharge_confirm_iv_close','#recharge_confirm_amount');
  await returnFromScenario(s);
}
export function rejectionPage(u:SitDevice,screen:string){
  const recharge=screen.endsWith('.recharge.activity.RechargePwdActivity')&&
    u.focus===screen.replace(/RechargePwdActivity$/,'RechargeWalletActivity')&&
    u.has('#common_view_layout_dialog_default_dialog_title','支付密码输入有误，请重试','忘记密码','重新输入');
  return u.focus===screen||recharge;
}
export async function dismissRejection(u:SitDevice,screen:string){
  const title='#common_view_layout_dialog_default_dialog_title';
  if(!u.has(title))return;
  const message=u.one(title).label;
  guard(rejectionPage(u,screen)&&pinRejection.test(compact(message))&&
    u.one('#common_view_layout_dialog_default_tv_cancel').label==='忘记密码'&&
    u.one('#common_view_layout_dialog_default_tv_ok').label==='重新输入',
    '错密弹窗内容或按钮与预期不一致，不再操作');
  // “重新输入”仅关闭这层提示，之后只检查空框并退出，绝不重输。
  await u.tap('#common_view_layout_dialog_default_tv_ok',message,1250);
  await u.wait('请输入钱包支付密码');
  guard(u.focus===screen&&!u.has(title),'未回到原验密页，禁止再次输入');
}
async function rejection(s:Session,b:DataItem|undefined,book:LiveBook,prior:string){
  const u=s.ui;
  let denied=false,attempt=false;
  try{
    await s.stage('exercise',async()=>{
      u.read();authPanel(s,b);
      const screen=u.focus,wrong=pinForTest(s.target.fields.payPwd);
      book.reserve(s.targetBalance);attempt=true;
      await u.keys('pwd',wrong.slice(0,5));
      guard(u.ctx.activity(true)===screen,'验密页已切换，未提交末位');
      const signal=pinEventSignal(u.serial);
      await sleep(550);await u.keys('pwd',wrong.slice(5));
      const event=await signal;
      await u.refresh(250);
      const onPage=u.nodes.some(n=>pinRejection.test(compact(n.label)));
      guard(event||onPage,'未捕捉到本应用支付密码错误提示，禁止再次输入');
      check(rejectionPage(u,screen)&&!u.has('转钱包成功')&&!u.has('充钱包成功')&&!u.has('转银行卡成功'),
        '出现非本次业务的错误页面或成功提示');
      const dialog=u.has('#common_view_layout_dialog_default_dialog_title');
      s.captureCheckpoint('错误支付密码被拒后的提示');
      await dismissRejection(u,screen);
      authPanel(s,b);
      denied=true;
      s.evidence='本次只输入一次错误支付密码。'+(onPage?'页面明确提示支付密码错误。':'捕获本应用的支付密码错误提示事件。')+
        (dialog?'关闭提示后已核实同一笔交易和空密码框。':'同单仍停在原验证页。');
      if(b&&u.has('#common_pwd_iv_close')&&u.one('#common_pwd_iv_close').label==='关闭')
        await u.tap('#common_pwd_iv_close','请输入钱包支付密码',1200);
      else if(s.id==='CASE-390-CHARGE'&&u.one('#recharge_iv_pwd_close').label==='关闭')
        await u.tap('#recharge_iv_pwd_close','请输入钱包支付密码',1300);
      else await u.back('请输入钱包支付密码');
      s.captureExitIfMissing('本步退出验密后的画面，非错误提示原图');
    },true);
  }finally{
    await s.stage('cancel',async()=>{
      await cancel(s);
      s.evidence='已退出支付。'+liveDelta(s.targetBalance,u.balance(),true);
    });
    if(attempt)await s.stage('leave',async()=>{
      const after=await activityBaseline(s,true);
      check(after===prior,'前后交易列表发生变化，需核查有无成交');
      s.evidence=liveDelta(s.targetBalance,u.balance(),true)+'本次前后交易列表首屏一致。';
      book.settle(u.balance(),after);
    });
  }
  guard(denied,'没有明确的支付密码错误证据');
}
async function unlockChange(s:Session,pin:string){
  await openPassword(s);
  await validateOriginal(s,pin);
}
export async function validateOriginal(s:Session,pin:string){
  const u=s.ui;
  for(let i=0;i<6;i++){
    const box=u.one('#payPwdView');
    originalPinScreen(s);
    guard(u.focus.endsWith('VerifyPwdActivity')&&box.attrs.text===''&&
      box.attrs.enabled==='true'&&(i===0?box.label==='密码输入栏'||box.label.endsWith('当前输入0位'):box.label.endsWith('当前输入'+i+'位')),
      '原支付密码框状态、对象或位数不一致，未继续');
    await u.keys('pwd',pin[i]);await u.refresh(i===5?1800:350);
  }
  await u.until(()=>newPaymentPinPage(u.nodes.map(n=>n.label),u.focus),'未确认首次设置支付密码页，未写入新密码');
  s.captureCheckpoint('设置新支付密码页');
}
async function writePin(s:Session,pin:string){
  const u=s.ui;
  guard(newPaymentPinPage(u.nodes.map(n=>n.label),u.focus),'首次设置提示已变化，未继续');
  await u.keys('pwd',pin);await u.refresh(950);
  await confirmPin(s,pin);
}
export function confirmPinPage(u:SitDevice){
  return u.focus.endsWith('.setting.activity.SetPwdConfirmActivity')&&
    u.has('修改支付密码','确认6位支付密码','请再次输入支付密码','#payPwdView')&&
    u.one('#payPwdView').label==='密码输入栏'&&!u.has('~错误')&&!u.has('~不一致');
}
async function confirmPin(s:Session,pin:string){
  const u=s.ui;
  guard(confirmPinPage(u),'未确认第二次设置密码的提示，未继续');
  const screen=u.focus;
  await u.keys('pwd',pin.slice(0,5));
  guard(u.ctx.activity(true)===screen,'改密确认窗口变化，停止输入');
  const signal=pinChangedSignal(u.serial);
  await sleep(550);await u.keys('pwd',pin.slice(5));
  const event=await signal;
  await u.refresh(200);
  const success=()=>u.has('钱包支付密码修改成功')||u.has('支付密码修改成功');
  await u.until(()=>success()||event&&(u.has('钱包管理','钱包名称','关闭')||u.has('软钱包','#tv_overall_content'))||event&&u.focus.endsWith('MainActivity')&&
    (u.has('更多功能','#main_back_bottom_tv_return_front')||u.has('#ll_pay_and_collect')),
    '未确认改密结果，保留本地恢复记录，不重复提交');
  s.captureCheckpoint(success()?'支付密码修改成功':'本应用提示改密成功后返回的钱包页面');
  if(!success())s.evidence='已捕获本应用支付密码修改成功的提示，已退回钱包页。';
}
async function leavePinResult(u:SitDevice){
  const title=['钱包支付密码修改成功','支付密码修改成功'].find(k=>u.has(k));
  if(title&&u.has('完成'))await u.tap('完成',title,1300);
}
export function paymentAmount(value:string,amount:number){
  const text=compact(value).replace('点','.').replace(/^[¥￥]/,'').replace(/元$/,'');
  return /^\d+(?:\.\d{1,2})?$/.test(text)&&cents(text)===amount;
}
export async function transferResult(u:SitDevice,amount=1){
  await u.until(()=>u.has('转钱包成功')||u.has('#verification_intro_finish','指纹支付','开启'),'未明确看到成功结果，须核账，不补发');
  if(u.has('#verification_intro_finish','指纹支付','开启')){
    guard(u.focus.endsWith('.cashier.activity.CashierResultActivity')&&
      u.one('#verification_intro_finish').label==='关闭'&&u.one('#verification_intro_start_btn').label==='开启',
      '未确认结果页的指纹开通引导，不进行其他操作');
    await u.tap('#verification_intro_finish','指纹支付',1400);
  }
  await u.wait('转钱包成功','完成');
  check(u.focus.endsWith('CashierResultActivity')&&u.nodes.some(n=>amount===1?oneCent(compact(n.label)):paymentAmount(n.label,amount)),'未核对到指定金额转钱包成功页，不重试');
}
async function send(s:Session,b:DataItem,book:LiveBook,pin:string){
  const u=s.ui,before=s.targetBalance;
  let since=0,proof='';
  await s.stage('exercise',async()=>{
    u.read();authPanel(s,b);
    if(s.id===cross)book.reserve(before);
    else book.claimTransfer(before);
    since=Date.now();
    await u.keys('pwd',pin);await u.refresh(2300);
    await transferResult(u);
    s.captureCheckpoint('本次转钱包成功页');
    const receiver=b.fields.walletId;
    const payee=u.all('#cashier_result_tv_inst'),numbers=u.all('#cashier_result_tv_id');
    const matched=payee.length===1&&numbers.length===1&&payee[0].label===b.fields.bank&&
      compact(numbers[0].label)===receiver.slice(0,4)+'********'+receiver.slice(-4);
    await finishPayment(u,'转钱包成功');
    await u.until(()=>u.balance()===before-1,'成功后未确认原钱包余额减少一分，须核账');
    u.expectHome(s.target,before-1);
    s.expectedEnd=before-1;
    check(matched,'转账成功但收款机构或钱包尾号未核实，不再提交');
    s.evidence='转钱包成功。'+liveDelta(before,u.balance(),false);
  },true);
  await s.stage('leave',async()=>{
    proof=await receipt(u,s.target,'转钱包-转给',false,before-1,since);
    s.captureCheckpoint('本次转出成功流水详情');
    await exitReceipt(u);u.expectHome(s.target,before-1);
    s.evidence=liveDelta(before,u.balance(),false)+'付款端本次一分转出流水、成功状态及凭证号匹配。未登录对端。';
  });
  return proof;
}
export async function runLive(s:Session){
  const {id,ui:u}=s;
  const plan=livePlan(id)!;
  const card=isCard(id),negative=plan.mode==='reject';
  const a=card?u.accounts.find(x=>x.id===(id==='CASE-390-CHARGE'?'sit-huangpeng':'sit-liyu')):s.target;
  guard(a,'未找到本轮独立的绑卡测试钱包');
  const book=new LiveBook(id,s.runId,a.fields.walletId);
  let before=s.targetBalance;
  let b:DataItem|undefined,prior='',newPin='',changed=false,proof='';
  await s.stage('owner',async()=>{
    guard(s.options.confirmBusiness===id&&!s.options.focusRetries,'未确认本次业务');
    verifyLayouts(u);book.check();
    if(id==='CASE-073')guard(a.id==='sit-round8-01'&&a.fields.walletId.endsWith('5486')&&a.fields.walletLevel==='四类','请先登录本次专用匿名钱包 5486');
    if(id===change||id==='CASE-074')guard(a.id==='sit-yujianping'&&a.fields.walletId.endsWith('6848')&&a.fields.walletLevel==='二类','请先登录本次专用实名钱包 6848');
    guard(current(a)&&a.kind==='account'&&a.fields.bank===bank&&/^\d{6}$/.test(a.fields.payPwd??'')&&
      a.fields.payPwd===loadConventions().payPwd,'当前钱包没有核实的测试支付密码，不猜测口令');
    if(card){
      const [tail,cardTail]=id==='CASE-390-CHARGE'?['6962','6558']:['6939','6400'];
      guard(a.fields.walletLevel==='二类'&&a.fields.walletId.endsWith(tail)&&a.fields.cardNo?.endsWith(cardTail),
        '本轮绑卡测试钱包或本人卡尾号与登记不符');
      if(a!==s.origin){
        u.loginReady(s.origin);u.loginReady(a);
        s.journal.begin(s.runId,id,'SWITCH');
        s.target=a;
        await u.logout(s.origin);await u.login(a);
        guard(u.uniqueWallet()===a,'切换后的绑卡钱包身份不符');
        before=s.targetBalance=u.balance();
      }
    }
    guard(id==='CASE-390-CHARGE'||before>=1,'当前付款钱包可用余额不足一分');
    try{
      if(card)await findCard(s);
      else b=liveRecipient(id,a,s.options.batchId);
      if(negative)prior=await activityBaseline(s);
    }catch(e){
      await returnFromScenario(s);throw e;
    }
    s.evidence='当前钱包尾号 '+a.fields.walletId.slice(-4)+'，本次实测余额 '+(before/100).toFixed(2)+' 元。'+
      (b?'收款目标为'+b.fields.bank+'钱包尾号 '+b.fields.walletId.slice(-4)+'。':'已确认本人浙商银行储蓄卡。');
  });
  try{
    if(plan.mode==='change'){
      if(id===change)await s.stage('original',async()=>{await unlockChange(s,a.fields.payPwd);},true);
      else{
        await s.stage('original',async()=>{
          await openPassword(s);
          const buttons=u.nodes.filter(n=>/^忘记(支付)?密码[?？]?$/.test(n.label));
          guard(buttons.length===1,'未能确认唯一忘记密码按钮');
          u.touch(buttons[0]);await u.refresh(1600);
          await u.wait('修改支付密码','请输入验证码','#verify_input');
          guard(u.focus.endsWith('VerifyCodeActivity')&&u.one('#tv_send_vcode').label==='验证码已发送至'+masked(a.fields.phone)&&
            !u.one('#verify_input').label,'忘记支付密码的同号验证对象不符');
          s.captureCheckpoint('钱包管理忘记支付密码同号短信验证');
        },true);
        await s.stage('identity',async()=>{
          guard(u.has('修改支付密码'),'短信业务已变化');
          await u.submitLoginSms(a,'修改支付密码');
          const extra=()=>u.has('~升级钱包')||u.has('~绑定银行卡')||u.has('~人脸')||u.has('~实名')||u.has('~身份证');
          const ready=()=>newPaymentPinPage(u.nodes.map(n=>n.label),u.focus);
          await u.until(()=>extra()||ready(),'短信验证后未进入核身或新支付密码设置页');
          if(id==='CASE-074'&&u.has('输入本人身份证信息')){
            await identityForm(s,u.has('验证实名信息')?'验证实名信息':'修改支付密码');
          }
          if(id==='CASE-073'&&u.has('添加实名信息')&&!u.has('同意并升级')){
            await u.refresh(1200);
          }
          if(id==='CASE-073'&&u.has('验证并升级钱包','同意并升级','~钱包将升级为二类钱包')){
            s.captureCheckpoint('重置前要求升级二类钱包');
            throw new SitStop('匿名钱包重置要求本人实名并升级到二类，未同意升级、未改密、未付款');
          }
          if(extra()){
            s.captureCheckpoint('同号验证后附加核身要求');
            throw new SitStop('需额外核身、绑卡或升级，未设置新密码，未付款');
          }
          await u.until(ready,'短信验证后未进入新支付密码设置页');
        },true);
      }
      await s.stage('change',async()=>{
        newPin=pinForTest(a.fields.payPwd);
        book.reserve(before);book.keepPin(newPin);
        s.journal.begin(s.runId,id,'B07PIN');s.changed=true;
        await writePin(s,newPin);changed=true;
        await leavePinResult(u);await returnFromScenario(s);
        s.captureExitIfMissing('完成改密后的原钱包首页');
      },true);
    }
    await s.stage('inspect',async()=>{
      u.expectHome(a,before);
      if(b)await transferDraft(s,b);
      else if(id==='CASE-391-DEPOSIT')await depositDraft(s);
      else await enterMoney(u,true,a);
    });
    await s.stage('verify',()=>enterAuth(s,b),true);
    if(negative)await rejection(s,b,book,prior);
    else proof=await send(s,b!,book,newPin||a.fields.payPwd);
  }finally{
    // 只取消并退出。付款已发出的场景不会在恢复分支再次付款。
    if(changed)await s.stage('reset',async()=>{
      await u.refresh(0);
      await cancel({...s,ui:u,targetBalance:s.expectedEnd??before} as Session);
      await unlockChange(s,newPin);
      await writePin(s,a.fields.payPwd);
      await leavePinResult(u);await returnFromScenario({...s,ui:u,targetBalance:s.expectedEnd??before} as Session);
      u.expectHome(a,s.expectedEnd??before);
      book.restored();s.changed=false;
      s.captureExitIfMissing('改回原支付密码后的钱包首页');
    },true);
    else if(!s.changed&&!proof&&!u.has('#ll_pay_and_collect')){
      await u.refresh(0);
      await cancel({...s,ui:u,targetBalance:s.expectedEnd??before} as Session);
    }
  }
  if(!negative)book.settle(u.balance(),proof);
}
