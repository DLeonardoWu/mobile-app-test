// 仅对已登记测试双方执行草稿和历史流水核对。没有提交交易、验密或入账动作。
import type {Session} from './sitRun.ts';
import {guard,check,SitDevice,masked,cents} from './sitDevice.ts';
import {nameAccount} from './sitPlan.ts';
import {amountKeysReady} from './sitKeyboard.ts';
import type {DataItem} from './data.ts';
import {amountOne,openRecords,exitReceipt,transferProof,memo,memoValue,receiptRow,clockHK} from './fundsRun.ts';
import {localFunds} from './sitLedger.ts';
import {recordedLeg} from './pairBook.ts';

const amount='#transfer_item_money_editable_amount_et';
const name='#transfer_item_payee_wallet_name_tv';
const detail='交易详情';
const digits=(v:string)=>v.replace(/\D/g,'');
const compact=(v:string)=>v.replace(/\s/g,'').replace('点','.');
const walletMask=(v:string)=>v.slice(0,4)+'********'+v.slice(-4);

export function amountLayout(u:SitDevice) {
  guard(amountKeysReady(u.calibration,'0.01'),'金额键盘未校准或超出输入区');
}
export function anonymous(u:SitDevice) {
  const peers=u.accounts.filter(a=>a.id===nameAccount&&a.fields.walletLevel==='四类'&&a.fields.walletState==='正常');
  guard(peers.length===1&&u.accounts.filter(a=>a.fields.phone===peers[0].fields.phone).length===1,'收款方非唯一登记的正常匿名钱包');
  return peers[0];
}
export function draftCheck(u:SitDevice,a:DataItem,b:DataItem,byNumber:boolean,balance:number,value:string) {
  const peer=b.fields,payer=a.fields;
  const selected=compact(u.one('#transfer_item_payee_wallet_id_tv').label);
  const source=u.one('#transfer_item_payer_wallet_name_tv').label;
  const available=compact(u.one('#transfer_item_payer_wallet_extra_info_tv').label).match(/^余额([\d.,]+)元$/);
  guard(u.focus.endsWith('TransferEnterAmountActivity')&&u.has('收款钱包','立即转钱','未实名')&&
    u.one('#transfer_next_bt').label==='立即转钱'&&u.one(amount).label===value&&
    u.one('#transfer_item_payee_wallet_cl').label.startsWith('浙商银行')&&source.includes('浙商银行')&&
    u.one('#transfer_item_payer_wallet_cl').label.startsWith('浙商银行')&&
    digits(source)===payer.phone.slice(-4)&&available&&cents(available[1])===balance&&
    !u.nodes.some(n=>/已选择银行卡|银行卡扣款|混合支付/.test(n.label)),'收付机构、余额、金额或实名状态不符');
  check(selected===(byNumber?walletMask(peer.walletId):masked(peer.phone)),'预填收款标识掩码错误');
  if(!byNumber)check(digits(u.one('#transfer_item_phone_recommend_tv').label)===peer.phone,'完整收款手机号不一致');
  guard(/^SIT[A-Z0-9]{1,7}$/.test(u.one(name).label),'收款方不是已核实的专用测试钱包');
}
export async function recent(u:SitDevice,b:DataItem) {
  await u.tap('#ll_transfer','#ll_pay_and_collect',1250);
  await u.wait('最近转钱','手机号转钱','#record_account');
  const records=u.all('#record_account').filter(n=>compact(n.label)===masked(b.fields.phone));
  guard(u.focus.endsWith('TransferMoneyActivity')&&records.length===1&&records[0]===u.all('#record_account')[0]&&
    /^SIT[A-Z0-9]{1,7}/.test(u.all('#record_title')[0]?.label??''),'最近列表无法唯一核对首条专用收款对象');
  u.touch(records[0]);await u.refresh(1650);
  await u.wait('收款钱包','立即转钱',amount);
}
type Source={start:number,end:number};
export function historyWindow(reverse:boolean):Source {
  const ledger=localFunds();
  guard(ledger&&!ledger.issues.length&&!ledger.held,'本地核对台账缺失或有待查记录');
  const events=recordedLeg(reverse?'RETURN-122':'CASE-122');
  guard(events.map(r=>r.phase).join()==='reserve,confirmed,settled,reconciled'&&events.every(r=>r.cents===1)&&
    (reverse?events[3].receiptMatched===true:events[3].bothSerialsMatch===true&&events[3].bothMemosMatch===true),
    '未找到已对账的本行一分钱历史样本');
  const start=Date.parse(events[1].at),end=Date.parse(events[2].at);
  guard(end>=start&&end-start<120000,'历史流水时间不明确');
  return {start,end};
}
async function history(u:SitDevice,a:DataItem,incoming:boolean,balance:number,period:Source) {
  const kind=incoming?'转钱包-来自':'转钱包-转给';
  await openRecords(u,a);
  const picks=()=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&
    receiptRow(n.label,kind,incoming,balance,period.start));
  await u.until(()=>picks().length>0,'首屏没有可核对的历史流水，不会发起交易');
  guard(picks().length===1,'历史流水存在歧义');
  u.touch(picks()[0]);await u.refresh(1650);
  await u.until(()=>u.has(detail,'当前状态','凭证号')&&(u.has('交易成功')||u.has('转钱包成功')),'原交易状态或凭证未核实');
  const at=u.nodes.map(n=>clockHK(n.label)).find(Number.isFinite);
  check(at&&at>=period.start-90000&&at<=period.end+90000&&
    u.nodes.some(n=>compact(n.label)===(incoming?'收入':'支出')+'0.01元'),'原交易的金额、方向或时间不符');
}
export function matchesHistoryWallet(u:SitDevice,walletId:string) {
  if(!/^\d{16}$/.test(walletId))return false;
  const field='付款钱包编号';
  const labels=u.all(field);
  const values=u.nodes.filter(n=>n.label.startsWith(field)&&n.label!==field)
    .map(n=>n.label.slice(field.length).trim().replace(/^[：:]/,''));
  if(labels.length>1)return false;
  if(labels.length===1){
    const [,top,right,bottom]=labels[0].bounds;
    const row=u.nodes.filter(n=>n.label&&n.bounds[0]>=right&&n.bounds[1]<bottom&&n.bounds[3]>top);
    if(row.length!==1)return false;
    values.push(row[0].label);
  }
  return values.length>0&&values.every(text=>{
    const value=text.replace(/\s/g,'').replace(/8个星号/,'********');
    return value===walletId||value===walletMask(walletId);
  });
}
async function verifyPeer(u:SitDevice,b:DataItem,byNumber:boolean) {
  const f=b.fields;
  if(byNumber){
    check(matchesHistoryWallet(u,f.walletId),'历史付款钱包编号无法匹配');
  }else{
    const label='~收款钱包手机号码',field=u.one(label);
    guard(digits(field.label.replace(/\d+个星号/g,''))===f.phone.slice(0,3)+f.phone.slice(-2),'历史收款号码掩码不匹配');
    u.touch(field);await u.refresh(980);
    check(u.all(label).some(n=>digits(n.label)===f.phone)||u.nodes.some(n=>compact(n.label)===f.phone),'完整手机号未核实');
  }
}
async function proof(u:SitDevice) {
  if(!u.has('查看更多')&&!u.has('~流水号','转钱包附言'))await u.swipe(true,'当前状态');
  if(u.has('查看更多'))await u.tap('查看更多','凭证号');
  return transferProof(u.nodes.map(n=>n.label),true);
}
async function leave(s:Session) {
  const u=s.ui;
  // 只对已知窗口执行返回，不点击付款页确认或任何未知弹窗。
  for(let i=0;i<6;i++){
    if(u.focus.endsWith('TransferEnterAmountActivity')&&u.has('立即转钱','收款钱包')){
      await u.back('收款钱包');
    }else if(u.focus.endsWith('TransferMoneyActivity')&&u.has('手机号转钱','钱包编号转钱')){
      await u.back('手机号转钱');
    }else if(u.has(detail,'当前状态')){await exitReceipt(u);break;}
    else if(u.has('流水打印','筛选'))await u.back('流水打印');
    else if(u.has('更多功能','#main_back_bottom_tv_return_front')){await u.front();break;}
    else break;
  }
  await u.waitFront(s.target);
  u.expectHome(s.target,s.targetBalance);
}
export async function draftRun(s:Session) {
  const {ui:u,target:a,targetBalance:balance}=s;
  const b=anonymous(u),byNumber=s.id==='CASE-134',fromBill=byNumber||s.id==='CASE-133';
  const withMemo=s.id==='CASE-135'||s.id==='CASE-136';
  let proofId='';
  await s.stage('owner',async()=>{
    amountLayout(u);
    guard(balance>=1&&a!==b&&a.fields.phone!==b.fields.phone,'缺少原测试双方或余额条件');
    if(withMemo){u.loginReady(a);u.loginReady(b);}
    if(fromBill||withMemo)historyWindow(byNumber);
    if(s.origin!==a){
      s.journal.begin(s.runId,s.id,'SWITCH');await u.logout(s.origin);await u.login(a);
    }
    u.expectHome(a,balance);
  });
  try{
    await s.stage('entry',async()=>{
      if(fromBill){
        await history(u,a,byNumber,byNumber?balance:balance-1,historyWindow(byNumber));
        await verifyPeer(u,b,byNumber);
        await u.tap('给TA转钱',detail,1650);
        await u.wait('收款钱包','立即转钱',amount);
      }else await recent(u,b);
      draftCheck(u,a,b,byNumber,balance,'');
    },true);
    await s.stage('draft',async()=>{
      draftCheck(u,a,b,byNumber,balance,'');
      await amountOne(u);
      draftCheck(u,a,b,byNumber,balance,'0.01');
      s.evidence='已回读草稿金额 0.01 元，'+(byNumber?'钱包编号前四和后四位一致，页面未展示完整编号。':'收款方完整手机号匹配。')+'没有点击立即转钱。';
    },true);
    if(withMemo)await s.stage('memo',async()=>{
      await memo(u);
      draftCheck(u,a,b,false,balance,'0.01');
      check(u.one('#transfer_item_enter_postscript_hint').label===memoValue,'附言没有回显到草稿');
      s.evidence='标签写入并清空。混合字符 19/20、20/20 逐字相符，第 21 字被限制，草稿保留 20 字。';
    },true);
    await s.stage('discard',async()=>{
      await leave(s);
      check(u.balance()===balance,'退出草稿时余额改变');
      if(s.id==='CASE-132'){
        await recent(u,b);draftCheck(u,a,b,false,balance,'');await leave(s);
      }
    });
    if(withMemo){
      await s.stage('sent',async()=>{
        await history(u,a,false,balance-1,historyWindow(false));
        proofId=await proof(u);await leave(s);
      });
      await s.stage('received',async()=>{
        if(!s.journal.started)s.journal.begin(s.runId,s.id,'SWITCH');
        await u.logout(a);s.target=b;s.targetBalance=0;await u.login(b);u.expectHome(b,0);
        await history(u,b,true,1,historyWindow(false));
        check(proofId===await proof(u),'历史双方流水号或完整附言不一致');
        await leave(s);
        s.evidence='历史已结算订单的两个流水号相同，双方 20 字附言全文相同。本轮未提交草稿。';
      });
    }
  }finally{
    if(!u.has('#ll_pay_and_collect')&&!u.focus.endsWith('PreLoginActivity'))await leave(s);
  }
}
