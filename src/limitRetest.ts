import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {reportsDir} from './record.ts';
import {posTarget} from './knowledge.ts';
import {posCents} from './b08Plan.ts';
import {liveLedger} from './b04Plan.ts';
import {scanTrial} from './b12Plan.ts';

// 仅开放已登记的复测场景。每次确认绑定上一笔已核账的运行号，旧页面、重复请求不能授权下一笔。
export const repeatLimit=(id:string)=>/^CASE-0(2[4-7]|61)$/.test(id);
export function limitRound(id:string){
  const dir=join(reportsDir(),liveLedger(id));
  let name=id,previous='',checked='',payer='';
  // 每笔授权只指向上一笔已核账的运行号。首笔允许历史零余额失败单，后续换用单卡余额不足的钱包。
  if(id==='CASE-144'){
    const used=new Set<string>();
    try{
      while(existsSync(join(dir,name+'.json'))||existsSync(join(dir,name+'-checked.json'))){
        const file=join(dir,name+'-checked.json');
        const a=JSON.parse(readFileSync(join(dir,name+'.json'),'utf8'));
        const b=JSON.parse(readFileSync(file,'utf8'));
        const legacy=!previous&&b.before===0;
        const failed=b.failed===true&&b.after===b.before&&!b.bankProof&&b.bankCents===undefined&&
          b.outcome==='支付失败，钱包余额及末笔流水未变'&&/^run-\d+-\d+-\d+$/.test(b.supplement);
        const paid=!legacy&&!b.failed&&b.after===0&&b.bankCents===100-b.before&&
          /^[a-f0-9]{64}$/.test(b.bankProof)&&b.proof!==b.bankProof;
        if(![a,b].every(r=>r.id===id&&r.cents===100&&!r.negative&&r.payer===b.payer&&r.before===b.before&&
          r.runId===b.runId)||!Number.isSafeInteger(b.before)||(!legacy&&b.before<1)||b.before>=100||
          !/^[a-f0-9]{64}$/.test(b.payer)||payer&&payer!==b.payer||!/^run-\d+-\d+-\d+$/.test(b.runId)||used.has(b.runId)||
          !b.checkedAt||!/^[a-f0-9]{64}$/.test(b.proof)||(!failed&&!paid))throw Error();
        if(!legacy)payer=b.payer;
        used.add(b.runId);previous=b.runId;checked=file;name=id+'.after-'+previous;
      }
      return {name,previous,checked,payer,blocked:false};
    }catch{return {name,previous,checked,payer,blocked:true}}
  }
  const seen=new Set<string>();
  const pos=posCents(id);
  const centTrial=id==='CASE-035'||id==='CASE-134'||id==='CASE-136'||scanTrial(id);
  const packet=['CASE-141','CASE-145','CASE-151'].includes(id);
  if(repeatLimit(id)||pos||centTrial||packet){
    try{
      while(existsSync(join(dir,name+'.json'))||existsSync(join(dir,name+'-checked.json'))){
        const path=join(dir,name+'-checked.json');
        const a=JSON.parse(readFileSync(join(dir,name+'.json'),'utf8'));
        const b=JSON.parse(readFileSync(path,'utf8'));
        const legacy=id==='CASE-061'&&!previous&&b.cents===101;
        const expected=pos??(packet?100:centTrial?1:id==='CASE-025'?99:id==='CASE-026'||id==='CASE-061'&&!legacy?100:101);
        if((centTrial||packet)&&(b.before<expected||b.after<0))throw Error();
        // 031 旧单是足额钱包转账。零余额 POS 单须另有补足凭证，且收支两笔凭证不同。
        const funded=id==='CASE-031'&&b.before===0;
        const declined=funded&&b.failed===true&&b.after===0&&!b.bankProof&&b.outcome==='支付失败，钱包余额及末笔流水未变'&&/^run-\d+-\d+-\d+$/.test(b.supplement);
        if(funded&&!declined&&(!/^[a-f0-9]{64}$/.test(b.bankProof)||b.bankProof===b.proof||b.after!==0))throw Error();
        if(id==='CASE-031'&&!funded&&(previous||b.before<1||b.bankProof))throw Error();
        if(a.id!==id||b.id!==id||a.runId!==b.runId||!/^run-\d+-\d+-\d+$/.test(b.runId)||seen.has(b.runId)||
          a.payer!==b.payer||!(/^[a-f0-9]{64}$/.test(b.payer))||payer&&payer!==b.payer||b.failed&&!declined||b.negative||
          a.cents!==expected||b.cents!==expected||a.before!==b.before||!Number.isSafeInteger(b.before)||!Number.isSafeInteger(b.after)||
          !!b.limited!==(id==='CASE-024'||legacy)||b.before-b.after!==((b.limited||funded)?0:expected)||
          !/^[a-f0-9]{64}$/.test(b.proof)||!b.checkedAt)throw Error();
        previous=b.runId;seen.add(previous);payer=b.payer;checked=path;name=id+'.after-'+previous;
      }
    }catch{return {name,previous,checked,payer,blocked:true};}
  }
  return {name,previous,checked,payer,blocked:false};
}
export function businessToken(id:string){
  const {previous,blocked}=limitRound(id);
  if(blocked)return '';
  let token=id;
  if(posCents(id)){
    const pos=posTarget();
    if(pos?.environment!=='sit')return '';
    token+='-pos-'+pos.version;
  }
  return previous?token+'@'+previous:token;
}
