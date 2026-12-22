import {isB01} from './b01.ts';
import type {CaseRow} from './panel.ts';
import {planReplay} from './replay.ts';
import {readBatch} from './readBatch.ts';

// 仅用于选择换机验证样本。执行仍走各自的设备检查、钱包检查和审批流程。
function deviceMode(row:CaseRow){
  if(row.fundGroup)return 'funds';
  if(row.sitEffect)return 'sit';
  if(isB01(row.app,row.id))return 'audit';
  if(row.manualChecks)return 'manual';
  if(!row.singleWeb||row.replayErrors.length)return 'other';
  try{
    const plan=planReplay(row.app,row.id);
    if(plan.ok&&plan.steps.length&&plan.steps.every(s=>!s.input&&!s.action&&s.actions?.length&&
      s.actions.every(a=>['tap','wait','back','swipe','scrollUntil','dismiss'].includes(a.type)))){
      return 'navigation';
    }
  }catch{ /* 无法解析的流程不列为换机试跑候选 */ }
  return 'other';
}

export function deviceCases(rows:CaseRow[]){
  return readBatch(()=>rows.map(row=>({id:row.id,title:row.title,mode:deviceMode(row)})));
}
