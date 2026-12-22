// 只汇总实际执行的报告。保留重复、失败及阻塞，未执行不能计成功。
import {readFileSync,writeFileSync,readdirSync,existsSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {loadBatch} from '../src/batch.ts';
import {verifiedTrial,fivePasses} from './b01-evidence.mjs';
import {reportsDir,loadRun} from '../src/record.ts';
import {listRuns} from '../src/caseReports.ts';
import {coverage} from '../src/coverage.ts';
import {sitApp} from '../src/sitPlan.ts';
const dir=join(reportsDir(),'b01');
mkdirSync(dir,{recursive:true});
const ids=[79,87,88,89,90,91,92,94,95].map(n=>'CASE-0'+n);
const snapshot=coverage();
const rows=snapshot.rows.filter(r=>ids.includes(r.id));
const stage={pass:'通过',blocked:'阻塞',fail:'失败',running:'进行中',pending:'未执行',skipped:'未执行',cancelled:'已停止',unverified:'证据不足'};
const runs=listRuns().filter(r=>r.app===sitApp&&ids.includes(r.caseId)&&r.source==='replay'&&r.time>='2026-12-21T02:40:00Z')
  .sort((a,b)=>a.time.localeCompare(b.time));
const link=(id,r,label)=>'['+label+'](http://127.0.0.1:8090/#reports/report/'+r+'/'+id+')';
const notes=(t='')=>t.replace(/[|\n\r]/g,' ');
const hasImage=(runId,shot)=>/^steps\/[^/\\]+\.png$/.test(shot)&&existsSync(join(reportsDir(),runId,shot))&&
  readFileSync(join(reportsDir(),runId,shot)).subarray(0,8).toString('hex')==='89504e470d0a1a0a';
const first=ids.map(id=>runs.find(r=>r.caseId===id));
const last=ids.map(id=>runs.findLast(r=>r.caseId===id));
const count=(group,status)=>group.filter(r=>r?.result===status).length;
const pending=last.filter(r=>!['pass','fail','blocked'].includes(r?.result)).length;
const passed=rows.filter(r=>r.status==='通过').map(r=>r.id);
const lines=['# B01 · 浙商银行 SIT 逐条验收记录','',
  '本轮从 2026-12-21 10:40 开始，基线为 432883a。原表按目标判定，自动结果按本机执行记录判定。点击执行结果查看步骤与截图。','',
  '**已回放 '+first.filter(Boolean).length+' / '+ids.length+' 条，包含修订前的记录共 '+runs.length+' 次。** 初次执行通过 '+count(first,'pass')+' 条。最近一次通过 '+count(last,'pass')+' 条、失败 '+count(last,'fail')+' 条、阻塞 '+count(last,'blocked')+' 条'+(pending?'，另有 '+pending+' 条未结算':'')+'。业务验收通过 '+passed.length+' 条。','',
  '原表指纹 `'+snapshot.sha256+'`。报告统计截至 '+new Date().toLocaleString('sv-SE',{timeZone:'Asia/Hong_Kong'})+'（东八区）。','',
  '早期批次中标记为敏感的页面仅保留脱敏断言。新回放会尝试逐步取图。脚本结果、业务结论和连续稳定性分别统计。详见[验收范围与挂账](../../docs/b01.md)。','',
  '| 工程编号 | 原表行 | 目标 | 业务结论 | 首次执行 | 最近执行 | 最近截图 / 步骤 |',
  '|---|---:|---|---|---|---|---:|'];
for(const r of rows){
  const results=runs.filter(x=>x.caseId===r.id);
  const render=x=>x?link(r.id,x.runId,stage[x.result]):'未执行';
  const steps=results.length?loadRun(results.at(-1).runId).steps:[];
  lines.push('| '+[r.id,r.line,notes(r.feature),r.status,render(results[0]),render(results.at(-1)),steps.filter(s=>s.shot).length+' / '+steps.length].join(' | ')+' |');
}
lines.push('','## 稳定性验证','',
  '计划开始前固定参加脚本、版本、样本与五轮顺序。未入选单列。必须在两个时段内五次首轮均通过，且实际执行跨度至少 30 分钟。未执行或出现非通过均不达标。','');
const plans=readdirSync(dir).filter(f=>/^stability-\d+\.json$/.test(f)).sort();
if(!plans.length)lines.push('尚未登记稳定性计划。');
for(const file of plans){
  const p=JSON.parse(readFileSync(join(dir,file),'utf8'));
  lines.push('### '+file.slice(0,-5),'','应用 '+p.appVersion+' · 样本 '+p.sample+' · 脚本与资产指纹 `'+p.version+'`','',
    '| 脚本 | 时段一 ① | 时段一 ② | 时段二 ③ | 时段二 ④ | 时段二 ⑤ | 达标 |','|---|---|---|---|---|---|---|');
  const confirmed=[],issues=[];
  const proven=t=>p.app===sitApp&&verifiedTrial(p.app,t,loadBatch(t.batchId),loadRun(t.runId),hasImage);
  for(const id of p.ids){
    const trials=p.rounds.flat().filter(t=>t.id===id);
    const verified=trials.map(t=>{
      if(!t.runId)return t.status==='running'&&p.finished?'中断':stage[t.status]||'未执行';
      const run=runs.find(r=>r.runId===t.runId&&r.caseId===id);
      if(!run||run.result!==t.status||t.retries||t.status==='pass'&&!proven(t)){
        issues.push(t.id+' 第 '+t.round+' 次');
        return '待复核';
      }
      return link(id,t.runId,stage[t.status]);
    });
    const accepted=trials.length===5&&fivePasses(p,id,t=>verified[t.round-1]?.startsWith('[通过]'));
    if(accepted)confirmed.push(id);
    lines.push('| '+[id,...verified,accepted?'是':p.finished?'否':'待定'].join(' | ')+' |');
  }
  const trusted=confirmed.filter(id=>passed.includes(id));
  const finished=p.rounds.flat().filter(t=>t.finished);
  const done=p.finished?'已结束':'执行中';
  const local=time=>new Date(time).toLocaleString('sv-SE',{timeZone:'Asia/Hong_Kong'});
  lines.push('','计划于 '+local(p.created)+' 冻结'+(p.finished?'，'+local(p.finished)+' 结束':'')+'。本期设置自动重试次数为 0。');
  lines.push('','本期'+done+'，执行完毕 '+finished.length+' / '+p.ids.length*5+' 次。'+
    (p.finished?'连续 5/5 达标 '+confirmed.length+' / '+p.ids.length+' 条，同时通过业务验收的有 '+trusted.length+' 条'+(trusted.length?'（'+trusted.join('、')+'）':'')+'。':'结束后再评定是否达标。'));
  if(issues.length)lines.push('','以下记录需要复核批次、执行和留证数据。'+issues.join('、')+'。');
  lines.push('','未入选本期的脚本有 '+ids.filter(x=>!p.ids.includes(x)).join('、')+'。','');
}
lines.push('## 逐条核对及复验条件','');
for(const r of rows){
  lines.push('### '+r.id+' · '+r.feature,'','原表第 '+r.line+' 行。前提为'+r.prerequisite+'。','',
    r.steps.join(' → '),'','预期为'+r.expected+'。','',r.note,'');
  for(const run of runs.filter(s=>s.caseId===r.id)){
    const detail=loadRun(run.runId);
    const evidence=detail.steps.flatMap(s=>s.assertions?.filter(a=>a.fact==='business_check'&&a.ok).map(a=>a.value)??[]);
    const missing=detail.steps.filter(s=>s.shot&&!hasImage(run.runId,s.shot));
    if(missing.length)evidence.push('有 '+missing.length+' 张图片缺失或文件异常，需复核');
    const time=new Date(run.time).toLocaleString('sv-SE',{timeZone:'Asia/Hong_Kong'});
    lines.push('- '+time+'　'+link(r.id,run.runId,stage[run.result]+' · '+run.runId)+'　'+notes([...new Set([...evidence,detail.meta.reason].filter(Boolean))].join('。')));
  }
  lines.push('');
}
const file=join(dir,'report.md');
writeFileSync(file,lines.join('\n')+'\n');
console.log(file,{cases:rows.length,runs:runs.length,plans:plans.length});
