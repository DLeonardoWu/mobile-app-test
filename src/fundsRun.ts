import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { SitDevice, SitStop, guard, check, cents } from './sitDevice.ts';
import {sitKeyboard} from './sitKeyboard.ts';
import {primaryCalibration} from './deviceProfile.ts';
import { sitApp, nameAccount, historyCardOwner } from './sitPlan.ts';
import { PairBook, pairBlock, type Pair } from './pairBook.ts';
import { fundTests } from './fundsPlan.ts';
import { loadConventions, type DataItem } from './data.ts';
import { startRun,addStep,finishRun } from './record.ts';
import { stepImage, type RunOptions,type RunResult } from './replayRun.ts';

const normalize=(s:string)=>s.replace(/\s/g,'').replace('点','.');
export function oneCent(value:string) {
  return /^(?:[¥￥])?0\.01(?:元)?$/.test(normalize(value));
}
export function clockHK(text:string) {
  const m=text.match(/^(\d{4})-(\d{2})-(\d{2}) (\d\d):(\d\d):(\d\d)$/);
  return m?Date.parse(m[1]+'-'+m[2]+'-'+m[3]+'T'+m[4]+':'+m[5]+':'+m[6]+'+08:00'):NaN;
}
export function verifiedCard(group:string,card:string) {
  return /^\d{16,19}$/.test(card)&&verifiedTail(group,card.slice(-4));
}
export function verifiedTail(group:string,tail:string) {
  return /^\d{4}$/.test(tail)&&
    ['浙商银行储蓄卡尾号'+tail,'浙商银行储蓄卡尾号('+tail+')'].includes(normalize(group));
}
function verifyWalletData(a:DataItem) {
  const f=a.fields;
  guard(a.app===sitApp&&a.env==='sit'&&a.verified&&!a.skip&&f.bank==='浙商银行'&&
    /^\d{6}$/.test(f.payPwd)&&f.payPwd===loadConventions().payPwd,'钱包身份或支付验证资料不符');
}
export function paymentAccount(ui:SitDevice) {
  const owners=ui.accounts.filter(historyCardOwner);
  guard(owners.length===1,'历史联跑指定的 6962 单卡二类钱包缺失或重复');
  verifyWalletData(owners[0]);
  return owners[0];
}
function fundLayout(u:SitDevice){
  const p=u.calibration;
  guard(p===primaryCalibration&&p.funds,'资金联跑仅允许原校准机型');
  return p.funds;
}
export function verifyLayouts(u:SitDevice) {
  const layout=fundLayout(u),p=u.calibration,keys=[...'0123456789.'];
  const kb=sitKeyboard(p,'amount',keys);
  guard(kb&&sitKeyboard(p,'pwd',[...'0123456789'])&&keys.every(c=>{
    const [x,y]=kb.keys[c];
    return x<layout.amountRight&&y>p.amount.top&&y<p.amount.bottom;
  }),'金额或密码键盘校准缺失，禁止交易');
}

export class FundRun {
  ui:SitDevice;
  book:PairBook;
  payer:DataItem;
  baseline:number;
  id='';
  runId='';
  steps:RunResult['steps']=[];
  options:RunOptions={};
  previous?:string;
  constructor(serial:string,group:Pair,batchId:string) {
    this.ui=new SitDevice(serial);
    this.book=new PairBook(group,batchId);
    this.payer=paymentAccount(this.ui);
    this.baseline=cents(this.payer.fields.balance);
    guard(this.baseline>=1,'测试钱包余额不足');
  }
  async stage(key:string,body:()=>Promise<void>,privateScreen=false) {
    const spec=fundTests[this.id];
    const i=spec.stages.findIndex(v=>v[0]===key);
    guard(i===this.steps.length,'资金步骤顺序不符');
    const [,intent,value]=spec.stages[i];
    try { this.options.onStep?.(this.runId,i,intent); } catch { /* 不因进度写入失败中断已开始的核账 */ }
    const started=Date.now();
    let error:SitStop|undefined;
    try{await body();}catch(e){error=e instanceof SitStop?e:new SitStop('操作未确认，请核账，禁止重复提交');}
    const shot=this.options.capture===false?{reason:'已关闭截图',png:undefined}:stepImage(this.ui.ctx,sitApp,privateScreen);
    const assertions=[{fact:'sit_check',value,ok:!error}],ms=Date.now()-started;
    this.steps.push({seq:i+1,action:'sit-pair',intent,assertions,ok:!error,ms,message:error?.message,blocked:error?.blocked});
    addStep(this.runId,intent,error?(error.blocked?'blocked':'fail'):'pass',shot.png,error?.message??value,
      {assertions,action:'sit-pair',ms,shotReason:shot.reason});
    if(error)throw error;
  }
  async run(id:string,options:RunOptions):Promise<RunResult> {
    this.id=id; this.options=options; this.steps=[];
    const start=Date.now(),spec=fundTests[id];
    const runId=this.runId=startRun(spec.title,sitApp,id,'replay',this.book.batchId);
    let fault:SitStop|undefined;
    try {
      if(this.book.group==='card') await cardLeg(this);
      else await phonePair(this);
      check(this.steps.length===spec.stages.length,'未验证所有资金步骤');
    }catch(e){
      fault=e instanceof SitStop?e:new SitStop('设备或报告异常，停止重复提交');
    }
    const note=fault?fault.message+(this.book.history.length?'。已登记本次资金操作，须先核账，勿重复提交。':''):undefined;
    const state=finishRun(runId,fault?(fault.blocked?'blocked':'fail'):'pass',note);
    return {flowId:id,runId,ok:state==='pass',totalMs:Date.now()-start,steps:this.steps,assertions:[],blocked:state==='blocked',
      failureKind:state==='blocked'?'environment':state==='fail'?'assertion':undefined,message:note};
  }
}

export async function checkCard(u:SitDevice,a:DataItem,balance:number,capture?:()=>void) {
  u.expectHome(a,balance);
  await u.openBack(a);await u.tap('银行卡管理','浙商银行',1400);await u.wait('银行卡管理','银行卡扣款管理');
  const list=u.nodes.filter(e=>/(储蓄卡|信用卡|借记卡)/.test(e.label));
  guard(list.length===1&&/^浙商银行,储蓄卡,/.test(list[0].label)&&list[0].label.replace(/\D/g,'').endsWith(a.fields.cardNo.slice(-4)),
    '未能确认唯一已绑的本人浙商银行储蓄卡');
  capture?.();
  await u.tap('返回','银行卡扣款管理'); await u.front();u.expectHome(a,balance);
}
export function moneyPanel(u:SitDevice,charge:boolean,card:string,boundTail?:string) {
  if(charge){
    guard(u.focus.endsWith('RechargeWalletActivity')&&u.one('#recharge_confirm_card_name').label==='浙商银行储蓄卡'
      &&verifiedCard(u.one('#recharge_confirm_card_selector_group').label,card)
      &&u.one('#recharge_confirm_card_num').label.replace(/\D/g,'')===card.slice(-4)
      &&oneCent(u.one('#recharge_confirm_amount').label)&&u.one('#recharge_confirm_btn_ok').label==='确定',
      '充钱包确认页金额或浙商银行卡尾号不符');
  }else{
    guard(u.focus.endsWith('DepositActivity')&&u.has('转银行卡')&&u.one('#deposit_tv_card_name').label==='浙商银行储蓄卡'
      &&(boundTail?verifiedTail(u.one('#deposit_ll_card_name_group').label,boundTail):verifiedCard(u.one('#deposit_ll_card_name_group').label,card))
      &&u.one('#deposit_tv_card_number').label.replace(/\D/g,'').endsWith(boundTail??card.slice(-4))
      &&u.one('#deposit_et_amount').label==='0.01','回存卡片或金额不符');
  }
}
export async function enterMoney(u:SitDevice,charge:boolean,owner:DataItem) {
  const target=charge?'#recharge_input_edit':'#deposit_et_amount';
  await u.tap(charge?'#ll_charge':'#ll_to_bank','#ll_pay_and_collect',1500);
  await u.wait(target);
  guard(charge?u.focus.endsWith('RechargeWalletActivity')&&u.one('#recharge_footer').label==='浙商银行'&&u.has('下一步'):
    u.focus.endsWith('DepositActivity')&&verifiedCard(u.one('#deposit_ll_card_name_group').label,owner.fields.cardNo),
    '金额入口或卡片不符合本次用例');
  guard(!u.one(target).label&&u.one(target).attrs.focused==='true','金额输入框须为空且已聚焦');
  await u.keys('amount','0.01');await u.refresh();
  guard(u.one(target).label==='0.01','金额回读不等于一分');
  if(charge)await u.tap('下一步','充钱包',1250);
  moneyPanel(u,charge,owner.fields.cardNo);
}
export function cardAuth(u:SitDevice,charge:boolean,owner:DataItem,boundTail?:string) {
  guard(u.focus.endsWith(charge?'RechargePwdActivity':'DepositActivity')&&u.has('请输入钱包支付密码')
    &&u.has(charge?'#recharge_pwd_view_input':'#deposit_pwd_view_input')
    &&u.one(charge?'#recharge_pwd_password_input':'#deposit_pwd_password_input').label==='密码输入栏'
    &&oneCent(u.one(charge?'#recharge_tv_pwd_amount':'#deposit_pwd_amount').label),'验密页业务或金额不符，未输入口令');
  if(!charge)moneyPanel(u,false,owner.fields.cardNo,boundTail);
}

export async function finishPayment(u:SitDevice,label:string,capture?:()=>void) {
  await u.until(()=>u.has(label)||u.has('~指纹'), '未确认交易成功，禁止重试',5);
  if(u.has('~指纹')){
    const dismiss=['暂不开通','暂不开启','暂不','以后再说','取消','关闭'].filter(k=>u.all(k).length===1);
    if(dismiss.length&&/ResultActivity$/.test(u.focus)) await u.tap(dismiss[0],'~指纹');
  }
  await u.wait(label,'完成');
  guard(!u.has('~开通指纹')&&!u.has('~开启指纹'),'指纹提示仍在前台，停止并核账');
  capture?.();
  await u.tap('完成',label,1450);await u.wait('#ll_pay_and_collect','#main_tv_front_wallet_balance_amount');
}

export function numberIn(text:string) {
  const m=normalize(text).match(/^(?:流水号(?=U?\d{19}$)|凭证号(?=\d{16,48}$))(U?\d+)$/);
  return m?.[1];
}
function receiptAmount(text:string,incoming:boolean,amount:number,detail=false) {
  const match=text.match(/(收入|支出)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)元/);
  return !!match&&(!detail||match[0]===text)&&match[1]===(incoming?'收入':'支出')&&cents(match[2])===amount;
}
export function receiptRow(label:string,kind:string,incoming:boolean,balance:number,since:number,amount=1) {
  const t=normalize(label).replaceAll('点','.');
  if(!t.startsWith(kind)||!receiptAmount(t,incoming,amount))return false;
  const m=t.match(/(\d{4})年(\d{1,2})月(\d{1,2})日(\d{1,2}):(\d\d)余额([\d.,]+)元$/);
  if(!m||cents(m[6])!==balance)return false;
  const at=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4]-8,+m[5]);
  return at>=since-120000 && at<=Date.now()+60000;
}
// 部分 H5 重绘只保留交易列表，缺少工具栏。仅在能读到完整的交易行时认可该布局。
export function recordsWithoutToolbar(u:SitDevice) {
  return u.focus.endsWith('H5Activity')&&u.has('交易记录','筛选')&&!u.has('流水打印')&&!u.has('当前状态')&&
    u.nodes.some(n=>n.attrs.class==='android.widget.Button'&&
      /(?:收入|支出)[\d.,]+元\d{4}年\d{1,2}月\d{1,2}日\d{1,2}:\d{2}余额[\d.,]+元$/.test(n.label.replace(/\s/g,'').replaceAll('点','.')));
}
export async function openRecords(u:SitDevice,a:DataItem,allowList=false) {
  const ready=()=>u.has('流水打印','筛选')||allowList&&recordsWithoutToolbar(u);
  const enter=async()=>{
    await u.openBack(a);await u.tap('交易记录','浙商银行',1400);
    for(let i=0;i<5&&!ready();i++)await u.refresh(900);
  };
  await enter();
  // SIT 会只渲染查询页标题和流水打印。仅在未显示交易行和筛选时，从同一钱包重进一次。
  if(!ready()&&u.focus.endsWith('H5Activity')&&u.has('流水打印','交易记录')&&
    u.nodes.every(n=>!n.label||['返回','流水打印','交易记录','加载中','加载中...','加载中…'].includes(n.label)||
      allowList&&['没有找到近一年的相关交易记录','查看更早的交易记录'].includes(n.label))){
    await u.back('流水打印');await u.front();await u.waitFront(a);
    guard(u.uniqueWallet().id===a.id,'重查流水前原钱包变化');
    await enter();
  }
  guard(ready(),'未确认钱包交易记录列表');
}
export async function exitReceipt(u:SitDevice) {
  await u.back(u.has('当前状态')?'当前状态':'交易详情');
  await u.until(()=>u.has('流水打印')||recordsWithoutToolbar(u),'交易详情返回后未确认原列表');
  await u.back(u.has('流水打印')?'流水打印':'交易记录');await u.front();
}
export async function receipt(u:SitDevice,a:DataItem,kind:string,incoming:boolean,balance:number,since:number,card=false,amount=1) {
  u.expectHome(a,balance);
  await openRecords(u,a,true);
  return receiptFromRecords(u,a,kind,incoming,balance,since,card,amount);
}
export async function receiptFromRecords(u:SitDevice,a:DataItem,kind:string,incoming:boolean,balance:number,since:number,card=false,amount=1) {
  guard(u.has('流水打印','筛选')||recordsWithoutToolbar(u),'当前不是钱包交易记录页');
  const entries=()=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&receiptRow(n.label,kind,incoming,balance,since,amount));
  await u.until(()=>entries().length>0,'未找到本次收支时间、金额及余额匹配的流水',3);
  guard(entries().length===1,'同一时间范围存在多个候选流水');
  const original=entries()[0];
  u.touch(original);await u.refresh(1350);
  // 网络慢时转钱包详情可能一直只有标题。只允许从原列表重开一次同一行，不重走转账。
  const titleOnly=()=>u.focus.endsWith('H5Activity')&&u.has('交易详情')&&
    u.nodes.every(n=>!n.label||['交易详情','返回','加载中','加载中...','加载中…'].includes(n.label));
  if((kind.startsWith('转钱包-')||kind.startsWith('现金红包-'))&&titleOnly()){
    for(let i=0;i<3&&titleOnly();i++)await u.refresh(900);
    if(titleOnly()){
      await u.back('交易详情');
      await u.until(()=>u.has('流水打印','筛选')||recordsWithoutToolbar(u),'未回到本次交易列表，停止查单');
      await u.until(()=>entries().length>0,'原交易行已消失，停止查单');
      const rows=entries();
      guard(rows.length===1&&rows[0].label===original.label,'原交易行变化或不唯一，停止查单');
      u.touch(rows[0]);await u.refresh(1350);
    }
  }
  return verifyReceiptDetail(u,a,kind,incoming,balance,since,card,amount);
}
export function receiptSuccess(u:SitDevice,kind:string,incoming:boolean,card:boolean) {
  if(!u.has('当前状态','凭证号'))return false;
  if(u.has('交易成功')||!card&&u.has('转钱包成功'))return true;
  // 转银行卡详情展示分阶段时间轴，处理中只代表中间节点，必须另见最终成功节点。
  return card&&!incoming&&kind.startsWith('转银行卡-浙商银行(')&&u.focus.endsWith('H5Activity')&&
    u.has('交易详情','发起转银行卡','转银行卡成功','交易时间','银行账户','储蓄卡')&&
    !u.nodes.some(n=>/失败|已退回|已撤销/.test(n.label));
}
export async function verifyReceiptDetail(u:SitDevice,a:DataItem,kind:string,incoming:boolean,balance:number,since:number,card=false,amount=1) {
  await u.until(()=>receiptSuccess(u,kind,incoming,card),'未核实本次交易的成功状态或凭证号');
  const labels=u.nodes.map(n=>n.label);
  check(labels.some(x=>normalize(x)===kind||(!card&&normalize(x).startsWith(kind)))&&
    labels.some(x=>receiptAmount(normalize(x),incoming,amount,true))&&
    labels.some(x=>/^余额[\d.,]+元$/.test(normalize(x))&&cents(normalize(x).slice(2,-1))===balance),
    '详情中交易类型、金额或余额不符合本次变动');
  const at=labels.map(clockHK).find(Number.isFinite);
  const receiptNumber=labels.find(x=>x.startsWith('凭证号')&&numberIn(x));
  check(at && at>=since-60000&&at<=Date.now()+60000&&receiptNumber,'交易详情缺少本次时间或凭证号');
  if(card)check(u.has('储蓄卡','银行账户')&&labels.some(x=>normalize(x)==='浙商银行('+a.fields.cardNo.slice(-4)+')'),'交易详情卡尾或卡种不符');
  return createHash('sha256').update(numberIn(receiptNumber)!).digest('hex');
}

async function cardLeg(s:FundRun) {
  const {ui:u,payer:a,book,id,baseline}=s;
  const charge=id==='CASE-100',before=baseline+(charge?0:1),after=baseline+(charge?1:0);
  await s.stage('identity',async()=>{
    u.verify();verifyLayouts(u);book.checkNext(id,'reserve');
    guard(charge||s.previous,'缺少同批已结算的充值凭证');
    await checkCard(u,a,before);
  });
  await s.stage('amount',()=>enterMoney(u,charge,a));
  await s.stage('verify',async()=>{
    u.read();moneyPanel(u,charge,a.fields.cardNo);
    book.record(id,'reserve');
    if(charge)await u.tap('#recharge_confirm_btn_ok','#recharge_confirm_card_name',1300);
    else {
      guard(u.one('#deposit_et_amount').attrs.focused==='true'&&!u.has('#deposit_pwd_view_input'),'回存金额栏已失焦');
      u.tapPoint(fundLayout(u).confirm);await u.refresh(1300);
    }
    cardAuth(u,charge,a);
  },true);
  const since=Date.now();
  await s.stage('result',async()=>{
    u.read();cardAuth(u,charge,a);verifyWalletData(a);
    book.record(id,'confirmed');
    await u.keys('pwd',a.fields.payPwd);await u.refresh(2200);
    await finishPayment(u,charge?'充钱包成功':'转银行卡成功');
  },true);
  await s.stage('balance',async()=>{
    await u.until(()=>u.balance()===after,'余额变动与一分不符，须核账'); u.expectHome(a,after);
  });
  await s.stage('receipt',async()=>{
    const label=(charge?'充钱包-':'转银行卡-')+'浙商银行('+a.fields.cardNo.slice(-4)+')';
    const proof=await receipt(u,a,label,charge,after,since,true);
    check(s.previous!==proof,'两笔凭证号不能相同');
    s.previous=proof;
    await exitReceipt(u);u.expectHome(a,after);
    book.record(id,'settled',{balanceDeltaCents:after-before,originalBalance:after===baseline});
  });
}

export const memoValue='测试808080808080808SIT';
const accountId='#common_view_decp_account_et';
const amountId='#transfer_item_money_editable_amount_et';
const payeeId='#transfer_item_payee_wallet_id_tv';
const payerId='#transfer_item_payer_wallet_name_tv';
const memoId='#et_transfer_money_postscript';
const memoCount='#tv_transfer_money_postscript_count';
const memoSummary='#transfer_item_enter_postscript_hint';
const maskPhone=(p:string)=>p.slice(0,3)+'******'+p.slice(-2);
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

export function accountKey(ch:string,profile=primaryCalibration) {
  guard(/^\d$/.test(ch),'收款标识仅接受数字');
  return profile.recipientDigits[Number(ch)];
}
export function recipientUnavailable(u:SitDevice) {
  const message='#commonview_notice_content_no_title',close='#commonview_notice_cancel_no_title';
  return u.focus.endsWith('TransferMoneyActivity')&&u.all(message).length===1&&u.all(close).length===1&&
    u.one(message).label==='对方手机号在您选择的运营机构无钱包或关闭手机号转钱功能。'&&
    u.one(close).label==='确定'&&u.one(close).attrs.clickable==='true';
}
export async function selectRegisteredBank(u:SitDevice,phone:string,expectClosed=false) {
  const selected='浙商银行,浙商银行已选中',other='浙商银行,浙商银行未选中';
  const key='#transfer_phone_next_btn';
  const match=()=>u.focus.endsWith('TransferMoneyActivity')&&u.has(accountId,key,'手机号转钱')&&
    u.one(accountId).label.replace(/\D/g,'')===phone;
  // 输入前已核对手机号页签。输入完整号码后键盘收起，机构列表可能延后展示。
  // 机构分屏展示时只滚动未做选择的列表。换页后重新校验号码，不重输、不重复查询。
  const ready=()=>match()&&(u.has(selected)||u.has(other));
  const hint='请选择收款人开通钱包的运营机构';
  const seen=new Set<string>();
  for(let n=0;n<12&&!ready();n++){
    guard(u.focus.endsWith('TransferMoneyActivity'),'未停留在收款机构选择页');
    const names=u.all('#tv_transfer_money_all_inst_name').map(node=>node.label);
    if(match()&&u.has(hint,'钱包编号转钱')&&names.length>=2){
      guard(u.one(key).attrs.enabled==='false'&&!u.nodes.some(node=>node.label.endsWith('银行已选中')),
        '已有其他机构或确认按钮可用，未改选');
      const page=names.join('|');
      guard(!seen.has(page),'已到机构列表末尾，未找到浙商银行。已核对 '+seen.size+' 屏，未选择其他机构');
      seen.add(page);
      // 机构列表滑得过快会跳过中间几行，按当前可见行距滚动并保留重叠行。
      const cells=u.all('#tv_transfer_money_all_inst_name').slice().sort((a,b)=>a.bounds[1]-b.bounds[1]);
      if(cells.length>=4){
        const start=cells.at(-2)!.bounds,end=cells[Math.max(0,cells.length-5)].bounds;
        const x=Math.round((start[0]+start[2])/2),y=Math.round((start[1]+start[3])/2);
        const to=Math.round((end[1]+end[3])/2);
        guard(y>to+90&&to>u.one(hint).bounds[3]&&y<u.one(key).bounds[1],'运营机构列表边界不明');
        u.input('swipe',String(x),String(y),String(x),String(to),'920');await u.refresh(950);
      }else await u.swipe(true,hint);
      guard(match(),'滚动后收款手机号或页面不一致，未选择机构');
    }else await u.refresh(1250);
  }
  guard(u.has(accountId,'手机号转钱'),'未读到手机号输入框，未选择机构');
  guard(u.one(accountId).label.replace(/\D/g,'')===phone,'完整手机号回读不符，未选择机构');
  guard(u.has(key)&&ready(),'本行收款机构或确认按钮未加载，未点击');
  guard(u.one('手机号转钱').attrs.selected==='true'||u.has('请选择收款人开通钱包的运营机构','钱包编号转钱'),
    '当前收款标识类型不符');
  if(!u.has(selected)){
    guard(u.has('请选择收款人开通钱包的运营机构')&&u.all(other).length===1&&u.one(key).attrs.enabled==='false'&&
      !u.nodes.some(n=>n.label.endsWith('银行已选中')),'机构选择不唯一或已有其他机构，未改选');
    await u.tap(other,'手机号转钱',1350);
    if(expectClosed&&recipientUnavailable(u))return;
    guard(!recipientUnavailable(u),'应用提示对方在浙商银行无钱包或已关闭手机号转钱，未进入金额页');
  }
  guard(match()&&u.all(selected).length===1&&!u.has(other)&&u.one(key).attrs.enabled==='true'&&
    !u.nodes.some(n=>n.label.endsWith('银行已选中')&&n.label!==selected),'未核实唯一浙商银行及同号收款入口');
}
export async function fillRecipient(u:SitDevice,receiver:DataItem,back:boolean,selectBank=false,slowWalletInput=false,expectClosed=false) {
  const digits=back?receiver.fields.walletId:receiver.fields.phone;
  const mode=back?'钱包编号转钱':'手机号转钱';
  guard(back?/^\d{16}$/.test(digits):/^1\d{10}$/.test(digits),'收款标识格式不符');
  await u.tap('#ll_transfer','#ll_pay_and_collect',1200);
  await u.wait('手机号转钱','钱包编号转钱',accountId);
  if(back)await u.tap('钱包编号转钱','手机号转钱');
  const field=()=>u.one(accountId);
  guard(u.focus.endsWith('TransferMoneyActivity')&&u.one(mode).attrs.selected==='true'&&!/\d/.test(field().label),'收款标识栏状态不符');
  if(field().attrs.focused!=='true')await u.tap(accountId,mode);
  for(let i=0;i<digits.length;i++){
    if(slowWalletInput&&!back){
      // 手机号键盘可能漏掉一次点击。只在原页、原焦点、原前缀两次稳定时补一个数字。
      const ready=()=>u.focus.endsWith('TransferMoneyActivity')&&u.has(mode,accountId)&&!u.has('加载中');
      const same=()=>ready()&&u.one(mode).attrs.selected==='true'&&
        field().attrs.focused==='true'&&field().label.replace(/\D/g,'')===digits.slice(0,i);
      if(!i)await u.refresh(800);
      guard(same(),'手机号编辑焦点或前缀变化，未继续');
      const key=accountKey(digits[i],u.calibration);
      u.tapPoint(key);await u.refresh(i===digits.length-1?1900:580);
      await u.until(ready,'输入手机号后没有回到原页，未继续',5);
      if(same()){
        await u.refresh(700);
        if(same()){
          u.tapPoint(key);await u.refresh(i===digits.length-1?1900:680);
          await u.until(ready,'输入手机号后没有回到原页，未继续',5);
        }
      }
      guard(u.focus.endsWith('TransferMoneyActivity')&&u.one(mode).attrs.selected==='true'&&
        field().label.replace(/\D/g,'')===digits.slice(0,i+1),'手机号逐位校验失败，未查询');
      continue;
    }
    if(i%(slowWalletInput?4:5)===0){
      if(i||slowWalletInput)await u.refresh(slowWalletInput?800:400);
      if(slowWalletInput)await u.wait(mode,accountId);
      guard(u.focus.endsWith('TransferMoneyActivity')&&u.one(mode).attrs.selected==='true'&&
        field().attrs.focused==='true'&&field().label.replace(/\D/g,'')===digits.slice(0,i),'收款标识前缀校验失败');
    }
    u.tapPoint(accountKey(digits[i],u.calibration));await wait(slowWalletInput?550:240);
  }
  await u.refresh(1700);
  if(selectBank&&!back){
    guard(receiver.fields.bank==='浙商银行'&&receiver.fields.walletLevel==='二类','只允许已登记实名本行收款方');
    await selectRegisteredBank(u,digits,expectClosed);
    return;
  }
  guard(field().label.replace(/\D/g,'')===digits,'完整收款标识不符，禁止继续');
  if(!back){
    await u.wait('浙商银行,浙商银行已选中','~当前为收款人默认钱包','确定');
    guard(u.all('浙商银行,浙商银行已选中').length===1&&field().label.replace(/\D/g,'')===digits,'收款机构或登录号不符');
  }
}
async function numberEntry(u:SitDevice,receiver:DataItem,back:boolean) {
  await fillRecipient(u,receiver,back);
  if(!back)await u.tap('#transfer_phone_next_btn','浙商银行,浙商银行已选中',1600);
  else await selectReturn(u,receiver);
  await u.wait('收款钱包','立即转钱',amountId);
}
export async function memo(u:SitDevice) {
  guard(u.focus.endsWith('TransferEnterAmountActivity')&&u.has('收款钱包')&&u.one(amountId).label==='0.01','附言草稿页不符');
  await u.tap('添加附言','立即转钱');await u.wait(memoId,memoCount);
  const text=()=>u.one(memoId);
  const tags=u.all('#tv_postscript_tag');
  const tag=tags.find(n=>/^(70|80){10}$/.test(n.label)||n.label===memoValue)??tags.find(n=>n.label==='生活费');
  guard(tag&&u.one(memoCount).label==='0/20','没有已核实的附言标签或已有未清空内容');
  // 没有历史附言的新钱包只有默认标签。只验证写入，清空后再录入测试内容。
  u.touch(tag);await u.refresh();
  check(text().label===tag.label&&u.one(memoCount).label===tag.label.length+'/20','标签写入不一致');
  const clear=async()=>{
    guard(text().attrs.focused==='true'&&u.has('添加附言'),'附言框焦点不符');
    u.input('keyevent','KEYCODE_MOVE_END',...Array(21).fill('KEYCODE_DEL'));
    await u.refresh();guard(u.one(memoCount).label==='0/20','附言未清空');
  };
  guard(u.shell('settings','get','secure','default_input_method').startsWith(u.calibration.memoIme+'/'),'未校准的输入法');
  const switchLang=async()=>{u.input('keyevent','KEYCODE_SHIFT_LEFT');await wait(680);};
  const chinese=async()=>{
    u.input('text','ceshi');await wait(700);u.input('keyevent','KEYCODE_SPACE');await u.refresh();
  };
  let changed=false;
  try{
    await clear();await chinese();
    if(text().label!=='测试'||u.one(memoCount).label!=='2/20'){
      await clear();await switchLang();changed=true;await chinese();
    }
    guard(text().label==='测试'&&u.one(memoCount).label==='2/20','中文输入回读不符');
    await switchLang();changed=!changed;
    for(const digit of memoValue.slice(2,17)){u.input('text',digit);await wait(215);}
    await u.refresh();
    guard(text().label===memoValue.slice(0,17),'数字附言录入顺序异常');
    u.input('text','S');await wait(550);u.input('text','I');await u.refresh();
    check(text().label===memoValue.slice(0,19)&&u.one(memoCount).label==='19/20','19 字中英文数字附言回读失败');
    u.input('text','T');await u.refresh();
    check(text().label===memoValue&&u.one(memoCount).label==='20/20','20 字附言回读失败');
    u.input('text','6');await u.refresh();
    check(text().label===memoValue&&u.one(memoCount).label==='20/20','第 21 字没有被限制');
  } finally {
    if(changed&&u.has(memoId))await switchLang();
  }
  await u.tap('#tv_transfer_money_add_postscript_confirm','添加附言');
  check(u.one(memoSummary).label===memoValue,'确认后的附言不一致');
}

async function selectReturn(u:SitDevice,receiver:DataItem) {
  const field=u.one(accountId);
  guard(field.attrs.focused==='true'&&field.label.replace(/\D/g,'')===receiver.fields.walletId&&
    u.one('钱包编号转钱').attrs.selected==='true','回转钱包编号或键盘焦点变化');
  u.tapPoint(fundLayout(u).confirm);await u.refresh(1800);
}
function targetCheck(u:SitDevice,a:DataItem,b:DataItem,back:boolean,amount:number,alias:string) {
  const f=b.fields;
  const expected=back?f.walletId.slice(0,4)+'********'+f.walletId.slice(-4):maskPhone(f.phone);
  guard(u.focus.endsWith('TransferEnterAmountActivity')&&u.one(payeeId).label.replace(/\s/g,'')===expected&&
    u.one('#transfer_item_payee_wallet_cl').label.startsWith('浙商银行')&&u.has(back?'已实名':'未实名')&&
    u.one('#transfer_next_bt').label==='立即转钱','转账对象、机构或实名状态与登记不符');
  if(!back)guard(u.one('#transfer_item_phone_recommend_tv').label.replace(/\D/g,'')===f.phone&&
    u.one('#transfer_item_payee_wallet_name_tv').label===alias,'收款手机号或匿名钱包名称与预检不符');
  const bal=normalize(u.one('#transfer_item_payer_wallet_extra_info_tv').label).match(/^余额([\d.,]+)元$/);
  guard(u.one('#transfer_item_payer_wallet_cl').label.startsWith('浙商银行')&&
    u.one(payerId).label.endsWith('('+a.fields.phone.slice(-4)+')')&&bal&&cents(bal[1])===amount,
    '付款钱包、机构或可用余额不匹配');
}
export async function amountOne(u:SitDevice) {
  guard(!u.one(amountId).label&&u.one(amountId).attrs.focused==='true','金额框不是初始状态');
  await u.keys('amount','0.01');await u.refresh();
  guard(u.one(amountId).label==='0.01'&&u.one('#transfer_next_bt').attrs.enabled==='true','转账金额回读不符');
}

export function transferProof(labels:string[],expectMemo:boolean) {
  const numbers=labels.filter(x=>x.startsWith('流水号')).map(numberIn).filter(Boolean);
  check(numbers.length===1,'未找到唯一的交易流水号');
  if(expectMemo)check(labels.includes('转钱包附言')&&labels.includes(memoValue),'未找到匹配的完整混合附言');
  return createHash('sha256').update(numbers[0]!).digest('hex');
}
async function matchingEntry(u:SitDevice,a:DataItem,incoming:boolean,amount:number,since:number,back:boolean) {
  await receipt(u,a,incoming?'转钱包-来自':'转钱包-转给',incoming,amount,since);
  if(!u.has('查看更多')&&!u.has('流水号'))await u.swipe(true,'当前状态');
  if(u.has('查看更多'))await u.tap('查看更多','凭证号');
  const proof=transferProof(u.nodes.map(n=>n.label),!back);
  await exitReceipt(u);u.expectHome(a,amount);
  return proof;
}

async function switchWallet(u:SitDevice,a:DataItem,b:DataItem,balance:number) {
  await u.logout(a);await u.login(b);u.expectHome(b,balance);
}
function phoneTarget(u:SitDevice,a:DataItem){
  const list=u.accounts.filter(b=>b.id===nameAccount&&b.fields.walletLevel==='四类'&&b.fields.walletState==='正常');
  guard(list.length===1&&list[0].fields.walletId!==a.fields.walletId&&list[0].fields.phone!==a.fields.phone,
    '未找到唯一、独立且已核实的匿名收款钱包');
  const b=list[0];verifyWalletData(a);verifyWalletData(b);u.loginReady(a);u.loginReady(b);
  return b;
}

function initials(name:string) {
  guard(/^[\u4e00-\u9fa5]{2,4}$/.test(name),'测试姓名无法校准');
  // 手机输入法只支持拼音，首字仅通过标准输入交给本地转写器。
  const transcription=spawnSync('python',['-X','utf8','-c',
    'import sys; from text_unidecode import unidecode; print(unidecode(sys.stdin.read()).lower().strip())'],
    {input:name[0],encoding:'utf8',timeout:5000,windowsHide:true});
  const value=transcription.stdout?.trim();
  guard(transcription.status===0&&/^[a-z]{1,8}$/.test(value),'缺少本地首字拼音转写能力');
  return value;
}
export async function confirmName(u:SitDevice,receiver:DataItem) {
  if(!u.has('收款人身份确认'))return;
  const name=receiver.fields.name;
  const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
  guard(fields.length===1&&u.has('确定')&&u.one('#mask_name').label===name.slice(1),'实名收款人核验信息不匹配');
  if(fields[0].attrs.focused!=='true'){u.touch(fields[0]);await u.refresh();}
  const field=()=>u.nodes.find(n=>n.attrs.class==='android.widget.EditText'&&n.attrs.focused==='true');
  guard(field()&&u.has('收款人身份确认'),'首字输入框未获得焦点');
  const value=initials(name);
  const enter=async()=>{
    for(const c of value){u.input('text',c);await wait(240);}
    await wait(740);u.input('keyevent','KEYCODE_SPACE');await u.refresh();
  };
  await enter();
  if(field()?.label!==name[0]&&/^[a-zA-Z]$/.test(field()?.label??'')){
    u.input('keyevent','KEYCODE_MOVE_END','KEYCODE_DEL');await wait(500);
    u.input('keyevent','KEYCODE_SHIFT_LEFT');await wait(800);
    try{await enter();}finally{if(field())u.input('keyevent','KEYCODE_SHIFT_LEFT');}
  }
  guard(field()?.label===name[0]&&u.one('#mask_name').label===name.slice(1),'首字与实名对象不符，未确认');
  await u.tap('确定','收款人身份确认',1400);
}
export function transferAuth(u:SitDevice){
  guard(/Transfer\w*Activity$/.test(u.focus)&&u.has('请输入钱包支付密码','密码输入栏')&&
    oneCent(u.one('#common_pwd_tv_pwd_amount').label)&&u.one('#common_pwd_password_input').label==='密码输入栏'&&
    u.one('#transfer_item_payee_wallet_cl').label.startsWith('浙商银行')&&u.one(amountId).label==='0.01'&&
    !u.has('继续转钱')&&!u.has('对方未实名'),
    '支付页业务、金额或验密框未确认，未输入口令');
}
async function verifyTransfer(s:FundRun,receiver:DataItem,back:boolean,alias:string) {
  const {ui:u,payer,baseline,book}=s;
  const counterparty=back?payer:receiver;
  u.read();targetCheck(u,back?receiver:payer,counterparty,back,back?1:baseline,alias);
  guard(u.one(amountId).label==='0.01'&&u.one(memoSummary).label===(back?'添加附言':memoValue),
    '提交前金额或附言发生变化');
  if(u.one(amountId).attrs.focused==='true'){
    const layout=fundLayout(u);
    guard(back&&u.one('#transfer_next_bt').bounds[1]>layout.buttonTop,'键盘遮挡了转钱按钮，未提交');
    u.tapPoint(layout.dismiss);await u.refresh(1100);
    targetCheck(u,receiver,payer,true,1,alias);
    guard(u.one(amountId).attrs.focused==='false'&&u.one(amountId).label==='0.01'&&u.has('添加附言'),'键盘关闭后回读失败');
  }
  book.record(back?'RETURN-122':'CASE-122','reserve');
  await u.tap('#transfer_next_bt','立即转钱',1450);
  if(back){
    await u.until(()=>u.has('收款人身份确认')||u.has('请再次核对转钱信息')||u.has('请输入钱包支付密码'),'回转确认页未核实');
    await confirmName(u,counterparty);
  }
  if(!back)await u.wait('对方未实名','继续转钱');
  if(u.has('继续转钱')){
    guard(back?u.has('请再次核对转钱信息'):u.has('对方未实名'),'未识别的确认提示');
    await u.tap('继续转钱',back?'请再次核对转钱信息':'对方未实名',1250);
  }
  await u.wait('请输入钱包支付密码');
  transferAuth(u);
}
async function sendTransfer(s:FundRun,a:DataItem,back:boolean) {
  const {ui:u,book,baseline}=s;
  const id=back?'RETURN-122':'CASE-122';
  u.read();transferAuth(u);verifyWalletData(a);
  const start=Date.now(),balance=back?0:baseline-1;
  book.record(id,'confirmed');
  await u.keys('pwd',a.fields.payPwd);await u.refresh(2400);
  await finishPayment(u,'转钱包成功');
  await u.until(()=>u.balance()===balance,'转出后余额未确认，禁止重试');u.expectHome(a,balance);
  book.record(id,'settled',{balanceDeltaCents:-1,originalBalance:back});
  return start;
}

async function phonePair(s:FundRun) {
  const {ui:u,book,payer:a,baseline}=s;
  let b!:DataItem,alias='',start=0,proof='';
  await s.stage('identity',async()=>{
    u.verify();verifyLayouts(u);book.checkNext(s.id,'reserve');u.expectHome(a,baseline);
    b=phoneTarget(u,a);initials(a.fields.name);
    await switchWallet(u,a,b,0);
    const names=u.nodes.filter(n=>n.attrs.class==='android.view.View'&&/^SIT[A-Z0-9]{1,7}$/.test(n.label));
    guard(names.length===1,'匿名钱包的专用测试名称不唯一');alias=names[0].label;
    await switchWallet(u,b,a,baseline);
  });
  await s.stage('phone',async()=>{
    await numberEntry(u,b,false);targetCheck(u,a,b,false,baseline,alias);
  },true);
  await s.stage('amount',async()=>{
    await amountOne(u);targetCheck(u,a,b,false,baseline,alias);
  },true);
  await s.stage('memo',()=>memo(u),true);
  await s.stage('verify',()=>verifyTransfer(s,b,false,alias),true);
  await s.stage('result',async()=>{start=await sendTransfer(s,a,false);});
  await s.stage('receipt',async()=>{
    proof=await matchingEntry(u,a,false,baseline-1,start,false);
    await switchWallet(u,a,b,1);
    check(proof===await matchingEntry(u,b,true,1,start,false),'收款方流水号不匹配，已停止');
    book.record(s.id,'reconciled',{receiverDeltaCents:1,bothSerialsMatch:true,bothMemosMatch:true});
  });
  await s.stage('reverse',async()=>{
    await numberEntry(u,a,true);targetCheck(u,b,a,true,1,alias);
    await amountOne(u);await verifyTransfer(s,b,true,alias);
  },true);
  await s.stage('return',async()=>{
    const since=await sendTransfer(s,b,true);
    const outgoing=await matchingEntry(u,b,false,0,since,true);
    check(outgoing!==proof,'回转流水与去程重复');
    await switchWallet(u,b,a,baseline);
    check(outgoing===await matchingEntry(u,a,true,baseline,since,true),'回转双方流水号不一致');
    book.record('RETURN-122','reconciled',{receiverDeltaCents:1,originalBalance:true,receiptMatched:true});
  });
}
