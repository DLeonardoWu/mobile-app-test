import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parse,parseDocument} from 'yaml';
import {assetsDir,listPages,loadFlow,loadIssues,resolveIntent,withLock,writeAsset,type FlowAsset} from './assetlib.ts';
import {readBatch,readOnce} from './readBatch.ts';
import {sectionApp,sections} from './sections.ts';
import type {StepRec} from './record.ts';

export type PosTarget={environment:string;merchant:string};
export const posSite='https://dev-tools.psp.zihexin.cn:43891';
export const posEnvironments=['sit','dev','t3','stable'];
function readPosTarget(input:unknown):PosTarget{
  const {environment,merchant}=(input??{}) as PosTarget;
  valid(posEnvironments.includes(environment),'请选择平台支持的测试环境');
  valid(typeof merchant==='string'&&merchant===merchant.trim()&&merchant.length>=2&&merchant.length<=80&&
    !/[\x00-\x1f<>]|https?:|\d{11,}/i.test(merchant),'请填写完整商户选项名称，不填账号、链接或商户号');
  return {environment,merchant};
}
type Rule={
  id:string;title:string;terms:string[];avoid?:string[];targets:(number|string)[];pages:string[];inspect?:string[];keys?:string[];goals?:string[];
  given:string;expect:string;exclude:string;restore:string;source:string;pending?:string;
  checks?:Record<string,string>;appliesTo?:string[];pos?:PosTarget;
};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,16);
const pathFor=(app:string)=>join(assetsDir(),'apps',app,'business.yaml');
const fields=['title','given','expect','exclude','restore','source'] as const;
export class KnowledgeError extends Error{}
function valid(condition:unknown,msg:string):asserts condition{if(!condition)throw new KnowledgeError(msg);}
function text(value:unknown,max=260){
  valid(typeof value==='string'&&value.trim().length>=2&&value.length<=max&&!/[\x00-\x1f<>]|https?:|[\d０-９](?:[ -]?[\d０-９]){5}|(?:密码|口令|验证码|token)\s*[:：=]\s*\S/i.test(value),'请填写有效文字，勿含账号、凭据、长数字或链接。');
  return value.trim();
}
const caseKey=(s:string)=>'CASE-'+s.padStart(3,'0');
function targetIds(r:Rule){
  return r.targets.flatMap(value=>{
    const key=String(value);
    if(/^\d{1,3}$/.test(key))return [caseKey(key)];
    if(/^\d{3}-[A-Z][A-Z0-9-]*$/.test(key))return ['CASE-'+key];
    if(/^[A-Z][A-Z0-9-]*$/.test(key))return [key];
    const [a,b]=key.split('-').map(Number);
    valid(/^\d{1,3}-\d{1,3}$/.test(key)&&a>0&&b>=a,'案例范围无效 '+r.id);
    return Array.from({length:b-a+1},(_,i)=>caseKey(String(a+i)));
  });
}
function indexRules(app:string,rules:Rule[]){
  const byId=new Map<string,Rule>(),byCase=new Map<string,Rule>(),byGoal=new Map<string,Rule>(),checks=new Map<string,string[]>();
  const pages=new Set(listPages(app));
  valid(Array.isArray(rules),'业务规则文件必须是列表');
  for(const r of rules){
    valid(r&&/^[a-z][a-z0-9-]{1,47}$/.test(r.id)&&!byId.has(r.id),'业务规则编号无效或重复');
    for(const k of fields)text(r[k]);
    if(r.id==='merchant-pos')readPosTarget(r.pos);
    valid(Array.isArray(r.terms)&&r.terms.length&&r.terms.length<=16&&r.terms.every(t=>text(t,32)===t),'请填写 1 至 16 个业务关键词');
    if(r.avoid)valid(Array.isArray(r.avoid)&&r.avoid.length<=16&&r.avoid.every(t=>text(t,32)===t),'排除词无效');
    valid(Array.isArray(r.targets)&&Array.isArray(r.pages)&&[...r.pages,...r.inspect??[]].every(p=>pages.has(p)),'规则引用了未知页面 '+r.id);
    byId.set(r.id,r);
    for(const id of targetIds(r)){
      valid(!byCase.has(id),'重复绑定目标 '+id);
      byCase.set(id,r);
    }
    for(const g of r.goals??[]){
      valid(!byGoal.has(g),'重复绑定 AI 查询 '+g);
      byGoal.set(g,r);
    }
    for(const [group,value] of Object.entries(r.checks??{})){
      for(const key of group.split(' ')){
        const id=caseKey(key),steps=value.split(' ');
        valid(byCase.get(id)===r&&!checks.has(id)&&steps.length>0&&new Set(steps).size===steps.length&&steps.every(s=>/^[a-z][\w-]*$/.test(s)),'证据步骤无效 '+key);
        checks.set(id,steps);
      }
    }
  }
  for(const r of rules)if(r.appliesTo){
    valid(Array.isArray(r.appliesTo)&&r.appliesTo.length>0&&r.appliesTo.every(key=>byCase.has(key)||byId.get(key)?.targets.length),
      '共用规则需关联已有主规则或案例 '+r.id);
    valid(!r.targets.length&&!r.pages.length&&!r.keys?.length&&!r.inspect?.length&&!r.goals?.length&&!r.checks,
      '共用规则不能绑定执行能力 '+r.id);
  }
  return {byId,byCase,byGoal,checks,rules,version:hash(rules)};
}
function library(app:string){
  valid(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(app),'应用标识无效');
  return readOnce('business:'+app,()=>{
    const file=pathFor(app);
    return indexRules(app,existsSync(file)?parse(readFileSync(file,'utf8')):[]);
  });
}
export function ruleFor(app:string,id:string){return library(app).byCase.get(id);}
export function posTarget(){
  const pos=library(sectionApp).byId.get('merchant-pos')?.pos;
  return pos?{...pos,version:hash(pos)}:undefined;
}
function issuesFor(app:string){return readOnce('known:'+app,()=>loadIssues(app));}
type Query={id?:string;flow?:FlowAsset|null;pages?:string[];goals?:string[];text?:string};
export function knowledge(app:string,q:Query={}){
  return readBatch(()=>resolve(app,q));
}
function resolve(app:string,q:Query){
  const lib=library(app),id=q.id??q.flow?.id??'';
  valid(!id||/^[\w.-]+$/.test(id)&&!id.includes('..'),'流程编号无效');
  const f=q.flow===undefined&&id?loadFlow(app,id):q.flow;
  const steps=f?.intent_steps??[];
  const selected=new Map<Rule,string>();
  const exact=lib.byCase.get(id);
  if(exact)selected.set(exact,'关联案例 '+id);
  if(app===sectionApp&&id.startsWith('CHECK-')){
    for(const t of sections.find(s=>s.id===id)?.targets??[]){
      const r=lib.byCase.get(t);
      if(r)selected.set(r,'只读分段 '+id);
    }
  }
  for(const g of q.goals??[]){
    const r=lib.byGoal.get(g);
    if(r)selected.set(r,'只读检查 '+g);
  }
  // 已登记的脚本优先按完整 ID 关联。旧同号脚本不能继承替代脚本的口径。
  const input=(q.text||[f?.title,...steps.map(s=>s.intent)].join(' ')).toLowerCase();
  const old=!exact&&id&&[...lib.byCase.keys()].some(key=>key.startsWith(id+'-'));
  if(!old&&!q.goals?.length){
    const matches=lib.rules.flatMap(r=>{
      if((r.targets.length||r.appliesTo)&&selected.size)return [];
      const term=r.terms.filter(t=>input.includes(t.toLowerCase())).sort((a,b)=>b.length-a.length)[0];
      return term?[{r,term}]:[];
    }).sort((a,b)=>b.term.length-a.term.length);
    for(const {r,term} of matches)if(!matches.some(m=>!!m.r.appliesTo===!!r.appliesTo&&m.term!==term&&m.term.includes(term)))selected.set(r,'关键词 '+term);
  }
  // 业务背景按主规则或精确案例复用，不继承其他流程的页面、键盘和执行断言。
  const primary=[...selected.keys()].filter(r=>!r.appliesTo);
  for(const r of lib.rules)if(r.appliesTo){
    const via=r.appliesTo.includes(id)?id:primary.find(p=>r.appliesTo!.includes(p.id))?.title;
    if(via){
      selected.delete(r);
      selected.set(r,'共用规则 · '+via);
    }
  }
  const readOnly=!!q.goals||id.startsWith('CHECK-');
  const validPages=new Set(listPages(app));
  const pages=new Set<string>(),keys=new Set<string>();
  const page=(p:unknown)=>{if(typeof p==='string'&&validPages.has(p))pages.add(p);};
  for(const p of q.pages??[])valid(validPages.has(p),'未登记页面 '+p);
  if(q.pages)q.pages.forEach(page);
  else{
    f?.pages?.forEach(page);
    page(f?.preconditions?.startPage);
    for(const step of steps){page(step.page);page(step.toPage);}
    if(!pages.size&&!selected.size)for(const step of steps)page(resolveIntent(app,step.intent)?.page);
    for(const r of selected.keys())(readOnly?r.inspect??r.pages:r.pages).forEach(page);
    if(!id&&!q.text&&!q.goals)validPages.forEach(page);
  }
  for(const step of steps)if(step.input?.keyboard)keys.add(step.input.keyboard.split('@')[0]);
  const rules=[...selected].map(([r,via])=>{
    if(!readOnly)for(const k of r.keys??[])keys.add(k);
    const {id:key,title,given,expect,exclude,restore,pending,source,goals,avoid}=r;
    return {id:key,title,via,given:r.pos?('测试平台 '+posSite+'/test.html 。当前环境 '+r.pos.environment+'，商户 '+r.pos.merchant+'。'+given):given,expect,exclude,restore,pending,source,goals,avoid,...(r.appliesTo?{shared:true}:{})};
  });
  const scopes=new Set([...(id?['flow:'+id]:[]),...rules.map(r=>'rule:'+r.id),...[...pages].map(p=>'page:'+p),...[...keys].map(k=>'kb:'+k),'global']);
  const issues=issuesFor(app).flatMap(i=>{
    if(readOnly&&i.actionsOnly)return [];
    const via=(i.scopes??['global']).find(s=>scopes.has(s));
    return via?[{...i,via}]:[];
  }).sort((a,b)=>Number(a.via==='global')-Number(b.via==='global'));
  const errors:string[]=[];
  let position=-1;
  const required=(lib.checks.get(id)??[]).map(key=>{
    const index=steps.findIndex(s=>s.stepId===key),step=steps[index];
    const facts=(step?.assertions??[]).filter(a=>a.fact==='sit_check'&&a.value).map(a=>a.value!);
    if(index<=position||!facts.length||steps.filter(s=>s.stepId===key).length!==1)errors.push('缺少有断言的业务步骤或顺序不符 '+key);
    position=index;
    return {key,seq:index+1,intent:step?.intent??'',facts};
  });
  const context={readOnly,rules,pages:[...pages],keys:[...keys],issues,required,errors};
  return {...context,version:hash(context)};
}
export type Knowledge=ReturnType<typeof knowledge>;
export function evidenceGaps(k:Pick<Knowledge,'required'|'errors'>,steps:StepRec[]){
  return [...k.errors,...k.required.flatMap(({seq,intent,facts,key})=>{
    const s=steps[seq-1];
    return s?.status==='pass'&&s.seq===seq&&s.name===intent&&facts.length&&
      facts.every(v=>s.assertions?.some(a=>a.ok===true&&a.fact==='sit_check'&&a.value===v))?[]:[key];
  })];
}

// 只根据已关联的问题和失败事实给出排查方向。提示不改写执行状态。
export function diagnostics(k:Knowledge|undefined,reasons:(string|undefined)[]){
  const evidence=reasons.filter(Boolean).join(' ');
  return k?.issues.filter(i=>i.signals?.some(s=>evidence.includes(s))).map(i=>i.id)??[];
}

// 质检前明确指出错误的替代验证方法。业务文本不生成点击或支付指令。
export function mismatch(k:Knowledge,description:string){
  const clauses=description.toLowerCase().replace(/\s+/g,'').split(/[，。；,;\n]/);
  for(const rule of k.rules)for(const token of rule.avoid??[]){
    if(clauses.some(c=>{
      const index=c.indexOf(token.toLowerCase());
      return index>=0&&!/(?:不使用|不采用|不用|不可|不以|排除|禁止|不通过|不能用|不做)$/.test(c.slice(0,index));
    }))return rule.title+' · 检测到“'+token+'”。'+rule.exclude;
  }
}
export function knowledgeBoard(){
  return readBatch(()=>{
    const {rules,version,byCase}=library(sectionApp);
    const issues=issuesFor(sectionApp);
    return {rules:rules.map(r=>({...r,cases:targetIds(r),related:issues.filter(i=>i.scopes?.some(s=>
      s==='rule:'+r.id||s.startsWith('page:')&&r.pages.includes(s.slice(5))||
      s.startsWith('kb:')&&r.keys?.includes(s.slice(3))||s.startsWith('flow:')&&byCase.get(s.slice(5))===r)).map(i=>i.id)})),
      version,pages:listPages(sectionApp),posEnvironments,posPage:posSite+'/test.html'};
  });
}
// 网页可维护业务文字及 POS 受理对象，不能改动执行绑定、断言或 AI 白名单。
export function saveRule(input:Record<string,unknown>){
  const app=sectionApp,path=pathFor(app);
  valid(typeof input.id==='string'&&/^[a-z][a-z0-9-]{1,47}$/.test(input.id),'请输入英文小写编号，可用数字与短横线。');
  const id=input.id;
  return withLock(path,()=>{
    const lib=library(app);
    valid(input.version===lib.version,'版本已变化，请刷新后重新核对。');
    const current=lib.byId.get(id);
    valid(Boolean(input.create)===!current,'编号已存在或已被删除。');
    const r:Rule=current?{...current}:{id,targets:[],pages:[],terms:[],title:'',given:'',expect:'',exclude:'',restore:'',source:''};
    if(input.pos!==undefined){
      valid(id==='merchant-pos'&&!!current?.pos,'只允许维护已登记的 POS 受理对象');
      r.pos=readPosTarget(input.pos);
    }
    for(const field of fields)r[field]=text(input[field],field==='title'?48:260);
    valid(Array.isArray(input.terms),'缺少业务关键词。');
    r.terms=[...new Set(input.terms.map(t=>text(t,32)))];
    if(input.avoid!==undefined){
      valid(Array.isArray(input.avoid),'排除词格式不正确。');
      if(input.avoid.length||r.avoid)r.avoid=[...new Set(input.avoid.map(t=>text(t,32)))];
    }
    if(!current){
      valid(Array.isArray(input.pages),'缺少关联页面。');
      r.pages=[...new Set<string>(input.pages)];
    }
    const next=current?lib.rules.map(x=>x===current?r:x):[...lib.rules,r];
    const {version}=indexRules(app,next);
    if(version!==lib.version){
      const doc=parseDocument(readFileSync(path,'utf8'));
      if(!current)doc.add(r);
      else{
        const pos=lib.rules.indexOf(current);
        for(const key of [...fields,'terms','avoid','pos'] as const)if(JSON.stringify(r[key])!==JSON.stringify(current[key]))doc.setIn([pos,key],r[key]);
      }
      const output=doc.toString({lineWidth:0});
      valid(indexRules(app,parse(output)).version===version,'规则回读不一致，未保存。');
      writeAsset(path,output);
    }
    return {version,id};
  });
}
