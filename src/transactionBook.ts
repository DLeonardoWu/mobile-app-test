import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {reportsDir} from './record.ts';
import {localFunds} from './sitLedger.ts';
import {guard} from './sitDevice.ts';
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
