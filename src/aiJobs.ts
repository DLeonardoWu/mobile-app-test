import {randomUUID} from 'node:crypto';
import {fork} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {compile,requireDesk,analyze,DeskError,capabilities,example,type Recipe} from './aiPlan.ts';
import {reportsDir,loadRun} from './record.ts';
import {identity} from './teamGit.ts';
import type {StudioModel} from './aiModel.ts';

type Ticket={version:string;hash:string;recipe:Recipe;expires:number;member:string;engine:string};
const tickets=new Map<string,Ticket>();
const dir=(sub:string)=>join(reportsDir(),'studio',sub);
type Job={version:string;id:string;member:string;created:string;engine:string;hash:string;recipe:Recipe;caseId:string;title:string;
  count:number;status:'running'|'pass'|'fail'|'blocked';feedback:string;step?:number;runId?:string;candidate?:boolean;pid?:number};
const path=(id:string)=>join(dir('jobs'),id+'.json');
function save(file:string,value:unknown){
  const tmp=file+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,JSON.stringify(value,null,2));
  renameSync(tmp,file);
}
export function saveJob(job:Job){save(path(job.id),job);}
export function jobById(id:string):Job{
  requireDesk(/^job-\d{13}-[a-f0-9-]{36}$/.test(id)&&existsSync(path(id)),'任务不存在');
  const job:Job=JSON.parse(readFileSync(path(id),'utf8'));
  if(job.status==='running'&&job.pid){
    try{process.kill(job.pid,0);}
    catch{job.status='blocked';job.feedback='执行进程已中断，请核对设备和团队占用后重新质检。';}
  }
  return job;
}
export function persistCandidate(job:Job){
  const built=compile(job.recipe);
  const detail=job.runId&&loadRun(job.runId);
  requireDesk(job.status==='pass'&&built.hash===job.hash&&built.preview.knowledge.version===job.version&&detail&&detail.meta.result==='pass'&&detail.meta.caseId===built.id&&
    detail.steps.length===built.plan.steps.length&&detail.steps.every(s=>s.status==='pass'&&s.assertions?.length&&s.assertions.every(a=>a.ok)),
    '报告不完整或路径已变化，本次未保存候选');
  mkdirSync(dir('candidates'),{recursive:true});
  save(join(dir('candidates'),built.id+'.json'),{id:built.id,hash:job.hash,recipe:job.recipe,runId:job.runId,
    created:job.created,flow:built.plan.flow});
  job.candidate=true;
}
function files(sub:string,pattern:RegExp){
  return existsSync(dir(sub))?readdirSync(dir(sub)).filter(x=>pattern.test(x)).sort().reverse():[];
}
export async function studio(model:StudioModel){
  const jobs=files('jobs',/^job-\d{13}-[a-f0-9-]{36}\.json$/).slice(0,40).map(x=>jobById(x.slice(0,-5)));
  const candidates=files('candidates',/^AI-[A-F0-9]{14}\.json$/).map(x=>{
    const {id,recipe,runId,created,flow}=JSON.parse(readFileSync(join(dir('candidates'),x),'utf8'));
    return {id,recipe,runId,created,title:flow.title};
  }).sort((a,b)=>b.created.localeCompare(a.created));
  const provider=await model.describe();
  return {me:identity(),example,jobs,candidates,model:provider.model,provider,options:capabilities.map(([id,title])=>({id,title}))};
}
export async function checkAI(body:Record<string,unknown>,model:StudioModel){
  const me=identity();
  requireDesk(me.write,'只读成员无法试跑');
  let result;
  if(body.spec!==undefined){
    const {preview}=compile(body.spec as Recipe);
    requireDesk(body.caseId===preview.id,'检查项或路径与源版本不匹配，需要重新质检');
    result={ready:true,engine:'已登记检查项',...preview};
  }else{
    try{result=await analyze(body.text,String(body.level),model,body.revision);}
    catch(e){if(e instanceof DeskError)return {ready:false,issues:[e.message],example}; throw e;}
    if(!result.ready)return result;
  }
  for(const [k,v]of tickets)if(v.expires<Date.now())tickets.delete(k);
  requireDesk(tickets.size<200,'未执行计划过多，稍后重试');
  const ticket=randomUUID();
  tickets.set(ticket,{version:result.knowledge.version,hash:result.hash,recipe:result.recipe,expires:Date.now()+600000,member:me.name,engine:result.engine});
  return {...result,ticket};
}
let active='';
export function startAI(body:Record<string,unknown>){
  const ticket=String(body.ticket),t=tickets.get(ticket),me=identity();
  requireDesk(t&&t.expires>Date.now()&&me.write&&t.member===me.name&&body.confirm===true,'请先完成质检，确认本机已打开 SIT 首页。计划十分钟内有效且只能执行一次。');
  requireDesk(!active,'本机还有正在执行的自主试跑');
  const {hash,id:caseId,preview}=compile(t.recipe);
  requireDesk(hash===t.hash&&preview.knowledge.version===t.version,'资产已更新，请重新质检');
  tickets.delete(ticket);
  const job:Job={version:t.version,id:'job-'+Date.now()+'-'+randomUUID(),hash,member:t.member,recipe:t.recipe,engine:t.engine,
    caseId,title:preview.title!,count:preview.steps.length,status:'running',feedback:'正在检查设备及钱包条件',created:new Date().toISOString()};
  mkdirSync(dir('jobs'),{recursive:true});
  const child=fork(new URL('./aiWorker.ts',import.meta.url),[],{execArgv:['--experimental-strip-types'],silent:true});
  active=job.id;
  child.stdout?.resume();child.stderr?.resume();
  const end=()=>{
    if(active!==job.id)return;
    active='';
    if(!existsSync(path(job.id)))return;
    const last:Job=JSON.parse(readFileSync(path(job.id),'utf8'));
    if(last.status==='running')saveJob({...last,status:'blocked',feedback:'进程异常退出，请核对设备现场，未自动重试。'});
  };
  child.once('error',end);child.once('exit',end);
  try{job.pid=child.pid;saveJob(job);child.send(job.id);}
  catch(e){child.kill();throw e;}
  return job;
}
