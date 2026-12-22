// B01 原始计划不随报告更新。将计划、批次、执行和逐步留证交叉核实，任一缺失均不授予稳定结论。
const checks={
  'CASE-079':[1,2], 'CASE-089':[1,2,3], 'CASE-090':[1,2,3],
  'CASE-091':[1,3,6,7], 'CASE-092':[1,2,3,4,5], 'CASE-095':[1,2,3,4,5]
};
export function verifiedTrial(app,t,b,run,hasImage){
  const item=b?.items?.[0],meta=run?.meta,steps=run?.steps;
  const required=checks[t.id];
  if(!required||t.status!=='pass'||t.retries!==0||!t.batchId||!t.runId||
     b?.app!==app||b.batchId!==t.batchId||b.result!=='pass'||b.retryLimit!==0||b.items?.length!==1||
     item?.id!==t.id||item.status!=='pass'||item.retries!==0||item.runId!==t.runId||
     meta?.runId!==t.runId||meta.caseId!==t.id||meta.app!==app||meta.source!=='replay'||meta.batchId!==t.batchId||
     meta.result!=='pass'||meta.assertions?.some(a=>!a.ok)||!steps?.length||meta.steps!==steps.length||
     item.stepCount!==steps.length||steps.length!==required.at(-1)||b.finishedAt!==t.finished)return false;
  const times=[t.started,b.startedAt,meta.startedAt,meta.finishedAt,b.finishedAt].map(Date.parse);
  if(!times.every((v,i)=>Number.isFinite(v)&&(!i||v>=times[i-1])))return false;
  return steps.every((s,i)=>{
    if(s.seq!==i+1||s.status!=='pass'||s.assertions?.some(a=>!a.ok))return false;
    if(required.includes(s.seq)&&!s.assertions?.some(a=>a.fact==='business_check'&&a.ok&&
      (s.seq!==steps.length||a.value==='原浙商银行钱包及余额已核对')))return false;
    if(s.shot)return hasImage(t.runId,s.shot);
    return s.shotReason==='敏感页面，已跳过截图'&&
      (t.id==='CASE-089'&&s.seq===2||t.id==='CASE-095'&&s.seq===3);
  });
}
export function fivePasses(plan,id,verify){
  if(!plan.finished||!plan.stable?.includes(id)||!plan.ids.includes(id)||plan.rounds.length!==5)return false;
  const attempts=plan.rounds.map(r=>r[plan.ids.indexOf(id)]);
  return attempts.every((t,i)=>t?.id===id&&t.round===i+1&&t.window===(i<2?1:2)&&
    t.status==='pass'&&t.retries===0&&Date.parse(t.started)>=Date.parse(i?attempts[i-1].finished:plan.created)&&
    Date.parse(t.finished)<=Date.parse(plan.finished)&&verify(t))&&
    new Set(attempts.map(t=>t.runId)).size===5&&new Set(attempts.map(t=>t.batchId)).size===5&&
    Date.parse(attempts[4].started)-Date.parse(attempts[0].started)>=30*60000;
}
