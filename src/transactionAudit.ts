// B01 的跨屏对账。金额均为分，时间按设备所在的东八区日历处理。
// 交易对象、卡号、凭证只在内存比较，错误消息及步骤证据不包含实际值。
import {periodFor} from './fields.ts';

export const compact=(s:string)=>s.replace(/\s/g,'').replace(/点(?=\d)/g,'.').replaceAll('（','(').replaceAll('）',')');
export function money(s:string){
  const raw=compact(s).replace(/,/g,'');
  if(!/^\d+(?:\.\d{1,2})?$/.test(raw))return NaN;
  return Math.round(Number(raw)*100);
}
export type Tx={title:string;direction:string;amount:number;balance:number;minute:string;day:number;key:string};
export function parseTx(label:string):Tx|undefined{
  const key=compact(label);
  const m=key.match(/^(.+?)(收入|支出)([\d,.]+)元(\d{4})年(\d{1,2})月(\d{1,2})日(\d\d):(\d\d)余额([\d,.]+)元$/);
  if(!m)return;
  const [,title,direction,value,y,month,d,h,min,after]=m;
  const day=Date.UTC(+y,+month-1,+d);
  const date=y+'-'+month.padStart(2,'0')+'-'+d.padStart(2,'0');
  const amount=money(value),balance=money(after);
  if(new Date(day).toISOString().slice(0,10)!==date||+h>23||+min>59||!Number.isSafeInteger(amount)||!Number.isSafeInteger(balance))return;
  return {title,direction,amount,balance,minute:date+' '+h+':'+min,day,key};
}
export const sameRows=(a:Tx[],b:Tx[])=>a.length===b.length&&a.every((r,i)=>r.key===b[i].key);
export function mergePage(rows:Tx[],next:Tx[]){
  // 连续两屏必须有唯一重叠。重复行或跳屏会导致无法判定完整性。
  const at=rows.findIndex(x=>x.key===next[0]?.key);
  if(at<0||!sameRows(rows.slice(at),next.slice(0,rows.length-at)))return;
  const all=rows.slice(0,at).concat(next);
  if(new Set(all.map(r=>r.key)).size!==all.length)return;
  return all;
}
export function balanceChain(rows:Tx[]){
  return rows.length>0&&rows.every((x,i)=>{
    const prev=rows[i+1];
    return !prev||x.minute>=prev.minute&&x.balance===prev.balance+(x.direction==='收入'?x.amount:-x.amount);
  });
}
export function selected(base:Tx[],filter:string,now:Date){
  if(filter==='充钱包')return base.filter(x=>x.title.startsWith('充钱包-'));
  const range=periodFor(filter,now);
  if(!range)return;
  return base.filter(x=>x.day>=range.start&&x.day<=range.end);
}
export function monthAmounts(texts:string[],heading:string){
  const labels=texts.map(compact).filter(Boolean);
  const headers=labels.filter(s=>s===heading||s===heading+',可切换日期'||s===heading+'，可切换日期');
  if(headers.length!==1)return;
  const start=labels.indexOf(headers[0]);
  const summary=labels.slice(start+1,start+3);
  const value=(kind:string)=>{
    const hit=summary.find(s=>s.startsWith(kind)&&s.endsWith('元'));
    return hit?money(hit.slice(2,-1)):NaN;
  };
  const income=value('收入'),expense=value('支出');
  if(Number.isFinite(income)&&Number.isFinite(expense))return {收入:income,支出:expense};
}
export function dateMatches(texts:string[],created:string){
  const expected=created.match(/^(\d{4})(\d\d)(\d\d)\d{6}$/);
  const dates=texts.map(compact).filter(x=>x.startsWith('钱包开通日期'));
  if(!expected||dates.length!==1)return false;
  const actual=dates[0].match(/^钱包开通日期[,，:：]?(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  return !!actual&&actual.slice(1).every((x,i)=>+x===+expected[i+1]);
}
export function readDetail(row:Tx,texts:string[],tail:string,receiverName='浙商银行钱包'){
  const labels=texts.map(compact).filter(Boolean);
  const one=(re:RegExp)=>{
    const hits=labels.filter(s=>re.test(s));
    return hits.length===1?hits[0]:'';
  };
  const after=(key:string)=>labels.filter(s=>s===key).length===1?labels[labels.indexOf(key)+1]:'';
  const time=after('交易时间')||'';
  const receipt=after('凭证号')||'';
  const amount=one(/^(收入|支出)[\d.,]+元$/);
  const balance=one(/^余额[\d.,]+元$/);
  const status=after('当前状态');
  if(!/^\d{4}-\d\d-\d\d(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)
    ||time.slice(0,10)!==row.minute.slice(0,10)||!/^\d{16,48}$/.test(receipt)
    ||!labels.includes(row.title)||!amount.startsWith(row.direction)||money(amount.slice(2,-1))!==row.amount
    ||money(balance.slice(2,-1))!==row.balance||!['交易成功','转钱包成功','充钱包成功'].includes(status))return;
  if(row.title.startsWith('转钱包-来自')){
    if(row.direction!=='收入'||!receiverName||after('收款钱包')!==receiverName+'('+tail+')'||!after('付款钱包')||!after('付款钱包编号'))return;
  }else if(row.title.startsWith('充钱包-')){
    if(row.direction!=='收入'||!/^充钱包-浙商银行\(\d{4}\)$/.test(row.title)||after('银行账户')!==row.title.slice(4))return;
  }else return;
  return {receipt,time,minuteEqual:time.slice(0,-3)===row.minute.replace(' ','')};
}
export function detailProof(row:Tx,texts:string[],tail:string){
  const proof=readDetail(row,texts,tail);
  return proof?.minuteEqual?proof:undefined;
}
export function feedbackMatches(texts:string[],tail:string){
  const labels=texts.map(compact),related=labels.filter(x=>x.startsWith('选择相关钱包'));
  return /^\d{4}$/.test(tail)&&related.length===1&&related[0]==='选择相关钱包浙商银行钱包'+tail&&
    labels.includes('问题反馈')&&labels.some(t=>t.startsWith('问题类别'))&&labels.includes('提交');
}
