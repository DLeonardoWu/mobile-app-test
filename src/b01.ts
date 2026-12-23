import {sampleId} from './team.ts';
import {primaryCalibration} from './deviceProfile.ts';
import {existsSync,readFileSync} from 'node:fs';
import {SitDevice,SitStop,guard,check,walletMatches} from './sitDevice.ts';
import {pendingRestore,sitApp,nameAccount} from './sitPlan.ts';
import {balanceChain,compact,dateMatches,readDetail,feedbackMatches,mergePage,monthAmounts,parseTx,sameRows,selected,type Tx} from './transactionAudit.ts';
import {checkDedicatedPayer,checkDedicatedRows,dedicatedBook,dedicatedWallets,matches,sameBook,settledBook,type Reference} from './transactionBook.ts';
import type {DataItem} from './data.ts';
import type {StepResult} from './replayRun.ts';

const required:Record<string,string[]>={
  'CASE-079':['date'],'CASE-087':['check'],'CASE-088':['records'],'CASE-089':['list','detail'],
  'CASE-090':['open','filter'],'CASE-091':['records','month','result'],
  'CASE-092':['records','last-month','quarter','year'],
  'CASE-094':['records','last-month','quarter','year','detail','question'],
  'CASE-095':['open','filter','detail','question'],
};
export const isB01=(app:string,id:string)=>app===sitApp&&Object.hasOwn(required,id);
const texts=(u:SitDevice)=>u.nodes.map(n=>n.label);
const buttons=(u:SitDevice)=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&n.label.includes('余额'));
function screen(u:SitDevice){
  guard(u.has('流水打印','筛选'),'未确认交易列表，无法读出完整记录');
  const rows=buttons(u).map(n=>parseTx(n.label));
  guard(rows.length&&rows.every((x):x is Tx=>!!x),'交易行缺失或格式变化，未能对账');
  guard(new Set(rows.map(x=>x.key)).size===rows.length,'本屏有无法区分的重复流水');
  return rows;
}
function findRow(u:SitDevice,r:Tx){
  const hits=buttons(u).filter(n=>compact(n.label)===r.key);
  guard(hits.length===1&&hits[0].bounds[1]>0&&hits[0].bounds[3]<u.view.height,'目标流水未完整可见或不唯一');
  return hits[0];
}
async function collect(u:SitDevice,december=false){
  const first=screen(u);
  let all=first,page=first,done=false,moved=0;
  for(let i=0;i<12;i++){
    if(december&&all.some(r=>r.minute<'2026-12-01')){done=true;break;}
    await u.swipe(true,'流水打印');
    const next=screen(u);
    if(sameRows(next,page)){
      // 留出异步分页的读取时间，第二次观察仍停在原位置才结束。
      await u.swipe(true,'流水打印');
      const again=screen(u);
      if(sameRows(again,page)){done=true;break;}
      page=again;
    }else page=next;
    const joined=mergePage(all,page);
    guard(joined,'跨屏交易行没有连续的唯一交集，无法确认有无漏单');
    all=joined;moved++;
  }
  guard(done,'超过滚动核对范围，未确认列表结束');
  for(let n=0;!sameRows(first,screen(u))&&n<=moved+1;n++)await u.swipe(false,'流水打印');
  guard(sameRows(first,screen(u)),'无法返回原列表首屏，停止后续操作');
  return all;
}
function readProof(u:SitDevice,row:Tx,owner:DataItem,deferred?:Set<string>,receiverName?:string){
  const proof=readDetail(row,texts(u),owner.fields.phone.slice(-4),receiverName);
  check(proof,'详情与所选行的交易类型、对方、金额、余额、分钟、成功状态或凭证不一致');
  if(!proof.minuteEqual){
    const msg='交易时间不一致，列表 '+row.minute+'，详情 '+proof.time.slice(10);
    if(!deferred)check(false,msg);
    deferred.add(msg);
  }
  return proof;
}
async function verifyForm(u:SitDevice,owner:DataItem){
  // H5 先呈现“运营机构 请选择”的通用模板，异步填入关联钱包。只等待读取，不点击提交。
  await u.until(()=>texts(u).some(x=>/^选择相关钱包.+\d{4}$/.test(compact(x))),
    '反馈已打开，但未读到关联钱包，无法证明订单归属',4);
  check(feedbackMatches(texts(u),owner.fields.walletId.slice(-4)),'问题反馈类别、提交入口或关联钱包尾号不符');
}
async function openDetail(u:SitDevice,row:Tx,owner:DataItem,deferred?:Set<string>,receiverName?:string){
  u.touch(findRow(u,row));await u.refresh(1100);await u.wait('当前状态','凭证号');
  return readProof(u,row,owner,deferred,receiverName);
}
async function question(u:SitDevice,row:Tx,owner:DataItem,first:{receipt:string;time:string},deferred:Set<string>){
  if(!u.has('对此订单有疑问'))await u.swipe(true,'当前状态');
  await u.tap('对此订单有疑问','当前状态',1100);await u.wait('问题反馈','~问题类别');
  await verifyForm(u,owner);
  await u.back('问题反馈');await u.wait('当前状态','凭证号');
  const back=readProof(u,row,owner,deferred);
  check(back.receipt===first.receipt&&back.time===first.time,'反馈返回后凭证号或时间与所选交易不同');
}
export class BusinessAudit{
  id:string;
  u:SitDevice;
  owner!:DataItem;
  balance=0;
  date=new Date();
  base:Tx[]=[];
  chosen?:Tx;
  receipt='';
  book:Reference[]=[];
  dedicatedPeer?:DataItem;
  receiverName?:string;
  checked=new Set<string>();
  // 094 只读核验允许收集多个时间区间的同类差异。最终统一判失败，绝不以容差放行。
  differences=new Set<string>();
  onTimeMismatch?:(focus:string)=>void;
  missingEvidence='';
  constructor(id:string,serial:string){this.id=id;this.u=new SitDevice(serial,true);}
  begin(lease?:string){
    if(existsSync(pendingRestore())){
      const record=JSON.parse(readFileSync(pendingRestore(),'utf8'));
      guard(lease&&record.runId===lease&&record.id==='B01-LEDGER'&&record.baseline==='SWITCH'&&
        ['CASE-087','CASE-088','CASE-089'].includes(this.id),'尚有未恢复的 SIT 任务');
    }
    const u=this.u;
    u.verify();
    guard(u.calibration===primaryCalibration,'本批业务复核仅限原校准机型');
    this.owner=u.uniqueWallet();this.balance=u.balance();
    const history=this.id==='CASE-087'||this.id==='CASE-088';
    if((history||this.id==='CASE-089')&&this.owner.id===nameAccount){
      const {owner,peer}=dedicatedWallets(u.accounts);
      guard(this.owner===owner&&this.balance===0,'专用钱包身份或零余额基线不符，需核实后再回归');
      // 详情页收款钱包显示当前自定义名称。仅使用已通过编号核验的首页作为名称来源。
      const names=u.nodes.filter(n=>n.attrs.class==='android.view.View'&&/^SIT[A-Z0-9]{1,7}$/.test(n.label));
      guard(names.length===1,'专用钱包首页没有唯一的测试名称，无法核对详情收款钱包');
      this.receiverName=names[0].label;
      this.dedicatedPeer=peer;
      this.book=dedicatedBook(settledBook());
      return;
    }
    guard(!lease||this.id!=='CASE-089','受控切换执行 089 只允许第六批专用钱包');
    guard(this.owner.fields.walletLevel==='二类'&&Number.isFinite(Number(this.owner.fields.balance))&&
      (history||Math.round(Number(this.owner.fields.balance)*100)===this.balance),'需已登记且余额一致的浙商银行二类钱包');
    // 只读对账允许定位登记日后的差异，必须在列表上复核登记余额与当前余额之间的每笔变动。
    if(this.id==='CASE-079'){
      // docs/batch2-plan.md B 组的 WL02 后台开立记录。不能套用 A 组或其他同日钱包。
      guard(sampleId(this.owner.id)==='SIT-22602A870B28','当前钱包缺少独立的开立记录，不能只检查日期格式');
    }
    if(['CASE-087','CASE-088'].includes(this.id)){
      const targets=u.accounts.filter(a=>a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='1'&&a.fields.cardNo);
      guard(targets.length===1&&this.owner===targets[0],'请登录第六批专用四类钱包或历史台账对应的本行一卡二类钱包');
      this.book=settledBook();
    }
  }
  async auditBook(key:string){
    const u=this.u;
    const header=texts(u).map(compact);
    const rows=await collect(u,true);
    const month=rows.filter(x=>x.minute.startsWith('2026-12-'));
    const ref=this.book.find(x=>x.kind==='转钱包-来自')!;
    const selectedRows=month.filter(r=>matches(r,ref));
    let additions=0;
    if(this.dedicatedPeer){
      // 此钱包 12 月新开，无上一账期。collect 已滚动至末尾，全部记录必须与独立基准一致。
      guard(rows.length===month.length,'专用钱包出现其他账期的流水，需核实样本');
      checkDedicatedRows(month,this.book,key==='records');
    }else{
      additions=month.findIndex(r=>matches(r,this.book[0]));
      guard(additions>=0,'缺少台账最后一笔对应的列表记录');
      guard(rows.some(r=>r.minute<'2026-12-01'),'未看到上个账期分界，无法判定 12 月数据完整');
      check(month[additions].balance===Math.round(Number(this.owner.fields.balance)*100),'历史回转入账与登记余额不符');
    }
    if(key==='records'){
      // 收款记录天生不含支出。与独立台账的收入子集比对，不用缺少支出的序列计算余额链。
      const credits=this.book.filter(r=>r.direction==='收入');
      if(!this.dedicatedPeer)check(sameBook(month,credits),'收款记录与台账收入的笔数、类型、时间或金额不符');
      const summary=monthAmounts(header,'2026年12月');
      guard(summary,'收款记录的月度汇总不可读');
      check(summary.收入===credits.reduce((sum,r)=>sum+r.amount,0)&&summary.支出===0,'收款记录汇总与台账收入不符');
    }else{
      check(balanceChain(month)&&month[0].balance===this.balance,'逐笔余额变动与当前钱包不符');
      if(!this.dedicatedPeer)check(sameBook(month.slice(additions),this.book),'既有台账窗口内的笔数、顺序、方向、类型、时间或金额不符');
      const summary=monthAmounts(header,'2026年12月');
      guard(summary,'12 月收支汇总不可唯一读取');
      for(const kind of ['收入','支出'] as const){
        check(summary[kind]===month.filter(x=>x.direction===kind).reduce((n,r)=>n+r.amount,0),'12 月'+kind+'汇总与逐笔合计不符');
      }
    }
    check(selectedRows.length===1,'指定入账缺失或重复，不能用任意转入代替');
    const row=selectedRows[0];
    const detail=await openDetail(u,row,this.owner,undefined,this.receiverName);
    const labels=texts(u).map(compact);
    if(this.dedicatedPeer)checkDedicatedPayer(labels,this.dedicatedPeer.fields.walletId,detail.time,ref);
    else{
      const peer=u.accounts.find(a=>a.id===nameAccount);
      guard(peer,'未登记该笔回转的对方钱包');
      check(labels.some(x=>walletMatches(peer.fields.walletId,'钱包编号'+x)),'付款钱包与专用回转钱包不符');
      const at=Date.parse(detail.time.slice(0,10)+'T'+detail.time.slice(10)+'Z');
      check(at>=ref.from-60000&&at<=ref.to+60000,'详情时间不在已核账交易窗口内');
    }
    await u.back('当前状态');await u.wait('流水打印');
    findRow(u,row);
    if(this.dedicatedPeer)return key==='check'
      ?'第六批专用钱包 6 笔收支与双端台账逐笔一致，月度汇总、逐笔余额及指定入账详情已核对'
      :'第六批专用钱包 3 笔历史收入逐笔一致，已核对汇总、付款钱包、金额、时间、状态及凭证。未发起实时收款';
    if(key==='check'&&additions){
      this.missingEvidence='12 月共 '+month.length+' 笔，原 10 笔逐笔相符，汇总和指定详情已核对。另 '+additions+' 笔缺少独立支付记录，无法完成整月对账';
      return this.missingEvidence;
    }
    return key==='check'?'12 月 10 笔与独立账本逐条匹配，汇总、余额链和指定入账双方及详情一致':
      '5 笔历史收入与台账逐笔一致，指定入账的付款钱包、时间、金额、状态和凭证已核对。未发起实时收款';
  }
  async inspect(key:string,filter?:string):Promise<string>{
    const {u,id,owner}=this;
    await u.refresh(0);
    if(key==='date'){
      check(dateMatches(texts(u),'20260715102725'),'开通日期与当前二类钱包历史后台开立日不一致');
      return '展示日期与该二类钱包独立的历史开立时间相符';
    }
    if(key==='check'||key==='records'&&id==='CASE-088')return this.auditBook(key);
    if(key==='list'){
      const rows=screen(u);
      guard(rows.length>=2&&rows[1].title.startsWith('转钱包-来自'),'第二笔可见流水并非已支持的转入样本');
      this.chosen=rows[1];findRow(u,this.chosen);
      if(this.dedicatedPeer){
        guard(matches(rows[0],this.book[0])&&matches(this.chosen,this.book[1])&&this.chosen.balance===1&&
          rows[0].balance===0&&rows.filter(r=>matches(r,this.book[1])).length===1,
          '专用钱包首两笔与最近一组往返台账不符，停止选择');
        return '第六批专用钱包已按最近一组往返台账锁定第二笔可见转入';
      }
      return '已锁定第二笔可见转入的对方、金额、时间及余额';
    }
    if(key==='open'||key==='records'){
      this.base=await collect(u);
      guard(this.base.length>=2&&this.base[0].balance===this.balance,'缺少覆盖账期的可核对流水基线');
      check(balanceChain(this.base),'未筛选列表的逐笔余额链不一致');
      if(id==='CASE-090'||id==='CASE-095'){
        const n=selected(this.base,'充钱包',this.date)!.length;
        guard(n>0&&n<this.base.length,'需要混合流水作为筛选对照');
      }
      return '滚动读完未筛选列表并核对余额链，共 '+this.base.length+' 笔';
    }
    if(key==='detail'){
      guard(this.chosen,'详情缺少所选交易记录');
      const p=readProof(u,this.chosen,owner,undefined,this.receiverName);
      this.receipt=p.receipt;
      if(id==='CASE-089'){
        if(this.dedicatedPeer)checkDedicatedPayer(texts(u).map(compact),this.dedicatedPeer.fields.walletId,p.time,this.book[1]);
        await u.back('当前状态');await u.wait('流水打印');
        const second=await openDetail(u,this.chosen,owner,undefined,this.receiverName);
        if(this.dedicatedPeer)checkDedicatedPayer(texts(u).map(compact),this.dedicatedPeer.fields.walletId,second.time,this.book[1]);
        check(p.receipt===second.receipt&&p.time===second.time,'同一行二次进入的凭证号或交易时间不一致');
      }
      return '所选流水与详情的交易对象、金额、余额、时间及状态一致，凭证有效'+(id==='CASE-089'?'，再次打开凭证相同':'');
    }
    if(key==='question'){
      guard(this.chosen&&this.receipt,'未核对源交易凭证');
      await verifyForm(u,owner);
      await u.back('问题反馈');await u.wait('当前状态','凭证号');
      check(readProof(u,this.chosen,owner).receipt===this.receipt,'反馈返回后不是同一笔订单');
      await u.tap('对此订单有疑问','当前状态',1100);await u.wait('问题反馈','~问题类别');
      await verifyForm(u,owner);
      return '核实反馈表单钱包归属与返回详情凭证一致，未提交工单';
    }
    const kind=key==='filter'?'充钱包':filter;
    guard(kind,'筛选条件缺失');
    const expected=selected(this.base,kind,this.date);
    guard(expected?.length,'基准中缺少该条件的有效交易，不能判断筛选结果');
    const actual=await collect(u);
    check(sameRows(expected,actual),'筛选后的实际流水与原列表逐笔推导不符，预期 '+expected.length+' 笔，实见 '+actual.length+' 笔');
    if(id==='CASE-094'&&key!=='year'){
      const p=await openDetail(u,actual[0],owner,this.differences);
      // 本步最终返回筛选列表。先在同一笔详情仍可见时保留跨分钟的另一侧证据。
      if(!p.minuteEqual)this.onTimeMismatch?.(u.focus);
      await question(u,actual[0],owner,p,this.differences);
      await u.back('当前状态');await u.wait('流水打印');
      findRow(u,actual[0]);
    }else if(id==='CASE-094'||id==='CASE-095'){
      this.chosen=actual.find(x=>x.title.startsWith('充钱包-'));
      guard(this.chosen,'筛选中没有可验证的充钱包交易');
      findRow(u,this.chosen);
    }
    return kind+' · 全部 '+actual.length+' 笔与原始列表的筛选结果逐笔一致'+(id==='CASE-094'&&key!=='year'?'，反馈归属与返回凭证相符'+(this.differences.size?'，另有时间差异待汇总':''):'');
  }
  async step(key:string,filter:string|undefined,s:StepResult,last:boolean){
    const needed=required[this.id];
    if(!needed.includes(key)&&!last)return;
    const at=Date.now();
    const add=(value:string,ok:boolean)=>{(s.assertions??=[]).push({fact:'business_check',value,ok});};
    try{
      if(needed.includes(key)){
        add(await this.inspect(key,filter),true);
        this.checked.add(key);
      }
      if(last){
        guard(needed.every(k=>this.checked.has(k)),'业务核对步骤不完整');
        await this.u.refresh(0);this.u.expectHome(this.owner,this.balance);
        add('原浙商银行钱包及余额已核对',true);
        guard(!this.missingEvidence,this.missingEvidence);
        check(!this.differences.size,[...this.differences].join('；'));
      }
    }catch(e){
      s.ok=false;s.blocked=!(e instanceof SitStop)||e.blocked;
      s.message=e instanceof SitStop?e.message:'业务证据无法读取，停止执行';
      add(s.message,false);
    }finally{s.ms+=Date.now()-at;}
  }
}
