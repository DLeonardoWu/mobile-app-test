// 只读本机的最新自动报告。按实际有记录的步骤统计，旧报告不补图、不重跑。
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {reviewEvidence} from '../src/reviewEvidence.ts';
import {join} from 'node:path';
import {reportTargets} from '../src/coverage.ts';
import {caseRows} from '../src/panel.ts';
import {loadRun,runDir,reportsDir} from '../src/record.ts';
import {auditGroups} from '../src/caseDisposition.ts';
import {reviewPlan} from '../src/reviewPlan.ts';
import {attachmentIssue,hasAttachment,isFallback} from '../src/shotEvidence.ts';

const cases=new Map(caseRows().map(c=>[c.id,c]));
const targets=reportTargets([...cases.values()].map(c=>({caseId:c.id,app:c.app})));
const count=new Map(), reasons=new Map();
const plus=(m,k)=>m.set(k,(m.get(k)??0)+1);
const rows=[],used=new Set(),identical=new Map();
const safe=s=>String(s).replaceAll('|','｜').replace(/[\r\n]/g,' ');
for(const group of auditGroups){
  for(const id of group.ids){
    const source=reviewPlan.reviewEvidence[id]?.caseId||id;
    // 旧编号是同一业务的入口，不能在后续批次重复计算同一脚本。
    if(used.has(source)){
      rows.push([group.id,id,'同一脚本 '+source,'见首次记录','不重复统计','—','—']);continue;
    }
    used.add(source);
    const file=cases.get(source);
    const goal=targets?.get(source);
    const eligible=!goal?.queue&&file?.singleWeb&&file.sedimented&&!file.manualChecks&&!file.replayErrors.length;
    const replay=file?.lastReplay;
    const run=replay&&loadRun(replay.runId);
    const recorded=run&&run.meta.result!=='running'?run.steps:[];
    const gaps=new Map(),fallback=[];
    let shots=0;
    if(eligible)plus(count,'有单条执行入口');
    for(const step of recorded){
      plus(count,'已记录步骤');
      if(hasAttachment(runDir(replay.runId),step.shot)){
        shots++;plus(count,'主截图文件有效');
        const key=createHash('sha256').update(readFileSync(join(runDir(replay.runId),step.shot))).digest('hex');
        if(!identical.has(key))identical.set(key,new Map());
        identical.get(key).set(source,source+' 第 '+step.seq+' 步');
        if(isFallback(step)){fallback.push(step.seq);plus(count,'同一步替代画面');}
      }else{
        const why=step.shot?attachmentIssue(runDir(replay.runId),step.shot):step.shotReason||'未记录原因';
        if(!gaps.has(why))gaps.set(why,[]);
        gaps.get(why).push(step.seq);
        plus(count,'缺图步骤');plus(reasons,why);
      }
    }
    const status=!run?'无自动报告':run.meta.result==='running'?'运行中':!recorded.length?'无步骤':
      gaps.size?'存在缺图':fallback.length?'有替代画面':'已记录步骤均有主图';
    plus(count,status);
    const parts=[...gaps].map(([why,indices])=>'第 '+indices.join('、')+' 步，'+safe(why));
    if(fallback.length)parts.push('第 '+fallback.join('、')+' 步保留同一步替代画面');
    const proof=recorded.length?reviewEvidence(replay.runId,file.app,source):undefined;
    if(proof?.stepsComplete)plus(count,'自动通过且原图齐全');
    if(proof?.unmatched.length)parts.push('当前脚本第 '+proof.unmatched.join('、')+' 步未匹配');
    if(proof?.invalid.length)parts.push('无效或归属不符的步骤 '+proof.invalid.join('、'));
    if(proof?.failed.length)parts.push('未通过或缺少当前断言的步骤 '+proof.failed.join('、'));
    const link=run?'['+source+'](http://127.0.0.1:8090/#reports/report/'+replay.runId+'/'+source+')':source;
    rows.push([group.id,link,safe(goal?goal.module+' · '+goal.title:file?.title||'缺少脚本'),eligible?'有':'无',proof?.stepsComplete?'自动通过且原图齐全':status,
      proof?proof.original.length+'/'+proof.total:'—',parts.join('。')||'—']);
  }
}
const collision={},marked=new Set();
for(const [hash,group] of identical){
  if(group.size<=1)continue;
  for(const source of group.keys()){
    const runId=cases.get(source).lastReplay.runId;
    (collision[runId]??={})[hash]=[...group.keys()];
    marked.add(source);
  }
}
for(const row of rows){
  const source=row[1].match(/^\[([^\]]+)\]/)?.[1];
  if(!source)continue;
  if(marked.has(source)){
    if(row[4]==='自动通过且原图齐全')plus(count,'自动通过且图齐但同图待核');
    row[6]=(row[6]==='—'?'':row[6]+'。')+'有跨脚本相同画面，需核实采集来源';
  }else if(row[4]==='自动通过且原图齐全')plus(count,'独立通过且原图齐全，未发现跨脚本同图');
}
const table=(heads,items)=>['| '+heads.join(' | ')+' |','|'+heads.map(()=>'---').join('|')+'|',...items.map(row=>'| '+row.join(' | ')+' |')];
const when=new Date().toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
const content=['# 复核脚本的单条执行入口与截图核查','',when+' · 共 '+rows.length+' 个复核编号，含旧编号映射。每条取本机最近的自动回放，点击编号可查看原报告。','',
  '入口按管理台用例页的静态预检统计。真机、数据和起始页仍需满足脚本要求。人工登记、业务结论、是否能启动是三项不同判断。','',
  '统计按 '+used.size+' 个不同的现行脚本去重。截图情况统计报告实际记录的步骤，原图比例按当前脚本总步数计算。核查逐步比对断言，替代图和手工补核不计入原图。自动通过仅表示脚本定义的检查通过。','',
  '## 不同脚本中内容完全一致的主图','',
  '同一静态页面可能产生相同画面，须结合执行编号、采集信息和时间判断来源。','',
  ...[...identical.values()].filter(m=>m.size>1).map(m=>'- '+[...m.values()].join('、')),'',
  ...table(['统计项','数量'],[...count]),'','## 缺图原因','',...table(['报告中的原因','步骤数'],[...reasons].sort((a,b)=>b[1]-a[1])),
  '','## 逐条明细','',...table(['批次','报告','标题','单条执行','截图情况','原图/当前步骤','需要核对'],rows),''].join('\n');
const dir=join(reportsDir(),'review-progress');
mkdirSync(dir,{recursive:true});
writeFileSync(join(dir,'same-images.json'),JSON.stringify(collision));
writeFileSync(join(dir,'replay-evidence.md'),content);
console.log(rows.length,Object.fromEntries(count),Object.fromEntries(reasons));
