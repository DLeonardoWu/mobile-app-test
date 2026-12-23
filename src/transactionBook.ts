import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {reportsDir} from './record.ts';
import {localFunds} from './sitLedger.ts';
import {check,guard} from './sitDevice.ts';
import {nameAccount} from './sitPlan.ts';
import {sampleFor} from './team.ts';
import type {DataItem} from './data.ts';
import type {Tx} from './transactionAudit.ts';

// 本轮对账使用已结束的第七、八、十三批，在发起端单独留存的本地账本。
// 只有完成结算、方向核对和转账双端复核的记录才能充当基准。
type Entry={phase:string;key:string;at:string;cents:number;receiptMatched?:boolean};
export type Reference={from:number;to:number;kind:string;direction:string;amount:number};
export function settledBook(){
  const root=join(reportsDir(),'coverage');
  const verified=localFunds();
  guard(verified&&!verified.issues.length&&verified.spent===10&&verified.held===0,'缺少完整且已核账的 10 笔历史交易材料');
  const records:Reference[]=[];
  for(const file of ['2026-12-15/round7','2026-12-15/round8','2026-12-16/round13-card','2026-12-16/round13-phone']){
    const entries:Entry[]=readFileSync(join(root,file+'-funds.jsonl'),'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s));
    for(const e of entries.filter(x=>x.phase==='settled')){
      const confirm=entries.find(x=>x.key===e.key&&x.phase==='confirmed');
      guard(confirm&&e.cents===1&&/^(CASE-100|CASE-109|(?:CASE|RETURN)-(?:122|132))$/.test(e.key),'既有支付记录缺少已确认的对应交易');
      const card=['CASE-100','CASE-109'].includes(e.key);
      const incoming=e.key==='CASE-100'||e.key.startsWith('RETURN-');
      guard(card||entries.some(x=>x.phase==='reconciled'&&x.key===e.key),'转账缺少两端结算凭证');
      const from=Date.parse(confirm.at)+8*3600000;
      const to=Date.parse(e.at)+8*3600000;
      guard(to>=from&&to-from<5*60000,'历史台账时间窗口不明确');
      records.push({from,to,amount:e.cents,direction:incoming?'收入':'支出',
        kind:card?(incoming?'充钱包-':'转银行卡-'):(incoming?'转钱包-来自':'转钱包-')});
    }
  }
  guard(records.length===10,'独立台账条数与历史核账结果不符');
  return records.sort((a,b)=>b.from-a.from);
}
export function matches(row:Tx,ref:Reference){
  const start=Date.parse(row.minute.replace(' ','T')+':00Z');
  return row.amount===ref.amount&&row.title.startsWith(ref.kind)&&row.direction===ref.direction&&
    start+59999>=ref.from&&start<=ref.to;
}
export function sameBook(rows:Tx[],references:Reference[]){
  return rows.length===references.length&&rows.length>0&&references.every((ref,i)=>matches(rows[i],ref)&&
    rows.filter(r=>matches(r,ref)).length===1);
}

// 第六批创建的匿名钱包是三次往返的另一端。付款钱包按台账样本绑定，
// 不能根据“当前只有一个绑卡钱包”推断。仅复用已完成双端核账的转钱包记录。
export function dedicatedWallets(accounts:DataItem[]){
  const owners=accounts.filter(a=>a.id===nameAccount&&sampleFor(a)&&a.fields.walletLevel==='四类'&&a.fields.walletState==='正常');
  const peers=accounts.filter(a=>sampleFor(a)==='SIT-344C8697C34C'&&a.fields.walletLevel==='二类');
  guard(owners.length===1&&peers.length===1,'缺少唯一、已核实的第六批专用钱包或原付款钱包');
  const [owner]=owners,[peer]=peers;
  guard(owner.fields.phone!==peer.fields.phone&&owner.fields.walletId!==peer.fields.walletId,
    '专用钱包和原付款钱包不能为同一对象');
  return {owner,peer};
}
export function dedicatedBook(book:Reference[]){
  const records=book.filter(r=>r.kind==='转钱包-'||r.kind==='转钱包-来自').map(r=>{
    const income=r.direction==='支出';
    return {...r,direction:income?'收入':'支出',kind:income?'转钱包-来自':'转钱包-转给'};
  });
  guard(records.length===6&&records.every((r,i)=>r.amount===1&&r.direction===(i%2?'收入':'支出')&&
    r.from<=r.to&&(!i||r.to<records[i-1].from)),'专用钱包独立台账缺少三组有序、等额的往返记录');
  return records;
}
export function checkDedicatedRows(rows:Tx[],book:Reference[],creditsOnly:boolean){
  const expected=creditsOnly?book.filter(r=>r.direction==='收入'):book;
  guard(expected.length===(creditsOnly?3:6),'专用样本的独立交易基准不完整');
  guard(rows.length<=expected.length,'专用样本出现额外流水，需独立复核，不自动补账');
  check(sameBook(rows,expected),'专用钱包流水与独立台账的笔数、类型、时间、方向或金额不符');
  // 自建钱包初始余额为零，每笔收入一分后原路转回。收款列表单独检查入账后余额。
  check(rows.every(r=>r.balance===(r.direction==='收入'?1:0)),'专用钱包逐笔余额与三组往返记录不符');
}
export function checkDedicatedPayer(labels:string[],walletId:string,time:string,ref:Reference){
  const label='付款钱包编号';
  const value=(labels[labels.indexOf(label)+1]||'').replace('8个星号','********');
  const masked=walletId.slice(0,4)+'********'+walletId.slice(-4);
  check(/^\d{16}$/.test(walletId)&&labels.filter(t=>t===label).length===1&&(value===walletId||value===masked),
    '所选入账的付款钱包编号与独立台账不符');
  const at=Date.parse(time.slice(0,10)+'T'+time.slice(10)+'Z');
  check(ref.direction==='收入'&&at>=ref.from&&at<=ref.to,'所选入账详情时间不在独立支付确认与结算之间');
}
