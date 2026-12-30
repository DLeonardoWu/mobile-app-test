import {reviewGroups} from './caseDisposition.ts';
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {reviewPlan} from './reviewPlan.ts';
import {loadRun,reportsDir} from './record.ts';

type Mark='checked'|'followup';
const validIds=new Set(reviewPlan.batches.flatMap(b=>b.ids));
const file=()=>join(reportsDir(),'review-progress',reviewPlan.baseline+'.json');
const valid=(v:unknown):v is Mark=>v==='checked'||v==='followup';

function readMarks():Record<string,Mark>{
  if(!existsSync(file()))return {};
  const marks=JSON.parse(readFileSync(file(),'utf8'));
  if(!marks||typeof marks!=='object'||Array.isArray(marks)||
     Object.entries(marks).some(([k,v])=>!validIds.has(k)||!valid(v)))throw Error('人工核对记录格式异常');
  return marks;
}

export function reviewProgress(){
  const manual=readMarks();
  const reviewed=reviewGroups.filter(b=>/^B\d{2}$/.test(b.id)&&b.ids.every(id=>manual[id]==='checked')).map(b=>b.id);
  // 单独的 POS 试付仅说明渠道可用，不计入任一用例的回放、补核或人工进度。
  const probeId='run-1798444833303-18312-1';
  const probe=loadRun(probeId)?.meta;
  const posProbe=probe?.runId===probeId&&probe.source==='manual'&&probe.result==='pass'?probeId:undefined;
  return {...reviewPlan,groups:reviewGroups,manual,reviewed,posProbe};
}

// 手动登记仅更新本机清单。旧页面不能覆盖同一条已变更的状态。
export function markReview(body:Record<string,unknown>){
  const {id,status,previous,baseline}=body;
  if(baseline!==reviewPlan.baseline||typeof id!=='string'||!validIds.has(id)||
     (status!=='pending'&&!valid(status)))return {error:'请核对脚本编号、基线和人工核对状态'};
  const marks=readMarks();
  if((marks[id]??'pending')!==previous)return {error:'此条进度已变化，请刷新页面后再登记'};
  if(status==='pending')delete marks[id];
  else marks[id]=status;
  mkdirSync(join(reportsDir(),'review-progress'),{recursive:true});
  const tmp=file()+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(tmp,JSON.stringify(marks,null,2),{flag:'wx',flush:true});
    renameSync(tmp,file());
  }finally{rmSync(tmp,{force:true});}
  return reviewProgress();
}
