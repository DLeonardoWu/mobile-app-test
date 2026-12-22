// 此次授权只覆盖两个固定往返。网关在进入支付确认前占用额度，未知结果保持占用。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { reportsDir } from './record.ts';
import { localFunds } from './sitLedger.ts';
import { pendingRestore } from './sitPlan.ts';
import { guard } from './sitDevice.ts';

export type Pair = 'card' | 'phone';
export const legs = {card:['CASE-100','CASE-109'],phone:['CASE-122','RETURN-122']} as const;
type Phase = 'reserve'|'confirmed'|'settled'|'reconciled';
type Proof = {balanceDeltaCents?:number; originalBalance?:boolean; receiverDeltaCents?:number;
  bothSerialsMatch?:boolean; bothMemosMatch?:boolean; receiptMatched?:boolean; localTemplateSaved?:boolean;};
type Event = {key:string;phase:Phase;cents:1;at:string;batchId:string} & Proof;
const root=()=>join(reportsDir(),'coverage','2026-12-16');
const book=(group:Pair)=>join(root(),'round13-'+group+'-funds.jsonl');

export function recordedLeg(key:'CASE-122'|'RETURN-122'):Event[] {
  const id=registeredBatch('phone');
  guard(id,'缺少本机已核实的手机号往返批次');
  const events:Event[]=readFileSync(book('phone'),'utf8').trim().split(/\r?\n/).map(l=>JSON.parse(l));
  guard(events.every(e=>e.batchId===id),'历史手机号往返批次不一致');
  return events.filter(e=>e.key===key);
}

export function registeredBatch(group:Pair) {
  try {
    const e=JSON.parse(readFileSync(book(group),'utf8').split('\n')[0]);
    if(typeof e.batchId==='string'&&/^batch-\d{13}-[a-f0-9]{8}$/.test(e.batchId))return e.batchId;
  }catch { /* 未登记或台账无法读取，不能关联历史 */ }
}

export function pairBlock(group:Pair):string|undefined {
  if (existsSync(pendingRestore())) return '上次设备状态恢复未核实';
  const summary=localFunds();
  if (!summary||summary.remaining===null||summary.issues.length||summary.held) return '历史台账不全或有未决交易，请先核账';
  if (summary.remaining<2) return '往返共需 0.02 元，本轮额度不足';
  if (existsSync(book(group))) return '本轮该组已登记，禁止重复扣款';
  if (![6,8].includes(summary.spent)) return '本地授权基线不符';
}

// 仅允许当前设备锁下、同一批次、同一方向的下一事件。首条排他创建，追加前核对完整历史。
export class PairBook {
  group:Pair;
  batchId:string;
  history:Event[]=[];
  constructor(group:Pair,batchId:string) {
    guard(['card','phone'].includes(group)&&/^batch-\d{13}-[a-f0-9]{8}$/.test(batchId),'无效的资金批次');
    this.group=group;this.batchId=batchId;
  }
  checkNext(key:string,phase:Phase) {
    const expected = this.group==='card' ? ['reserve','confirmed','settled'] : ['reserve','confirmed','settled','reconciled'];
    const seq=this.history.length;
    guard(legs[this.group][Math.floor(seq/expected.length)]===key && expected[seq%expected.length]===phase,'操作顺序或笔数超出本轮范围');
    const file=book(this.group);
    if(!seq){
      const reason=pairBlock(this.group);
      guard(!reason,reason??'资金预检失败');
    }else{
      guard(readFileSync(file,'utf8')===this.history.map(e=>JSON.stringify(e)+'\n').join(''),'台账已变化，停止交易');
      // 本文件已逐字核对。其余台账仍必须独立结清，且可承担整个往返。
      const state=localFunds(file);
      guard(state && state.remaining!==null && state.remaining>=2 && [6,8].includes(state.spent)
        && !state.issues.length&&!state.held,'其他台账发生变化或可用额度不足');
    }
  }
  record(key:string,phase:Phase,proof:Proof={}) {
    this.checkNext(key,phase);
    if(phase==='settled')guard(proof.balanceDeltaCents===(key==='CASE-100'?1:-1)
      &&(key!=='CASE-109'||proof.originalBalance),'缺少钱包端余额核查');
    if(phase==='reconciled')guard(proof.receiverDeltaCents===1&&
      (key==='CASE-122'?proof.bothSerialsMatch&&proof.bothMemosMatch:proof.originalBalance&&proof.receiptMatched),
      '收付双方未完成核对');
    const event:Event={...proof,key,phase,cents:1,at:new Date().toISOString(),batchId:this.batchId};
    mkdirSync(root(),{recursive:true});
    writeFileSync(book(this.group),JSON.stringify(event)+'\n',{encoding:'utf8',flag:this.history.length?'a':'wx',mode:0o600,flush:true});
    this.history.push(event);
  }
}
