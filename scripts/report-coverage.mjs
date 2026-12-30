import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { coverage } from '../src/coverage.ts';
import { reportsDir } from '../src/record.ts';
import { caseRows } from '../src/panel.ts';
import { sectionApp, sections } from '../src/sections.ts';
import { localFunds } from '../src/sitLedger.ts';
import { listRuns } from '../src/caseReports.ts';

const data = coverage();
if (!data) throw new Error('未找到案例目录');
const directory = join(reportsDir(), 'coverage', data.date);
mkdirSync(directory, { recursive: true });
const fmt = value => String(value).replaceAll('|', '\\|').replace(/\s+/g, ' ');
const table = (columns, rows) => [columns, columns.map(() => '---'), ...rows]
  .map(values=>'| ' + values.map(fmt).join(' | ') + ' |').join('\n');
const summary = Object.keys(data.counts);
const batches = [...new Set(data.rows.map(row=>row.batch))];
const allRuns = listRuns().filter(r=>r.app===sectionApp);
const scripted = data.rows.filter(r=>r.status!=='暂跳' && r.scriptId);
const playable = scripted.filter(r=>r.canRun);
const pairs=scripted.filter(r=>r.fundGroup);
const partial = scripted.filter(r=>!r.canRun && !r.fundGroup && sections.some(s=>s.targets.includes(r.scriptId)));
const partialChecks = sections.filter(s=>partial.some(r=>s.targets.includes(r.scriptId)));
const funds = localFunds();
const labels={pass:'通过',fail:'失败',blocked:'阻塞',running:'进行中'};
const latest=state=>playable.filter(row=>row.lastReplay?.result===state).length;
const replayTable=table(['目标','细化表案例','脚本','本次可执行范围','最近自动回放','原表验收','本机步骤报告'],playable.map(r=>{
  const run=r.lastReplay;
  const link=run?`[${run.steps} 步](http://127.0.0.1:8090/#reports/report/${encodeURIComponent(run.runId)}/${encodeURIComponent(r.scriptId)})`:'—';
  return [r.id,r.module+' · '+r.title,r.script,r.criterion??r.replayScope??'见脚本步骤',run?labels[run.result]??run.result:'未执行',r.status,link];
}));
const replaySummary=`最近自动回放通过 ${latest('pass')} 条、失败 ${latest('fail')} 条、阻塞 ${latest('blocked')} 条、进行中 ${latest('running')} 条，尚无自动记录 ${playable.filter(r=>!r.lastReplay).length} 条。原表验收通过 ${playable.filter(r=>r.status==='通过').length} 条。人工记录不覆盖自动结果。`;
const awaitingEvidence=scripted.filter(r=>r.merchantCheck);
const evidenceTable=awaitingEvidence.length ? ['## 元管家商户凭证预检',
  '以下项目只比对现有材料，尚需真机核验通知与跳转，不计入自动回放。',
  table(['目标','场景','当前凭证'],awaitingEvidence.map(r=>[r.id,r.feature,r.merchantCheck]))] : [];
const joint=data.rows.filter(r=>r.sampleCheck);
if(joint.length) evidenceTable.push('## 现金红包与钱包快付联调凭证',
  `共 ${joint.length} 条，${joint.filter(r=>!r.sampleCheck.matched).length} 条待补或核对。凭证预检只核对登记字段，不计入脚本执行。`,
  table(['目标','业务','待核条件','凭证预检','独立回归'],joint.map(r=>[
    r.id,r.sampleCheck.family,r.sampleCheck.need,r.sampleCheck.message,r.canRun?'可执行限定检查':'未接入'])));
const backlog=data.rows.filter(r=>r.stage==='待编写');
const grouped=new Map();
for(const row of data.rows.filter(r=>r.stage==='待编写'||r.receiptCheck&&!r.receiptCheck.matched)){
  const group=row.receiptCheck?.family??row.dependency?.group??'待分类';
  if(!grouped.has(group))grouped.set(group,[]);
  grouped.get(group).push(row.id);
}
const w=data.inventory;
const inventoryText=[
  '## 待编写和待补凭证用例的测试数据',
  `浙商银行 SIT 登记钱包 ${w.total} 个，一类 ${w.first} 个、二类 ${w.second} 个、三类 ${w.third} 个、四类 ${w.fourth} 个，等级待核 ${w.unknown} 个。境外钱包登记 ${w.foreign} 个。排除不完整或重复登记 ${w.excluded} 个。`,
  `二类钱包中，已登记单卡 ${w.single} 个、双卡 ${w.double} 个。快付有签约 ${w.quickSigned} 个、明确为零 ${w.quickEmpty} 个，余下 ${w.total-w.quickSigned-w.quickEmpty} 个钱包签约数未知。未填字段不按零统计。`,
  !funds?'本机没有资金台账，订单数未知。':funds.issues.length?'资金台账待核对，暂不统计订单。':
    `历史台账中，钱包端结算 ${funds.entries.filter(r=>r.state==='钱包端已结算').length} 笔、双方核对 ${funds.matched} 笔、未扣款 ${funds.cleared} 笔。资金往返按每个方向计数，不能替代缴费或商户订单。`,
  `待编写 ${backlog.length} 条，待补历史凭证 ${playable.filter(r=>r.receiptCheck&&!r.receiptCheck.matched).length} 条。每条按首要条件计一次。清单只核对登记字段，不能作为执行或验收结果。`,
  table(['主要条件','条数','目标'],[...grouped].map(([group,ids])=>[group,ids.length,ids.join('、')]))
];
evidenceTable.push(...inventoryText);
const audit=data.rows.filter(r=>r.dependency||r.receiptCheck||r.stage==='待编写');
writeFileSync(join(directory,'data-dependencies.md'),[
  '# 目标测试用例数据核对',
  `${data.date} · 第 ${data.latest?.round??'—'} 批后。共 ${audit.length} 条，含已接入脚本且仍需核对业务条件的条目。`,
  ...inventoryText,'## 逐条核对',
  table(['行','目标','关联脚本','题名','工程状态','原表验收','首要条件','所需数据','现有证据或缺口'],audit.map(r=>[
    r.line,r.id,r.scriptId??'—',r.title,r.stage,r.status,r.dependency?.group??r.receiptCheck?.family??'待分类',r.sampleCheck?.need??r.receiptCheck?.need??r.dependency?.need??r.prerequisite??'待核实',
    [r.dependency?.snapshot,r.receiptCheck?.message??r.sampleCheck?.message,r.note].filter(Boolean).join('。')]))
].join('\n\n')+'\n');
evidenceTable.push('[逐条核对测试数据](data-dependencies.md)');
const historic=playable.filter(r=>r.receiptCheck);
if(historic.length){
  evidenceTable.push('## 历史凭证专项回归',
    `独立脚本中有 ${historic.length} 条需要历史凭证，当前 ${historic.filter(r=>!r.receiptCheck.matched).length} 条材料待补。启动后先核对设备和钱包，缺少原单或回执时即停止。业务页执行和原表验收分别统计。`,
    table(['目标','专项','分支条件','当前凭证检查','最近自动回放'],historic.map(r=>[
      r.id,r.receiptCheck.family,r.receiptCheck.need,r.receiptCheck.message,labels[r.lastReplay?.result]??'未执行'])));
}
const failedRows=playable.filter(r=>r.lastReplay?.result==='fail');
if(failedRows.length){
  evidenceTable.unshift('## 最近自动失败明细',
    table(['目标','失败断言分类','原表验收','步骤报告'],failedRows.map(r=>[
      r.id,r.lastReplay.failure??'待核实',r.status,
      `[查看](http://127.0.0.1:8090/#reports/report/${encodeURIComponent(r.lastReplay.runId)}/${encodeURIComponent(r.scriptId)})`])));
}
const blockedRows=playable.filter(r=>r.lastReplay?.result==='blocked');
if(blockedRows.length){
  const groups=new Map();
  for(const r of blockedRows){
    const key=r.lastReplay.blocker||'其他待核实';
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(r.id);
  }
  evidenceTable.unshift('## 最近自动阻塞明细','按各目标最近一次自动报告的停点分组，原表验收另列。',
    table(['阻塞原因','数量','目标编号'],[...groups].map(([k,ids])=>[k,ids.length,ids.join('、')])));
}
const notes = [
  '# 目标用例沉淀与执行记录',
  `${data.date}　测试用例表-细化.xlsx　工作表「测试用例」　共 ${data.total} 条。原表行号含表头。`,
  `源文件 SHA-256　${data.sha256}`,
  `本轮纳入 ${data.inScope} 条，暂跳 ${data.counts['暂跳']} 条。下表为累计结论。`,
  '通过和失败表示已能判定目标。部分验证表示已运行部分步骤，仍缺少业务断言。阻塞表示缺少前提。暂跳表示本轮不纳入执行范围，未执行表示仍待安排。静态预检只反映当前脚本状态。相同链路可供多条案例参考。',
  ...(data.latest ? [
    '## 第 ' + data.latest.round + ' 批核查明细',
    '本批含复核共 ' + data.latest.total + ' 条，已计入下方累计结果。',
    table(['编号','原表案例','结论','核查依据'],data.rows.filter(r=>r.checked).map(r=>[r.id,r.title,r.status,r.note])),
  ] : []),
  '## 目标脚本的管理台回放范围',
  `已关联 ${scripted.length} 条。可独立回归 ${playable.length} 条，限资金往返 ${pairs.length} 条，仅能分段检查 ${partial.length} 条，尚需人工 ${scripted.length-playable.length-pairs.length-partial.length} 条。其中 ${playable.filter(r=>r.replayScope).length} 条标注了限定范围，自动通过仅表示该范围的检查成立。`,
  '### 可单条回放的脚本',
  replaySummary,
  replayTable,
  ...(partialChecks.length?['### 分段检查范围',
  table(['分段检查','关联脚本','实际检查','未覆盖','最近分段结果'], partialChecks.map(s=>[
    s.title,s.targets.filter(t=>partial.some(r=>r.scriptId===t)).join('、'),s.scope,s.remaining,allRuns.find(r=>r.caseId===s.id)?.result??'未验证']))]:[]),
  ...(funds ? ['## 本轮 SIT 资金核对',
    `台账累计 ${funds.spent} 分，回转计入总额，${funds.remaining===null?'存在未核实事项':'剩余 '+funds.remaining+' 分'}。共 ${funds.matched} 笔已记录双方核对，${funds.cleared} 笔未扣款。仅核查本机台账，未独立核对银行侧账户。`,
    ...(funds.evidence?[`金额栏回读 0.01 元并关闭页面，未提交，余额未变。第八批应用保存的图片元数据${funds.evidence.media?'与原记录一致':'未确认'}。检查时间 ${funds.evidence.at}。`]:[]),
    ...funds.issues, table(['记录','核对结果'],funds.entries.map(e=>[e.id,e.state]))] : []),
  '## 历史人工验收关联',
  '下列历史报告与工程脚本按编号关联，不计为新增执行。工程最近结果与历史验收可能覆盖不同范围。',
  table(['目标','脚本','批次','来源','人工验收依据','工程最近结果'],
    data.rows.flatMap(r=>r.priorChecks.map(p=>[r.id,r.scriptId,p.round,p.source,p.note,r.lastResult??'未执行']))),
  '## 工程沉淀',
  ...(data.added?[
    '本批新增 ' + data.added + ' 个脚本。下表按目标编号列出。',
    table(['目标编号','工程脚本','脚本名称','沉淀状态','工程执行次数','工程最近结果'],
      data.rows.filter(r=>r.added).map(r=>[r.id,r.scriptId,r.script,r.stage,r.runs,r.lastResult??'暂无']))
  ]:['本批复查已有脚本，新增 0 个。']),

  `目标用例 ${data.total} 条，已匹配脚本 ${data.authored} 条，已建流程 ${data.flows} 条，回放预检通过 ${data.ready} 条。当前范围内待编写 ${data.pending} 条，另有 ${data.unresolved} 条编号冲突。`,
  '人工核对、自动预检和真机业务结论分别记录。见[目标用例建设说明](../../../docs/targets.md)。',
  '## 累计结果',
  '参阅[第八批真机记录](../../../docs/round8.md)、[第七批真机记录](../../../docs/round7.md)、[第六批真机记录](../../../docs/round6.md)、[第五批核查与限额恢复记录](../../../docs/coverage.md)及[协议缺陷记录](../../../docs/bugs/BUG-2026-12-15-01-agreements.md)。',
  table(['原表推进批次','合计',...summary],[...batches.map(batch=>{
    const rows = data.rows.filter(row=>row.batch===batch);
    return [batch,rows.length,...summary.map(s=>rows.filter(row=>row.status===s).length)];
  }),['合计',data.total,...summary.map(s=>data.counts[s])]]),
  `同号脚本 ${data.numbered} 条，有编号冲突记录 ${data.conflicts} 条，仍未关联 ${data.unresolved} 条。优先采用经核对的替代脚本，静态预检通过 ${data.ready} 条。`,
  ...evidenceTable,
  '## 原表逐行结论',
  table(['行','编号','模块','原表功能点与案例名','优先级','分级','批次','核查结果','分类','证据与待补条件','关联脚本','沉淀状态','同号冲突','工程预检'],
    data.rows.map(r=>[r.line,r.id,r.module,[r.feature,r.title].filter(Boolean).join(' / '),r.priority,r.grade,r.batch,r.status,r.category,r.note,r.scriptId??'—',r.stage,r.conflict??'—',r.preflight])),
  '## 全部工程脚本预检',
  table(['编号','脚本标题','预检或首个阻塞原因'],caseRows().map(r=>[r.id,r.title,r.fundGroup?'限资金往返，检查本机台账':r.replayErrors[0]??'预检通过'])),
];
writeFileSync(join(directory, 'report.md'), notes.join('\n\n')+'\n');
const brief=[
  '# 移动端测试回归情况汇报',
  `${data.date} · 第 ${data.latest?.round??'—'} 批后 · 隔离 SIT`,
  `目标 ${data.total} 条，暂跳 ${data.counts['暂跳']} 条，当前范围 ${data.inScope} 条。已探索 ${data.counts['通过']+data.counts['失败']+data.counts['部分验证']} 条，目标验收通过 ${data.counts['通过']} 条。`,
  `关联脚本 ${scripted.length} 条，其中可单条回放 ${playable.length} 条，限资金往返 ${pairs.length} 条，仅可分段 ${partial.length} 条，尚需人工 ${scripted.length-playable.length-pairs.length-partial.length} 条。`,
  `待编写 ${data.pending} 条，另有 ${data.unresolved} 条编号冲突。`,
  '## 单条回放',
  replaySummary, replayTable,
  ...evidenceTable,
  '## 本批核查',
  table(['目标','原表验收','依据'],data.rows.filter(r=>r.checked).map(r=>[r.id,r.status,r.note])),
  '[管理台](http://127.0.0.1:8090/#coverage) · [完整覆盖报告](report.md)',
];
writeFileSync(join(directory,'regression-brief.md'),brief.join('\n\n')+'\n');
console.log({directory,total:data.total,counts:data.counts,latest:data.latest,ready:data.ready,authored:data.authored,flows:data.flows,numbered:data.numbered,conflicts:data.conflicts});
