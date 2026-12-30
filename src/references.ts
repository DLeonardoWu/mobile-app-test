// 检索只提供编写依据。索引不调用设备、不解析测试数据、不参与放行或验收。
import {existsSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {assetsDir,listFlows,loadFlow} from './assetlib.ts';
import {knowledge,ruleFor} from './knowledge.ts';
import {referenceTargets} from './coverage.ts';
import {listCaseFiles} from './panel.ts';
import {listRuns,type RunRef} from './caseReports.ts';
import {reviewPlan} from './reviewPlan.ts';
import {readBatch} from './readBatch.ts';
import {entryName,scriptEntries,scriptSource} from './scriptSource.ts';
import {sectionApp as app} from './sections.ts';

type History={latest?:RunRef;count:number;passes:number;manual?:RunRef;supplements?:Set<string>};
const safe=(v:unknown,n=160)=>String(v??'').replace(/https?:\/\/\S+|[\w.-]+@[\w.-]+|(?:bearer\s+|sk[-_])[\w.-]+|(?:\d[ -]?){6,}/gi,'••••')
  .replace(/(?:密码|口令|密钥|验证码|token|api.?key)\s*[:=：]\s*\S+/gi,'••••').replace(/\s+/g,' ').trim().slice(0,n);
const compact=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const aliases:[RegExp,string][]=[
  [/付钱码|支付码|付款二维码/g,'付款码'],[/收钱码|收款二维码|二维码收钱/g,'收款码'],
  [/收银机|刷卡机/g,'pos'],[/储蓄卡|借记卡/g,'银行卡'],[/钱包里没钱|余额为零/g,'零余额'],
  [/钱不够|余额不够|余额不充足/g,'余额不足'],[/补差|补齐/g,'补足'],[/扣款优先级|扣款次序/g,'扣款顺序'],
  [/手银|手机银行|银行app/g,'掌银'],[/充钱包|充钱/g,'充值'],[/转钱包|转钱|打钱|汇款/g,'转账'],
  [/解挂|取消挂失/g,'解除挂失'],[/解绑(?:银行卡|卡)?|解除(?:绑定)?(?=[^，。]{0,8}银行卡)/g,'移除'],[/旧密码/g,'原密码'],
  [/口令/g,'密码'],[/重设|找回/g,'重置'],[/收钱/g,'收款'],[/手机号码/g,'手机号'],
  [/换号|切换账号|切换账户/g,'切号'],[/照片|图库/g,'相册'],[/进账/g,'到账'],
  [/过期|超时/g,'到期'],[/退回/g,'退款'],[/输入错误|输错|填错/g,'错误'],[/冻结|风控/g,'风险管控'],
  [/不填金额|未定金额|不带金额/g,'不设金额'],[/指定金额|预设金额/g,'固定金额'],
  [/一块钱?|1\.00元/g,'一元'],[/二十/g,'20'],[/近三个月/g,'近三月'],[/交易流水/g,'交易记录'],
  [/不允许|关掉|停掉/g,'关闭'],[/打开|启用/g,'开启'],[/大于|高于|超出/g,'超过'],[/调高|调低|调额|调整(?=.{0,3}限额)/g,'调额'],[/类型/g,'种类'],[/过滤/g,'筛选'],[/最长|最大值/g,'最大长度'],[/低于|不足(?=限额)/g,'小于']
];
// 同一词在同一字段只记一次，避免多次出现的通用登录、返回步骤挤掉业务标题。
function terms(text:string){
  let s=compact(text);
  for(const [re,to] of aliases)s=s.replace(re,to);
  const set=new Set<string>();
  if(/限额|免密|单笔/.test(s)){
    if(/超过|超限|拦截|超额/.test(s))set.add('超限');
    if(/等于|等额|正好/.test(s))set.add('等额');
  }
  for(const word of s.match(/[\u3400-\u9fff]+|[a-z][a-z0-9_]+|\d+\.\d+|\d+字/g)??[]){
    if(/^[a-z0-9]/.test(word)){set.add(word);continue;}
    for(const n of [2,3])for(let i=0;i<=word.length-n;i++)set.add(word.slice(i,i+n));
  }
  return set;
}
const stamp=(path:string)=>{
  const s=statSync(path,{throwIfNoEntry:false});
  return s?[s.size,s.mtimeMs,s.ctimeMs].join('/'):'-';
};
function snapshot(){
  const root=join(assetsDir(),'apps',app);
  const stampDir=(dir:string,ext:string)=>existsSync(dir)?readdirSync(dir).filter(f=>f.endsWith(ext)).sort().map(f=>f+':'+stamp(join(dir,f))).join('|'):'';
  return [root,stampDir(join(root,'flows'),'.yaml'),stampDir('cases','.case.yaml'),stampDir(root,'.yaml'),stamp(join(root,'catalog.json')),
    stampDir(join(root,'pages'),'.yaml'),stampDir('src','.ts')].join(';');
}

function buildIndex(){
  const files=listCaseFiles().filter(f=>f.app===app&&!f.error);
  const targets=referenceTargets(files);
  const official=new Map(targets.map(t=>[t.id,t]));
  const linked=new Map(targets.filter(t=>t.scriptId).map(t=>[t.scriptId!,t]));
  const byId=new Map(files.map(f=>[f.id,f]));
  const ids=listFlows(app),legacy:string[]=[],missing:string[]=[];
  const docs:Doc[]=[];
  const postings=new Map<string,Map<number,number>>();
  for(const id of ids){
    const file=byId.get(id),flow=loadFlow(app,id),target=linked.get(id);
    if(official.has(id)&&!target){legacy.push(id);continue;}
    if(!file||!flow||flow.id!==id||flow.app!==app){missing.push(id);continue;}
    const rule=ruleFor(app,id),title=file.title||flow.title||id;
    const steps=flow.intent_steps.map(s=>({name:safe(s.intent),check:safe((s.assertions??[]).map(a=>a.value??a.fact).join('、'))}));
    const raw=file.raw as {preconditions?:{requirements?:string[]};steps?:{ai?:string;expect?:{text?:string}[]}[]};
    const requirement=(raw.preconditions?.requirements??[]).filter(v=>typeof v==='string'&&!/机型校准|禁止资金交易|重复执行|禁止重跑/.test(v)).map(v=>safe(v,210))[0];
    const entries=scriptEntries(app,id);
    const fields:[number,string[]][]=[
      [8,[title,flow.title??'']], [7,[target?.title??'']], [4,[target?.feature??'',target?.module??'']],
      [3,[...(target?.steps??[]),target?.expected??'',target?.prerequisite??'']],
      [3,steps.map(s=>s.name)], [2,steps.map(s=>s.check)],
      [2,(raw.steps??[]).flatMap(s=>[String(s.ai??''),...(s.expect??[]).map(a=>a.text??'')])],
      [2,[rule?.title??'',requirement??'',target?.category??'',...(flow.pages??[])]],
      [3,entries.flatMap(([file,name,label])=>[file,name,label,entryName(id,name)])]
    ];
    for(const [weight,values] of fields){
      for(const token of terms(values.join('。'))){
        let posting=postings.get(token);
        if(!posting)postings.set(token,posting=new Map());
        if(!posting.has(docs.length))posting.set(docs.length,weight);
      }
    }
    docs.push({id,title:safe(title),target,steps,requirement,rule:rule?.id,role:rule?.title,
      scope:target?.audit?.scope,aligned:title===flow.title&&file.steps===steps.length});
  }
  if(!docs.length&&ids.length)throw Error('没有可用脚本，请同步用例与流程资产');
  return {docs,postings,official,legacy,missing,total:ids.length};
}
type Doc={id:string;title:string;target?:ReturnType<typeof referenceTargets>[number];rule?:string;role?:string;scope?:string;aligned:boolean;
  steps:{name:string;check:string}[];requirement?:string};
type Index=ReturnType<typeof buildIndex>;
let cache:{stamp:string;index:Index}|undefined;
function index(){
  const key=snapshot();
  if(cache?.stamp!==key)cache={stamp:key,index:readBatch(buildIndex)};
  return cache.index;
}
function histories(){
  const all=new Map<string,History>();
  for(const r of listRuns()){
    if(r.app!==app||!r.caseId||!/^run-\d+-\d+-\d+$/.test(r.runId)||!r.finishedAt||!['pass','fail','blocked'].includes(r.result))continue;
    const history=all.get(r.caseId)??{count:0,passes:0};
    if(r.source==='replay'){
      history.latest??=r;history.count++;if(r.result==='pass')history.passes++;
    }else if(r.source==='manual'){history.manual??=r;(history.supplements??=new Set()).add(r.runId);}
    all.set(r.caseId,history);
  }
  return all;
}

const general=new Set(['设置','手机','登录','测试','验证','显示','查看','检查','页面','操作','成功','失败','结果','正常','是否','用户','本机','入口','原来','点击','管理']);
const controls=['实名','匿名','手机号','编号','开启','关闭','商户','付款码','收款码','免密','人脸','指纹','跨行','限额','银行卡','扫码','补足','红包','充值','反馈','退款'];
function rank(idx:Index,hist:Map<string,History>,text:string,self:string){
  const clean=compact(text);
  const explicit=/^(?:case-?)?(\d{1,3})$/i.exec(clean);
  const code=explicit?'CASE-'+explicit[1].padStart(3,'0'):clean.toUpperCase();
  const direct=idx.official.get(code)?.scriptId??code;
  const exact=idx.docs.findIndex(d=>d.id===direct&&d.id!==self);
  if(exact>=0)return [{n:exact,score:1,matches:['编号匹配'],missing:[] as string[]}];
  if(/^(?:case-?)?\d+(-[a-z]+)?$/i.test(clean))return [];
  const t=terms(text),scores=new Map<number,{score:number;matches:string[]}>();
  for(const term of t){
    const hits=idx.postings.get(term);
    if(!hits)continue;
    const idf=Math.log(1+idx.docs.length/hits.size)*(term.length>=3?1.5:1);
    for(const [n,weight] of hits){
      const score=scores.get(n)??{score:0,matches:[]};
      score.score+=idf*weight;score.matches.push(term);scores.set(n,score);
    }
  }
  const k=knowledge(app,{text}),rules=new Set(k.rules.filter(r=>!r.shared).map(r=>r.id));
  // 二、三字片段只参与排序。解释使用完整业务词，避免把截断片段展示给人。
  const words=new Set([...new Intl.Segmenter('zh',{granularity:'word'}).segment(clean)]
    .filter(x=>x.isWordLike&&x.segment.length>=2).map(x=>x.segment));
  const ranking=[...scores].flatMap(([n,s])=>{
    const d=idx.docs[n];
    if(!s.matches.some(w=>!general.has(w))||d.id===self||s.score<12||s.matches.length===1&&t.size>=5&&s.matches[0].length<3)return [];
    const order=s.matches.sort((a,b)=>b.length-a.length||idx.postings.get(a)!.size-idx.postings.get(b)!.size);
    const matches=order.filter(w=>(words.has(w)||controls.includes(w))&&!general.has(w)).slice(0,4);
    const missing=controls.filter(w=>t.has(w)&&!order.includes(w));
    const ruleMatch=d.rule&&rules.has(d.rule);
    // 历史只能小幅调整顺序，既不代替业务匹配也不证明当前版本稳定。
    const past=hist.get(d.id);
    const confidence=(d.target?.queue?-.04:d.target?.status==='通过' ? .04 : 0)+
      (past?.latest?.result==='pass' ? .025 : past?.latest ? -.015 : 0)-(d.aligned?0:.06);
    const precise=order.filter(w=>controls.includes(w)||/^\d+\.\d+$/.test(w)||['超限','调额','移除','筛选','等额'].includes(w));
    const strong=precise.filter(w=>(idx.postings.get(w)?.get(n)??0)>=7).length;
    const score=s.score*(1+confidence+(ruleMatch ? .16 : 0)+Math.min(.8,strong*.24))/(1+missing.length*.12);
    if(ruleMatch&&d.role)matches.unshift(d.role);
    if(!matches.length)matches.push(d.role||d.target?.feature||'操作步骤相近');
    return [{n,score,matches,missing}];
  }).sort((a,b)=>b.score-a.score||a.n-b.n);
  return ranking.filter(r=>r.score>=ranking[0].score*.16).slice(0,5);
}

function detail(d:Doc,history:History|undefined,hit:ReturnType<typeof rank>[number],query:string){
  const {id,title,target:t,requirement,steps}=d;
  const {latest,count=0,passes=0,manual}=history??{};
  const ref=(reviewPlan.reviewEvidence as Record<string,{runId:string;supplement?:string;stop?:string}>)[id];
  const supplemented=!!ref?.supplement;
  const k=knowledge(app,{id});
  const important=k.issues.filter(i=>i.via!=='global').sort((a,b)=>Number(b.via.startsWith('flow:'))-Number(a.via.startsWith('flow:')));
  const signals=terms(query);
  const examples=steps.map((s,i)=>({...s,number:i+1,score:[...terms(s.name+'。'+s.check)].filter(x=>signals.has(x)).length}))
    .filter(s=>s.check&&s.name).sort((a,b)=>b.score-a.score||a.number-b.number).slice(0,3).sort((a,b)=>a.number-b.number)
    .map(({number,name,check})=>({number,name,check}));
  const links=scriptSource(app,id).links.filter(l=>l.entry!=='run'&&l.entry!=='runIndependent');
  const note=t?.audit?.gap;
  const review=supplemented?'含现场补核':t?.queue==='temp'?'temp':t?.queue==='skipped'?'暂跳':d.scope??'参考流程';
  return {id,title,target:t?.id,sourceTitle:safe(t?.title),module:t?.module,feature:t?.feature,
    matches:hit.matches,missing:hit.missing,review,status:t?.status,queue:t?.queue,aligned:d.aligned,
    script:{steps:examples,links,condition:requirement,restore:safe(k.rules.find(r=>!r.shared)?.restore),pages:k.pages},
    design:{given:safe(t?.prerequisite),steps:t?.steps?.map(s=>safe(s)),expected:safe(t?.expected),conflict:t?.sourceConflict,
      scope:d.scope,limit:safe(note),exclude:safe(k.rules.find(r=>!r.shared)?.exclude)},
    issues:important.slice(0,3).map(i=>({id:i.id,symptom:safe(i.symptom),workaround:safe(i.workaround,225)})),
    evidence:{count,passes,latest:latest&&{id:latest.runId,result:latest.result,date:latest.time.slice(0,10)},
      manual:manual&&{id:manual.runId,result:manual.result},
      supplement:supplemented?{id:ref.supplement,available:!!history?.supplements?.has(ref.supplement!),original:ref.runId,note:safe(ref.stop)}:undefined}};
}

// 一次同步批次共享快照，用于批量评测。交互入口每次查文件变更，索引不落盘。
export function referenceSession(){
  const idx=index(),hist=histories();
  return {size:idx.docs.length,total:idx.total,legacy:idx.legacy,missing:idx.missing,
    titles:idx.docs.map(d=>({id:d.id,title:d.title})),
    find:(q:{text?:string;id?:string})=>readBatch(()=>{
      const origin=idx.official.get(q.id??'');
      const self=origin?.scriptId??q.id??'';
      const doc=idx.docs.find(d=>d.id===self);
      const text=q.text?.trim()||[doc?.title,origin?.title??doc?.target?.title,origin?.feature??doc?.target?.feature].filter(Boolean).join('。');
      if(!text)return [];
      return rank(idx,hist,text.slice(0,500),self).map(hit=>{
        const d=idx.docs[hit.n];
        return detail(d,hist.get(d.id),hit,text);
      });
    })};
}
export type Reference=ReturnType<ReturnType<typeof referenceSession>['find']>[number];
export function references(pkg:string,q:{text?:string;id?:string}){
  if(pkg!==app||!q.id&&!q.text?.trim())return [];
  return referenceSession().find(q);
}
// 推荐属于辅助信息，缺少索引时不影响原有校验结果，也不自动获准执行。
export function lookup(pkg:string,q:{text?:string;id?:string}){
  try{return {references:references(pkg,q),referenceError:''};}
  catch{return {references:[] as Reference[],referenceError:'参考脚本索引不可用，请检查工作区的用例、资产和原表映射。'};}
}
export function printReferences({references:items,referenceError}:ReturnType<typeof lookup>){
  if(referenceError)console.log('  '+referenceError);
  for(const r of items){
    console.log('  参考 '+r.id+' · '+r.title+' · '+[r.status,r.review].filter(Boolean).join(' / '));
    console.log('    依据 '+r.matches.join('、')+(r.missing.length?' · 另核 '+r.missing.join('、'):''));
    console.log('    条件 '+(r.script.condition||r.design.given||'需独立确认'));
    for(const s of r.script.steps)console.log('    第 '+s.number+' 步 '+s.name+' → '+s.check);
    if(r.design.expected)console.log('    原表预期 '+r.design.expected);
    for(const issue of r.issues)console.log('    已知问题 '+issue.id+' · '+issue.workaround);
    if(r.evidence.latest)console.log('    最近自动 '+r.evidence.latest.result+' · '+r.evidence.latest.id);
    console.log('    实现 '+r.script.links.map(l=>l.file+':'+l.line+' '+l.symbol).join('、'));
    console.log('    边界 '+[r.design.conflict,r.design.limit,r.design.exclude,r.evidence.supplement?.note,r.script.restore].filter(Boolean).join(' '));
  }
}
