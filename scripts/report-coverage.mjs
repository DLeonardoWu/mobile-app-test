import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { coverage } from '../src/coverage.ts';
import { reportsDir } from '../src/record.ts';
import { caseRows } from '../src/panel.ts';

const data = coverage();
if (!data) throw new Error('未找到案例目录');
const directory = join(reportsDir(), 'coverage', data.date);
mkdirSync(directory, { recursive: true });
const fmt = value => String(value).replaceAll('|', '\\|').replace(/\s+/g, ' ');
const table = (columns, rows) => [columns, columns.map(() => '---'), ...rows]
  .map(values=>'| ' + values.map(fmt).join(' | ') + ' |').join('\n');
const summary = Object.keys(data.counts);
const batches = [...new Set(data.rows.map(row=>row.batch))];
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
  '## 历史人工验收关联',
  '下列历史报告与工程脚本按编号关联，不计为新增执行。工程最近结果与历史验收可能覆盖不同范围。',
  table(['目标','脚本','批次','来源','人工验收依据','工程最近结果'],
    data.rows.flatMap(r=>r.priorChecks.map(p=>[r.id,r.scriptId,p.round,p.source,p.note,r.lastResult??'未执行']))),
  '## 工程沉淀',
  '最近一次脚本入库新增 ' + data.added + ' 个脚本。真机核查批次和脚本新增批次不同，以下按目标编号列出本次新增脚本。',
  table(['目标编号','工程脚本','脚本名称','沉淀状态','工程执行次数','工程最近结果'],
    data.rows.filter(r=>r.added).map(r=>[r.id,r.scriptId,r.script,r.stage,r.runs,r.lastResult??'暂无'])),

  `目标用例 ${data.total} 条，已匹配脚本 ${data.authored} 条，已建流程 ${data.flows} 条，回放预检通过 ${data.ready} 条。当前范围内待编写 ${data.inScope-data.scopedAuthored} 条。`,
  '人工核对、自动预检和真机业务结论分别记录。见[目标用例建设说明](../../../docs/targets.md)。',
  '## 累计结果',
  '参阅[第八批真机记录](../../../docs/round8.md)、[第七批真机记录](../../../docs/round7.md)、[第六批真机记录](../../../docs/round6.md)、[第五批核查与限额恢复记录](../../../docs/coverage.md)及[协议缺陷记录](../../../docs/bugs/BUG-2026-12-15-01-agreements.md)。',
  table(['原表推进批次','合计',...summary],[...batches.map(batch=>{
    const rows = data.rows.filter(row=>row.batch===batch);
    return [batch,rows.length,...summary.map(s=>rows.filter(row=>row.status===s).length)];
  }),['合计',data.total,...summary.map(s=>data.counts[s])]]),
  `同号脚本 ${data.numbered} 条，编号或目标冲突 ${data.conflicts} 条，优先采用经核对的替代脚本，静态预检通过 ${data.ready} 条。`,
  '## 原表逐行结论',
  table(['行','编号','模块','原表功能点与案例名','优先级','分级','批次','核查结果','分类','证据与待补条件','关联脚本','沉淀状态','同号冲突','工程预检'],
    data.rows.map(r=>[r.line,r.id,r.module,[r.feature,r.title].filter(Boolean).join(' / '),r.priority,r.grade,r.batch,r.status,r.category,r.note,r.scriptId??'—',r.stage,r.conflict??'—',r.preflight])),
  '## 全部工程脚本预检',
  table(['编号','脚本标题','预检或首个阻塞原因'],caseRows().map(r=>[r.id,r.title,r.replayErrors[0]??'预检通过'])),
];
writeFileSync(join(directory, 'report.md'), notes.join('\n\n')+'\n');
console.log({directory,total:data.total,counts:data.counts,latest:data.latest,ready:data.ready,authored:data.authored,flows:data.flows,numbered:data.numbered,conflicts:data.conflicts});
