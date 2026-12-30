import {limitRound} from '../src/limitRetest.ts';
import {smallPayCents} from '../src/b08Plan.ts';
import {boundaryCents,mayHitLimit} from '../src/b09Plan.ts';
import {packetTrial} from '../src/b13Plan.ts';
import {transferTrial} from '../src/b12Plan.ts';
import {isBankTrial,bankCredit} from '../src/b11Plan.ts';
import {topupTrial} from '../src/b10Plan.ts';
// 只读核查当前资产和本机历史。不会连接手机、执行脚本、改台账或人工复核。
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from 'yaml';
import {coverage} from '../src/coverage.ts';
import {liveLedger,liveCents} from '../src/b04Plan.ts';
import {auditGroups} from '../src/caseDisposition.ts';
import {reviewPlan} from '../src/reviewPlan.ts';
import {loadRun,runDir,reportsDir} from '../src/record.ts';
import {listRuns} from '../src/caseReports.ts';
import {loadFlow} from '../src/assetlib.ts';
import {loadBatch} from '../src/batch.ts';
import {reviewEvidence} from '../src/reviewEvidence.ts';
import {shotSummary} from '../src/shotEvidence.ts';

const app='cn.gov.pbc.dcep', catalog=coverage();
if(!catalog)throw Error('目标用例目录不存在');
const targets=new Map(catalog.rows.filter(t=>t.scriptId).map(t=>[t.scriptId,t]));
const runs=listRuns().filter(r=>r.app===app&&r.source==='replay');
const batches=auditGroups;
const rows=batches.flatMap(batch=>batch.ids.map(id=>{
  const raw=parse(readFileSync(join('cases',id.toLowerCase()+'.case.yaml'),'utf8'));
  const flow=loadFlow(app,id),assets=flow?.intent_steps??[];
  if(raw.id!==id||raw.app!==app||flow&&(flow.id!==id||flow.app!==app))throw Error('资产标识错误 '+id);
  const target=targets.get(id),audit=target?.audit;
  const source=reviewPlan.reviewEvidence[id]?.caseId;
  const alias=source&&id!==source;
  if(!flow&&!alias)throw Error('缺少现行回放流程 '+id);
  if(alias&&(!targets.has(source)||target))throw Error('旧脚本引用歧义 '+id);
  if(target&&(!audit||audit.scope==='映射待更新'||audit.steps.length!==target.steps.length))throw Error('业务映射缺失 '+id);
  if(!target&&!alias&&id.startsWith('CASE-'))throw Error('未找到目标 '+id);
  for(const ref of audit?.steps||[]){
    const n=ref.match(/脚本第 (\d+) 步/);
    if(n&&!raw.steps[Number(n[1])-1])throw Error('步骤越界 '+id+' '+ref);
  }
  const drift=raw.steps.flatMap((s,i)=>{
    const a=assets[i];
    return !a||(a.stepId!=null&&a.stepId!==s.id)||typeof s.ai==='string'&&s.ai!==a.intent||s.expect?.some(e=>
      e.type==='sitCheck'&&!a.assertions?.some(x=>x.fact==='sit_check'&&x.value===e.text))?[i+1]:[];
  });
  if(!flow)drift.length=0;
  else if(assets.length!==raw.steps.length)drift.push('步数');
  const replay=runs.find(r=>r.caseId===id);
  const detail=replay&&loadRun(replay.runId);
  const shots=detail&&shotSummary(runDir(replay.runId),detail.steps,detail.meta.steps);
  return {batch,id,title:raw.title,steps:raw.steps,assets,noFlow:!flow,legacy:assets.some(a=>a.stepId==null),target,audit,alias,source,drift,replay,detail,shots};
}));
if(new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('批次脚本重复');
const unique=rows.filter(r=>r.target);
if(new Set(unique.map(r=>r.target.number)).size!==unique.length)throw Error('同一业务目标被重复计算');

function completePair(ids){
  const group=ids.map(id=>rows.find(r=>r.id===id));
  const key=group[0]?.replay?.batchId;
  if(!key||group.some(r=>r?.replay?.batchId!==key))return false;
  const b=loadBatch(key);
  if(b?.result!=='pass'||b.items.length!==ids.length)return false;
  return group.every(({id,replay,detail,assets,drift,target},i)=>{
    const item=b.items[i],s=detail?.steps;
    return !drift.length&&(target.status==='通过'||(smallPayCents(id)||boundaryCents(id)||topupTrial(id)||isBankTrial(id)||transferTrial(id)||packetTrial(id))&&target.status==='部分验证')&&
      item.id===id&&item.status==='pass'&&item.runId===replay.runId&&
      replay.result==='pass'&&detail.meta.runId===replay.runId&&s.length===assets.length&&s.length===replay.steps&&
      s.every((step,j)=>step.seq===j+1&&step.status==='pass'&&step.name===assets[j].intent&&
        assets[j].assertions.length&&assets[j].assertions.every(a=>step.assertions?.some(x=>
          x.ok===true&&x.fact===a.fact&&x.value===a.value)));
  });
}
const closed=new Set();
const supplemented=new Set();
for(const ids of [['CASE-100','CASE-109'],['CASE-122']]){
  if(completePair(ids))for(const id of ids)closed.add(id);
}
// 错密和小额支付均为一次性验证。核对同一次回放和本机账本，不接受同笔现场补核冒充全自动。
for(const row of unique){
  const negative=row.audit?.scope==='主动错密';
  if(!negative&&row.audit?.scope!=='主动支付')continue;
  const path=limitRound(row.id).checked||join(reportsDir(),liveLedger(row.id),row.id+'-checked.json');
  if(!existsSync(path)||!row.replay)continue;
  const checked=JSON.parse(readFileSync(path,'utf8'));
  const limit=!!checked.limited;
  if(limit&&!mayHitLimit(row.id))continue;
  const failed=checked.failed===true;
  if(failed&&(row.id!=='CASE-099'||row.target.status!=='失败'||limit||negative))continue;
  const short=row.id==='CASE-144'&&checked.before>0&&checked.before<100&&checked.bankCents===100-checked.before;
  const funded=(row.id==='CASE-031'&&checked.before===0||short)&&/^[a-f0-9]{64}$/.test(checked.bankProof)&&checked.bankProof!==checked.proof;
  if(row.id==='CASE-144'&&!funded)continue;
  const delta=short?-checked.before:negative||limit||failed||funded?0:bankCredit(row.id)?checked.cents:-checked.cents;
  if(checked.id===row.id&&checked.runId===row.replay.runId&&checked.cents===liveCents(row.id)&&checked.negative===negative&&
    Number.isSafeInteger(checked.before)&&Number.isSafeInteger(checked.after)&&
    checked.after-checked.before===delta&&/^[a-f0-9]{64}$/.test(checked.proof)){
    if(!failed&&completePair([row.id]))closed.add(row.id);
    else if(smallPayCents(row.id)||boundaryCents(row.id)||topupTrial(row.id)||isBankTrial(row.id)||transferTrial(row.id)||packetTrial(row.id)){
      const ref=reviewPlan.reviewEvidence[row.id];
      const extra=ref?.supplement&&ref.runId===checked.runId&&loadRun(ref.supplement);
      if(failed){
        if(!extra||extra.meta.runId!==checked.supplement||extra.steps.length!==5)continue;
        const digest=createHash('sha256');
        if(!extra.steps.every(s=>s.shot&&existsSync(join(runDir(checked.supplement),s.shot))))continue;
        for(const step of extra.steps)digest.update(readFileSync(join(runDir(checked.supplement),step.shot)));
        if(digest.digest('hex')!==checked.proof)continue;
      }
      // 匿名钱包切号后遇到旧红包遮挡。现场接续也须逐项有后续步骤、两端结果和凭证。
      const continued=row.id==='CASE-151'&&extra&&['entry','amount','verify','exercise','proof','receive','income'].every(key=>{
        const label=row.steps.find(s=>s.id===key)?.ai;
        return label&&extra.steps.some(s=>s.name===label&&s.status==='pass');
      })&&['已发放 1.00 元并通知收款人','已存入指定的本行钱包余额','本次领取红包收入凭证','核实登录和付款方余额'].every(name=>
        extra.steps.some(s=>s.name===name&&s.shot&&existsSync(join(runDir(ref.supplement),s.shot))));
      const fundedPacket=short&&funded&&extra&&['proof','funding','receive','income'].every(key=>{
        const label=row.steps.find(s=>s.id===key)?.ai;
        return label&&extra.steps.some(s=>s.name===label&&s.status==='pass');
      })&&['实际补足金额、银行卡及凭证','已存入指定的本行钱包余额','本次领取红包收入凭证','恢复原登录'].every(name=>
        extra.steps.some(s=>s.name===name&&s.shot&&existsSync(join(runDir(ref.supplement),s.shot))));
      const lastAutomatic=fundedPacket?'exercise':continued?'owner':['CASE-015','CASE-016'].includes(row.id)?'amount':['CASE-027','CASE-038','CASE-134'].includes(row.id)||failed?'verify':
        ['CASE-035','CASE-096','CASE-107','CASE-141'].includes(row.id)?'exercise':'proof';
      const proof=row.steps.findIndex(s=>s.id===lastAutomatic);
      const paid=row.detail?.steps.slice(0,proof+1);
      if(extra?.meta.caseId===row.id&&extra.meta.source==='manual'&&extra.meta.result==='pass'&&
         extra.steps.length&&extra.steps.every(s=>s.status==='pass')&&proof>=0&&paid?.length===proof+1&&
         paid.every((s,i)=>s.status==='pass'&&s.name===row.steps[i].ai))supplemented.add(row.id);
    }
  }
}
// 非资金用例只判定当前脚本是否全程回放，不以核账记录为条件，也不替代业务验收。
const verifiedScripts=new Set();
for(const row of unique){
  const {target,audit,detail,drift,replay,assets,id}=row;
  if(target.status!=='通过'||['主动支付','主动错密','资金往返'].includes(audit.scope)||
    drift.length||replay?.result!=='pass'||detail?.meta.result!=='pass'||!detail.meta.finishedAt||
    assets.length!==detail.steps.length||assets.length!==detail.meta.steps||assets.some(a=>!a.assertions?.length))continue;
  const e=reviewEvidence(replay.runId,app,id);
  if(e&&!e.manual&&!e.unmatched.length&&!e.failed.length)verifiedScripts.add(id);
}
const result={pass:'通过',blocked:'阻塞',fail:'失败',running:'执行中'};
const stats=set=>Object.entries(Object.groupBy(set,r=>result[r.replay?.result]||'无自动回放')).map(([k,v])=>k+' '+v.length).join('，');
const counts=set=>Object.entries(Object.groupBy(set,r=>r.audit?.scope||(r.alias?'旧编号':'通用流程'))).map(([k,v])=>k+' '+v.length).join('，');
const clean=s=>String(s??'').replace(/[\r\n]+/g,' ').replaceAll('|','／').replaceAll('<','&lt;').replaceAll('>','&gt;');
const hub='http://127.0.0.1:8090/#';
const label=r=>r.replay?'['+(result[r.replay.result]||'其他')+']('+hub+'reports/report/'+encodeURIComponent(r.replay.runId)+'/'+r.id+')':'无';
const auditResult=r=>supplemented.has(r.id)?'已核账，含现场补核。'+r.target.note:
  closed.has(r.id)&&(boundaryCents(r.id)||topupTrial(r.id)||isBankTrial(r.id)||transferTrial(r.id)||packetTrial(r.id))?'已核账。'+r.target.note:
  closed.has(r.id)&&smallPayCents(r.id)?'本笔 POS 消费已核账。'+r.target.note:
  closed.has(r.id)?'同批自动闭环'+(r.shots?.evidence==='complete'?'，附件齐':'，附件需补核'):
  verifiedScripts.has(r.id)?'现行脚本逐步断言通过。'+r.target.note:
  r.target?.status==='失败'&&r.target.note?'业务验收失败。'+r.target.note:
  r.target?.status==='通过'?'台账已通过，独立脚本未证实全程':'';
const included=unique.filter(r=>closed.has(r.id));
const missing=unique.filter(r=>r.shots?.missing);
const differences=unique.filter(r=>r.target.status==='通过'&&!closed.has(r.id)&&!supplemented.has(r.id)&&!verifiedScripts.has(r.id));
const extraCount=test=>[...supplemented].filter(test).length;
const errors=rows.filter(r=>r.drift.length);
const lines=[
  '# 数字人民币目标、脚本和报告逐条对照',
  '',
  '生成时间 '+new Date().toLocaleString('zh-CN')+'。核查本地目标表、脚本、回放流程、台账和已有报告。生成报告不会执行交易。细化版导入快照保留原步骤。当前验收口径和各次实测分别列出。',
  '',
  '## 原表对照',
  '',
  '共 '+catalog.total+' 条，其中 '+unique.length+' 条有现行脚本，'+(catalog.total-unique.length)+' 条无对应脚本。按表内序号及替代关系关联。历史报告保留原名称，当前业务结论和历史执行状态分别核对。',
  '',
  '桌面九列表与细化版快照按序号对照，模块、功能点及优先级相符。以下标题在两版中不同，采用与功能点相符的细化版。桌面表无前置、步骤及预期列。',
  '',
  '|序号|功能点|桌面表案例名|细化版案例名|',
  '|---|---|---|---|',
  ...catalog.rows.filter(t=>t.desktopTitle).map(t=>'|'+[t.id,t.feature,t.desktopTitle,t.title].map(clean).join('|')+'|'),
  '',
  '### 需单独解释的验收条件',
  '',
  ...catalog.rows.filter(t=>t.sourceConflict||t.criterion||t.audit?.scope==='口径待定'||t.conflict).map(t=>'- '+t.id+'　'+clean([t.sourceConflict,t.criterion].filter(Boolean).join(' ')||t.audit?.gap||t.conflict)+(t.conflict?'　旧编号冲突　'+clean(t.conflict)+'。现行脚本 '+t.scriptId:'')),
  '',
  '## 范围与结论',
  '',
  '- 共 '+rows.length+' 条脚本。旧编号 '+rows.filter(r=>r.alias).length+' 条，通用流程 '+rows.filter(r=>!r.target&&!r.alias).length+' 条，独立目标 '+unique.length+' 个。原表步骤共 '+unique.reduce((s,r)=>s+r.target.steps.length,0)+' 项。',
  '- '+counts(unique)+'。按主要缺口分组，一项只计一次。',
  '- 独立目标最近一次自动回放为'+stats(unique)+'。按实际脚本 ID 取本机最新自动记录，现场核对和旧编号均不代替自动执行。',
  '- 非资金用例台账通过，且本次脚本断言逐步核实的有 '+verifiedScripts.size+' 条。'+[...verifiedScripts].join('、')+'。不代表超出脚本范围的业务已核实。',
  '- 历史台账通过而未证实本次脚本全流程的有 '+differences.length+' 条。'+differences.map(r=>r.id).join('、')+'。',
  '- 资金往返或单次业务已核账，且每步自动断言与当前流程一致的有 '+included.length+' 条。'+(included.map(r=>r.id).join('、')||'无')+'。其中全部步骤有非替代截图的有 '+included.filter(r=>r.shots.evidence==='complete').length+' 条。现场补核单独记录，无连续回归结论。',
  '- B08 免密 7 条按付钱码 POS 消费核账。旧转钱包流水只作对照，不计为商户消费。',
  ...[['B09',id=>id==='CASE-035'||id!=='CASE-038'&&boundaryCents(id)],['B10',topupTrial],['B11',isBankTrial],['B12',id=>id!=='CASE-035'&&transferTrial(id)],['B13',packetTrial]].map(([group,test])=>
    '- '+group+' 资金结果已核对 '+(included.filter(r=>test(r.id)).length+extraCount(test))+' 条，其中 '+extraCount(test)+' 条含现场补核。超限拦截和充值失败不计入成功交易。'),
  '- 最近自动记录缺图 '+missing.length+' 条，缺 '+missing.reduce((s,r)=>s+r.shots.missing,0)+' 步。截图按当次记录核对文件头，未执行的后续步骤不算缺图。没有自动记录的用例另列。',
  '- 旧编号中没有独立流程的为 '+rows.filter(r=>r.noFlow).map(r=>r.id).join('、')+'。另有 '+rows.filter(r=>r.legacy).length+' 条流程未记录步骤编号，按顺序与描述核对。',
  '- 脚本与流程的步骤编号、描述或 SIT 断言不一致 '+errors.length+' 条。'+errors.map(r=>r.id+'（'+r.drift.join('、')+'）').join('，'),
  '',
  '步骤对应只说明代码计划做什么。业务台账可以包含往期交易和人工补核。相同标题、脚本通过、附件齐全均不足以单独证明端到端业务成功。',
  '',
  '## 分批索引',
  '',
  '|复核页|条数|主要范围|原脚本最近一次自动结果|',
  '|---|---:|---|---|',
  ...batches.map(b=>{const set=rows.filter(r=>r.batch===b);return '|['+b.id+' '+clean(b.title)+']('+hub+'review/'+b.id+')|'+set.length+'|'+counts(set)+'|'+stats(set)+'|'}),
  '',
  '## 逐条核查',
  '',
  '步骤对照按原表顺序排列。历史凭证只检查已有记录，人工依赖项仍有人工步骤。点击执行结果可打开本机对应的自动报告。旧编号的原报告仅供溯源，业务复核请看替代脚本。',
];
for(const b of batches){
  lines.push('','### '+b.id+' '+clean(b.title),'','|脚本及业务目标|当前实现|台账 / 最近自动 / 图数|主要缺口|','|---|---|---|---|');
  const subset=rows.filter(r=>r.batch===b);
  for(const r of subset){
    const t=r.target,ref=targets.get(r.source);
    const title=t?'原表 '+t.line+' 行 · '+t.module+' · '+t.title:r.alias?'替代为 '+r.source+' · '+ref.title:'通用流程';
    const gap=[t?.criterion||t?.sourceConflict,auditResult(r),r.audit?.gap||reviewPlan.followUps[r.id]||'依据通用脚本单独核对'].filter(Boolean).map(x=>x.replace(/。+$/,'')).join('。')+'。';
    const status=t?.status||(r.alias?'旧编号':reviewPlan.reviewEvidence[r.id]?.verdict||'独立');
    lines.push('|'+r.id+'<br>'+clean(title)+'|'+clean((r.audit?.scope||'')+' '+r.title)+'|'+status+' / '+label(r)+' / '+(r.shots?r.shots.shots+' 张共 '+r.shots.steps+' 步':'—')+'|'+clean(gap)+'|');
  }
  lines.push('','#### '+b.id+' 步骤明细','');
  for(const {id,target:t,audit,steps} of subset){
    lines.push('**'+id+'**','');
    if(t){
      lines.push('- 前置　'+clean(t.prerequisite),'- 入口　'+clean(t.entry),...t.steps.map((s,i)=>'- 原表 '+(i+1)+'　'+clean(s)+' → '+audit.steps[i]),'- 预期　'+clean(t.expected));
    }
    lines.push('- 脚本　'+steps.map((s,i)=>(i+1)+'. '+clean(s.ai||s.id)).join(' → '),'');
  }
}
lines.push('## 尚无对应脚本的目标','','|编号|模块与原表案例名|原表预期|状态|','|---|---|---|---|',
  ...catalog.rows.filter(t=>!t.scriptId).map(t=>'|'+[t.id,t.module+' · '+t.title,t.expected,t.status].map(clean).join('|')+'|'));
const dir=join(reportsDir(),'review-progress'),dest=join(dir,'business-audit.md');
mkdirSync(dir,{recursive:true});
writeFileSync(dest,lines.join('\n')+'\n','utf8');
console.log(dest,{rows:catalog.total,linked:unique.length,drift:errors.length});
