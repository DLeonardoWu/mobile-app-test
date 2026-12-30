import {reviewGroups} from './caseDisposition.ts';
import {createHash} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {loadFlow,type Assertion} from './assetlib.ts';
import {loadRun,runDir,reportsDir} from './record.ts';
import {attachmentIssue,isFallback,checkCapture} from './shotEvidence.ts';
import {reviewPlan} from './reviewPlan.ts';
import type {CaseRow} from './panel.ts';

// 内容一致可以来自相同静态页。仅用摘要检查文件归属和完整性，不凭相像的画面认定共用执行。
const expected=(a:Assertion)=>a.fact==='field_format'?a.value+' ('+a.format+')':a.value??a.id??'';
const checked=new Map<string,{version:string;digest:string}>();
function digest(dir:string,file:string){
  if(attachmentIssue(dir,file))return '';
  try{
    const path=join(dir,file),st=statSync(path);
    const version=[st.size,st.mtimeMs,st.ctimeMs,st.ino].join('/');
    const cached=checked.get(path);
    if(cached?.version===version)return cached.digest;
    const png=readFileSync(path);
    const digest=checkCapture(png)==='valid'?createHash('sha256').update(png).digest('hex'):'';
    if(checked.size>3000)checked.clear();
    checked.set(path,{version,digest});return digest;
  }catch{return '';}
}
export function reviewEvidence(runId:string,app:string,id:string){
  const run=loadRun(runId);
  if(!run||run.meta.runId!==runId||run.meta.caseId!==id||run.meta.app!==app)return;
  const {meta,steps}=run;
  const flow=loadFlow(app,id);
  if(!flow||flow.app!==app||flow.id!==id||!flow.intent_steps?.length)return;
  const plan=flow.intent_steps,dir=runDir(runId);
  const manual=meta.source!=='replay',original:number[]=[],missing:number[]=[],fallback:number[]=[],invalid:number[]=[],unmatched:number[]=[],failed:number[]=[];
  const files=new Set<string>();
  // 由全量核查生成。只标记相同执行编号且文件摘要仍然匹配的图片。
  let duplicates:Record<string,string[]>={};
  try{duplicates=JSON.parse(readFileSync(join(reportsDir(),'review-progress','same-images.json'),'utf8'))[runId]??{};}
  catch{/* 未生成全量核查时仍可单独检查报告 */}
  const same:number[]=[];
  let bound=0,next=0;
  for(const [i,p] of plan.entries()){
    const n=i+1,s=steps[next];
    if(manual||!s||s.seq!==next+1){unmatched.push(n);continue;}
    if(s.name!==p.intent){
      // 失败后会跳到恢复步骤。旧版有单步改名时，只排除变化的那一步。
      if(!plan.slice(i+1).some(later=>later.intent===s.name))next++;
      unmatched.push(n);continue;
    }
    next++;
    if(s.status!=='pass'||s.assertions?.some(a=>!a.ok)||p.assertions?.some(a=>
      !s.assertions?.some(x=>x.ok&&x.fact===a.fact&&x.value===expected(a))))failed.push(n);
    if(!s.shot){missing.push(n);continue;}
    const value=digest(dir,s.shot);
    const c=s.capture;
    if(!value||files.has(s.shot)||c&&(c.runId!==runId||c.caseId!==id||c.seq!==s.seq||c.digest!==value)){
      invalid.push(n);continue;
    }
    files.add(s.shot);
    if(isFallback(s)){fallback.push(n);continue;}
    original.push(n);if(c)bound++;
    if(Array.isArray(duplicates[value])&&duplicates[value].some(other=>other!==id))same.push(n);
  }
  const stepsComplete=!manual&&meta.result==='pass'&&!!meta.finishedAt&&meta.steps===plan.length&&
    steps.length===plan.length&&original.length===plan.length&&!failed.length&&
    !flow.assertions?.some(a=>!meta.assertions?.some(x=>x.ok&&x.fact===a.fact&&x.value===expected(a)));
  return {runId,caseId:id,manual,total:plan.length,original,missing,fallback,invalid,unmatched,failed,bound,same,stepsComplete,complete:stepsComplete&&!same.length};
}
export function groupEvidence(group:string,rows:CaseRow[]){
  const ids=reviewGroups.filter(b=>group==='B04-B07'?['B04','B05','B06','B07'].includes(b.id):b.id===group).flatMap(b=>b.ids);
  const refs:Record<string,{caseId?:string;runId:string}>=reviewPlan.reviewEvidence;
  const files=new Map(rows.map(c=>[c.id,c]));
  const results:Record<string,ReturnType<typeof reviewEvidence>>={};
  for(const id of ids){
    const source=refs[id]?.caseId||id,c=files.get(source);
    if(!c?.lastReplay||results[source])continue;
    try{results[source]=reviewEvidence(c.lastReplay.runId,c.app,source);}catch{/* 旧报告损坏时不可计为独立图齐 */}
  }
  return results;
}
