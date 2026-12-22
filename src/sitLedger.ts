// 本轮隔离 SIT 的本地资金台账。只读，不向设备提交交易。
import { readFileSync,readdirSync,existsSync } from 'node:fs';
import { join } from 'node:path';
import { reportsDir } from './record.ts';

type Event = {key:string;phase:string;cents:number;at:string;[key:string]:unknown};
export function reconcileFunds(files:Map<string,Event[]>) {
  const cap=10;
  let spent=0, held=0, cleared=0, matched=0, saved=0;
  const signed = new Map<string,number>();
  const entries:{id:string;state:string}[]=[];
  const issues = new Set<string>();
  for(const [file,events] of files){
    const byKey=new Map<string,Event[]>();
    for(const e of events){
      if(!e||!/^(?:CASE|RETURN)-\d{3}$/.test(e.key)||e.cents!==1||!Number.isFinite(Date.parse(e.at))) {
        issues.add('单笔金额、编号或时间异常');continue;
      }
      const group=byKey.get(e.key)??[];
      if(group.some(v=>v.phase===e.phase)||group.length&&Date.parse(group.at(-1)!.at)>Date.parse(e.at))issues.add('事件重复或时间逆序');
      group.push(e);byKey.set(e.key,group);
    }
    if(!byKey.size)issues.add('存在空台账');
    const pair=file.endsWith('/round13-card-funds.jsonl')?['CASE-100','CASE-109']:
      file.endsWith('/round13-phone-funds.jsonl')?['CASE-122','RETURN-122']:undefined;
    if (pair) {
      if ([...byKey.keys()].join(',')!==pair.join(',')) issues.add('本轮往返尚未闭合');
      if (new Set(events.map(e=>e?.batchId)).size!==1 || typeof events[0]?.batchId!=='string'||
          !/^batch-\d{13}-[a-f0-9]{8}$/.test(events[0].batchId)) issues.add('资金批次标识不一致');
      const phases=pair[0]==='CASE-100'?['reserve','confirmed','settled']:['reserve','confirmed','settled','reconciled'];
      const expected=pair.flatMap(id=>phases.map(phase=>id+'/'+phase));
      if(expected.length!==events.length||events.some((e,i)=>e?.key+'/'+e?.phase!==expected[i]||
          i>0&&Date.parse(e?.at)<Date.parse(events[i-1]?.at)))issues.add('往返顺序或阶段不完整');
    }
    for(const [id,g] of byKey){
      const phases=g.map(e=>e.phase).join(',');
      let state='待核账';
      if(phases==='reserve,noDebit,blocked' && g[1].noNewRecord===true && g[1].originalBalance===true && g[2].actualCents===0) {
        cleared++;state='未扣款';
      } else if(['reserve,confirmed,settled','reserve,confirmed,settled,reconciled'].includes(phases)){
        spent++;
        const proof=g[3];
        const settled=g[2];
        const delta=settled.balanceDeltaCents;
        if (delta !== (id==='CASE-100'?1:-1) || (id==='CASE-109'||id.startsWith('RETURN-')) && settled.originalBalance!==true) {
          issues.add('付款方向、余额变化或恢复证据与金额不符');
        }
        if (typeof delta==='number') signed.set(id,delta);
        if(pair&&id==='RETURN-122'&&settled.originalBalance!==true)issues.add('回转余额未复原');
        if (settled.localTemplateSaved===true) saved++;
        if (!proof && ['CASE-100','CASE-109'].includes(id)) state='钱包端已结算';
        else if (proof?.receiverDeltaCents===1&&(id.startsWith('RETURN-')
          ?proof.originalBalance===true&&proof.receiptMatched===true
          :proof.bothSerialsMatch===true&&proof.bothMemosMatch===true)) {
          state='双方已核对';matched++;
        } else issues.add('已结算记录缺少一致的收付款证据');
      } else {
        held++;issues.add('存在未确认的交易或缺失阶段');
      }
      entries.push({id,state});
    }
    if (/round[789]-funds\.jsonl$/.test(file)) {
      const expected=file.endsWith('round7-funds.jsonl')?['CASE-100','CASE-109','CASE-122','RETURN-122']:
        file.endsWith('round8-funds.jsonl')?['CASE-132','RETURN-132']:['CASE-133'];
      if(expected.some(k=>!byKey.has(k)))issues.add('历史台账交易不完整');
    }
  }
  for(const name of ['round7','round8','round9']){
    if(![...files.keys()].some(f=>f.endsWith('/'+name+'-funds.jsonl')))issues.add('缺少历史台账');
  }
  if ((signed.get('CASE-100')??0)+(signed.get('CASE-109')??0)!==0) issues.add('充钱包与回存未配平');
  for(const [id,delta] of signed){
    const entry=/^CASE-(122|132)$/.exec(id);
    if (entry&&signed.get('RETURN-'+entry[1])!==delta) issues.add('缺少对应的同额回转');
  }
  if (spent+held>cap)issues.add('超过本轮额度');
  return {cap,spent,held,cleared,matched,saved,remaining:issues.size?null:cap-spent-held,issues:[...issues],entries};
}

function evidence(root:string) {
  const file=join(root,'sit-evidence.json');
  if (!existsSync(file)) return null;
  try {
    const item=JSON.parse(readFileSync(file,'utf8'));
    if (item.amount!=='0.01'||item.readback!==true||item.submitted!==false||item.unchanged!==true) return null;
    return {at:new Date(item.time).toISOString(),media:item.media?.state==='matched'};
  } catch { return null; }
}
export function localFunds(activeBook?:string) {
  const root=join(reportsDir(),'coverage');
  if(!existsSync(root))return null;
  const files=new Map<string,Event[]>();
  try {
    for (const day of readdirSync(root).filter(n=>/^\d{4}-\d{2}-\d{2}$/.test(n))) {
      for(const name of readdirSync(join(root,day)).filter(n=>/^[\w-]+-funds\.jsonl$/.test(n))){
        if(activeBook===join(root,day,name))continue;
        const lines=readFileSync(join(root,day,name),'utf8').split(/\r?\n/).filter(s=>s.trim());
        files.set(day+'/'+name,lines.map(s=>JSON.parse(s)));
      }
    }
    return files.size ? {...reconcileFunds(files),evidence:evidence(root)} : null;
  } catch {
    return {...reconcileFunds(new Map()),issues:['台账无法读取，请核对本地文件']};
  }
}
