import {randomUUID} from 'node:crypto';
import {compile,digest,recipe,requireDesk,titleFor,type Recipe} from './aiPlan.ts';
import {askLocal,modelName} from './localModel.ts';
import {identity,pull,shared,transact} from './teamGit.ts';
import {listData,type DataItem} from './data.ts';
import {sectionApp} from './sections.ts';
import {loadRun,type CheckRecord} from './record.ts';
import {listRuns,blockerGroup,failureGroup} from './caseReports.ts';

const stamp=()=>({by:identity().name,at:new Date().toISOString()});
type Stamp=ReturnType<typeof stamp>;
type Revision=Stamp&{rev:number;spec:Recipe;caseId:string};
type Task={key:string;versions:Revision[];owner?:string};
type Review=Stamp&{id:string;key:string;base:number;target:number;proposed:Recipe;caseId:string;
  advice?:{pick:'current'|'proposed';reason:string;model:string};
  resolved?:Stamp&{pick:string}};
type State={schema:1;tasks:Task[];reviews:Review[];reports:ReturnType<typeof report>[];lock?:Stamp&{token:string}};
const initial=():State=>({schema:1,tasks:[],reviews:[],reports:[]});
export const sampleId=(id:string)=>'SIT-'+digest(['team-data',id]).slice(0,12).toUpperCase();
export function sampleFor(a:DataItem){
  return a.app===sectionApp&&a.env==='sit'&&a.kind==='account'&&a.verified&&!a.skip&&a.fields.bank==='浙商银行'
    &&/^\d{16}$/.test(a.fields.walletId)&&/^1\d{10}$/.test(a.fields.phone)&&['二类','四类'].includes(a.fields.walletLevel)?sampleId(a.id):undefined;
}
function samples(){
  return listData({app:sectionApp,env:'sit',kind:'account'}).filter(sampleFor)
    .map(a=>({id:sampleId(a.id),level:a.fields.walletLevel}));
}
const runPattern=/^run-\d{13}-\d+-\d+$/;
const casePattern=/^(?:CASE-\d{1,4}[A-Z]?|AI-[A-F0-9]{14}|CHECK-[A-Z-]{2,40})$/;
function report(id:string){
  requireDesk(runPattern.test(id),'请选择带步骤的执行报告');
  const r=loadRun(id);
  requireDesk(r&&r.meta.runId===id&&r.meta.app===sectionApp&&r.meta.caseId&&casePattern.test(r.meta.caseId)
    &&['pass','fail','blocked'].includes(r.meta.result)&&r.steps.length===r.meta.steps&&r.meta.finishedAt,'报告未结束、缺失或不属于可共享的用例');
  const checks=(arr?:CheckRecord[])=>arr?.map(a=>({fact:/^[a-z_]{1,48}$/.test(a.fact)?a.fact:'other',ok:a.ok===true}))||[];
  return {...stamp(),runId:id,caseId:r.meta.caseId,result:r.meta.result,source:r.meta.source==='replay'?'replay':'manual',
    started:new Date(r.meta.startedAt).toISOString(),finished:new Date(r.meta.finishedAt).toISOString(),
    reason:r.meta.result==='blocked'?blockerGroup(r.meta.reason):r.meta.result==='fail'?failureGroup(r.meta.reason):'',
    checks:checks(r.meta.assertions),steps:r.steps.map((s,i)=>({seq:i+1,ms:Number(s.ms)||0,
      status:['pass','fail','blocked'].includes(s.status)?s.status:'unknown',shot:!!s.shot,checks:checks(s.assertions)}))};
}
function validate(s:State){
  requireDesk(s.schema===1&&Array.isArray(s.tasks)&&Array.isArray(s.reports)&&Array.isArray(s.reviews),'协作数据版本不兼容，请检查工作台版本');
}
function write<T>(op:string,fn:(s:State)=>T){
  return transact(initial,op,s=>{validate(s);return fn(s);});
}
function findTask(s:State,key:string){
  const t=s.tasks.find(x=>x.key===key);
  requireDesk(t,'任务不存在，请同步');
  return t;
}
function revision(t:Task,spec:Recipe){
  const built=compile(spec);
  const v={...stamp(),rev:t.versions.length+1,spec:built.preview.recipe,caseId:built.id};
  t.versions.push(v);
  return v;
}
export async function board(){
  const {state,head,offline}=await pull(initial);
  validate(state);
  const recent=listRuns().filter(r=>r.app===sectionApp&&runPattern.test(r.runId)&&casePattern.test(r.caseId||'')&&r.result!=='running')
    .sort((a,b)=>b.time.localeCompare(a.time)).slice(0,80)
    .map(({runId,caseId,result,time})=>({runId,caseId,result,time}));
  return {...state,me:identity(),samples:samples(),head,offline,recent};
}
function save(key:string,base:number,spec:Recipe){
  const proposed=recipe(spec);
  requireDesk(!proposed.label,'自定义文字断言只保存在本机，不能共享');
  requireDesk(!proposed.sample||samples().some(x=>x.id===proposed.sample&&x.level===proposed.level),'请匹配本机已登记样本及其钱包等级');
  const built=compile(proposed);
  requireDesk(/^[A-Z][A-Z0-9_-]{1,29}$/.test(key)&&(!/\d{6}/.test(key)||/^AI-[A-F0-9]{14}$/.test(key)),'任务代号需为 2 至 30 位大写英文、数字或短横线，请勿填写账号');
  return write('save',s=>{
    let t=s.tasks.find(t=>t.key===key);
    if(!t){requireDesk(base===0,'基础版本不存在'); t={key,versions:[]};s.tasks.push(t);}
    const current=t.versions.at(-1);
    requireDesk(Number.isInteger(base)&&base>=0&&base<=t.versions.length,'版本号无效');
    if(current?.caseId===built.id)return {version:current};
    if(current&&current.rev!==base){
      const ancestor=t.versions[base-1]?.spec;
      if(ancestor){
        const data=(r:Recipe)=>({level:r.level,sample:r.sample});
        const changed=(a:unknown,b:unknown)=>digest(a)!==digest(b);
        const overlap=(get:(r:Recipe)=>unknown)=>changed(get(current.spec),get(ancestor))&&changed(get(proposed),get(ancestor))&&changed(get(current.spec),get(proposed));
        if(!overlap(data)&&!overlap(r=>r.goals)){
          const merged=recipe({...changed(data(proposed),data(ancestor))?data(proposed):data(current.spec),
            goals:changed(proposed.goals,ancestor.goals)?proposed.goals:current.spec.goals,label:''});
          return {version:revision(t,merged),merged:true};
        }
      }
      const pending=s.reviews.find(x=>!x.resolved&&x.key===key&&x.target===current.rev&&x.caseId===built.id);
      if(pending)return {review:pending.id};
      const review:Review={...stamp(),id:randomUUID(),key,target:current.rev,base,proposed,caseId:built.id};
      s.reviews.push(review);
      return {review:review.id};
    }
    return {version:revision(t,proposed)};
  });
}
async function advise(id:string){
  const {state:s,offline}=await pull(initial);
  requireDesk(!offline&&identity().write,'离线或无评审请求权限');
  const review=s.reviews.find(r=>r.id===id&&!r.resolved);
  requireDesk(review,'评审已结束或不存在');
  const t=findTask(s,review.key);
  const evidence=(spec:Recipe,caseId:string)=>{
    const plan=compile(spec);
    const runs=s.reports.filter(r=>r.caseId===caseId&&r.source==='replay').sort((a,b)=>b.finished.localeCompare(a.finished));
    return {title:titleFor(spec),level:spec.level,fixedSample:!!spec.sample,checks:plan.preview.steps.map(s=>s.checks),
      matchesLocal:caseId===plan.id,latest:runs.slice(0,10).map(r=>r.result)};
  };
  const current=t.versions[review.target-1],base=t.versions[review.base-1];
  const result=await askLocal('对比两版只读回归。根据共同基础、预期覆盖、有效断言及最近回放结果选择质量更高的一版，缺证据注明风险，不能编造通过。返回 {"pick":"current"或"proposed","reason":"中文理由及需补验内容"}。',
    {base:base?evidence(base.spec,base.caseId):null,current:evidence(current.spec,current.caseId),proposed:evidence(review.proposed,review.caseId)}) as Review['advice'];
  requireDesk(result&&['current','proposed'].includes(result.pick)&&typeof result.reason==='string'&&result.reason.trim(),'本机模型未给出有效结论，请人工复核或重试');
  return write('advice',state=>{
    const item=state.reviews.find(x=>x.id===id&&!x.resolved);
    requireDesk(item&&item.target===findTask(state,item.key).versions.length,'评审已更新，请同步');
    item.advice={pick:result.pick,model:modelName(),reason:result.reason.slice(0,320).replace(/\d{6,}/g,'••••')};
    return {advice:item.advice};
  });
}
export async function changeTeam(body:Record<string,unknown>){
  const me=identity();
  requireDesk(me.write,'当前角色只允许查看');
  const {op,key,id}=body;
  if(op==='save')return save(String(key),Number(body.base),body.spec as Recipe);
  if(op==='advise')return advise(String(id));
  if(op==='publish'){
    const entry=report(String(id));
    return write('publish',s=>{
      const old=s.reports.find(x=>x.runId===entry.runId);
      if(old){
        requireDesk(digest({...old,by:'',at:''})===digest({...entry,by:'',at:''}),'同编号已有不同证据，已拒绝覆盖');
        return {duplicate:true};
      }
      s.reports.push(entry);return {published:true};
    });
  }
  return write('manage',s=>{
    if(op==='unlock'){
      requireDesk(me.role==='admin'&&s.lock&&s.lock.token===id&&body.confirm===true,'仅管理员核对现场后可以释放指定占用');
      delete s.lock;
    }else if(op==='resolve'){
      const r=s.reviews.find(r=>r.id===id&&!r.resolved);
      requireDesk(me.review&&r&&(body.pick==='current'||body.pick==='proposed'),'缺少复核权限或评审已结束');
      const t=findTask(s,r.key);
      requireDesk(body.pick==='current'||t.versions.length===r.target&&compile(r.proposed).id===r.caseId,'版本已变化，请保留当前并基于最新版本再提交');
      if(body.pick==='proposed')revision(t,r.proposed);
      r.resolved={...stamp(),pick:body.pick};
    }else{
      const t=findTask(s,String(key));
      if(op==='claim'){
        requireDesk(!t.owner||t.owner===me.name,'任务已由其他成员领取');
        t.owner=me.name;
      }else{
        requireDesk(op==='release'&&(t.owner===me.name||me.role==='admin'),'只能归还本人领取的任务');
        delete t.owner;
      }
    }
    return {ok:true};
  });
}
export async function withTeamLock<T>(fn:()=>Promise<T>){
  requireDesk(identity().write,'只读角色不能执行测试');
  if(!shared())return fn();
  const token=randomUUID();
  await write('reserve',s=>{
    if(s.lock?.token===token)return;
    requireDesk(!s.lock,'团队已有设备任务，等待释放或管理员核实现场');
    s.lock={...stamp(),token};
  });
  try{return await fn();}
  finally{
    await write('release',s=>{
      requireDesk(s.lock?.token===token,'团队占用已变化，请核对现场');
      delete s.lock;
    });
  }
}
