// 只读核验正式目标与工程资产的对应关系。不会连接设备，不将预检当成执行。
import assert from 'node:assert/strict';
import { coverage,reportTargets } from '../src/coverage.ts';
import { existsSync } from 'node:fs';
import { listCaseFiles, manualHistory } from '../src/panel.ts';
import { validateCase } from '../src/validate.ts';
import { loadFlow } from '../src/assetlib.ts';
import { toAssertion } from '../src/preflight.ts';

import { sectionApp, sections } from '../src/sections.ts';
import { planBatch } from '../src/batch.ts';
import { readBatch } from '../src/readBatch.ts';
const data = coverage();
assert.ok(data, '目标目录不存在');
const files = new Map(listCaseFiles().filter(c => c.app === 'cn.gov.pbc.dcep').map(c => [c.id,c.raw]));
const reportMap=reportTargets([...files].map(([caseId,raw])=>({caseId,app:raw.app})));
const seen = new Set();
const progress = {};
let steps = 0;
for (const row of data.rows) {
  const { id, scriptId } = row;
  assert.ok(row.line === row.number + 1, id + ' 与来源行不符');
  assert.ok(Array.isArray(row.steps) && row.steps.length > 0, id + ' 未提取步骤');
  for (const text of [row.entry,row.prerequisite,row.expected,...row.steps]) {
    assert.ok(typeof text === 'string' && text.trim(), id + ' 缺少验收条件');
  }
  steps += row.steps.length;
  progress[row.stage] = (progress[row.stage] || 0) + 1;
  const tested = ['通过','失败','部分验证'].includes(row.status);
  if (tested || row.added) assert.ok(scriptId && row.hasFlow, id + ' 已核查或新增，需同步建立脚本和流程');
  if (!scriptId) continue;
  const target=reportMap.get(scriptId);
  for(const key of ['id','line','title','module','feature','prerequisite','entry','steps','expected','caution','criterion','desktopTitle','sourceConflict','queue','audit','note','status'])assert.deepEqual(target?.[key],row[key],id+' 报告与目标字段不同 '+key);
  assert.ok(row.audit&&row.audit.scope!=='映射待更新'&&row.audit.steps.length===row.steps.length,id+' 缺少原表步骤对照');
  assert.ok(!seen.has(scriptId), id + ' 与其他目标重复使用脚本');
  seen.add(scriptId);
  const source = files.get(scriptId);
  assert.ok(source && validateCase(source).ok, scriptId + ' 源文件无效');
  for (const [i,mapping] of row.audit.steps.entries()) {
    const matched = /第 (\d+) 步/.exec(mapping);
    if (matched) assert.ok(Number(matched[1]) >= 1 && Number(matched[1]) <= source.steps.length,
      id + ' 原表第 ' + (i+1) + ' 步指向无效的脚本步骤');
  }
  const flow = loadFlow(source.app,scriptId);
  assert.equal(flow?.id,scriptId, scriptId + ' 缺少流程资产');
  assert.equal(flow.intent_steps.length,source.steps.length,scriptId + ' 步数不同');
  for (const [index,step] of source.steps.entries()) {
    const actual = flow.intent_steps[index];
    const expected = step.action === 'assert' ? [step.assertion] : step.expect;
    const label = scriptId + ' / ' + step.id;
    assert.ok(expected?.length, label + ' 缺少断言');
    if (actual.stepId) assert.equal(actual.stepId,step.id,label);
    if (typeof step.ai === 'string') assert.equal(actual.intent,step.ai,label);
    for (const a of expected) {
      assert.ok(actual.assertions?.some(saved =>
        Object.entries(toAssertion(a)).every(([k,v])=> v === undefined || saved[k] === v)), label + ' 断言未同步');
      if (a.type === 'manualCheck') assert.ok(!row.ready && row.preflight.includes('人工核对'), label + ' 缺少回放拦截');
    }
  }
}
for (const [id, history] of manualHistory('cn.gov.pbc.dcep')) {
  assert.ok(seen.has(id), id+' 历史记录未对应有效的目标脚本');
  for (const item of history) assert.ok(existsSync(item.source), id+' 缺少原始验收报告');
}
console.log({targets:data.total,steps,authored:data.authored,flows:data.flows,added:data.added,progress});

// 分段只运行后端声明的动作。覆盖数按目标去重，同时报告共享检查个数。
readBatch(() => {
  const plan = (ids,app=sectionApp) => planBatch({app,ids,web:true,retries:0});
  const partial = new Set();
  for (const id of ['CASE-010','CASE-053']) {
    const steps = files.get(id).steps;
    const choices = steps.flatMap(s => s.actions).filter(a=>a.type==='tap')
      .map(a=>a.target).filter(t=>[t.text,t.textContains].some(v=>v?.startsWith('浙商银行')));
    assert.equal(choices.length,3,id);
    assert.ok(choices.every(t=>t.index===undefined),id);
    assert.equal(steps.flatMap(s=>s.expect).filter(a=>a.type==='documentBody').length,2,id);
    assert.ok(steps.flatMap(s=>s.actions).every(a=>a.type!=='tap'||!['同意并开通','移除银行卡'].includes(a.target.text)),id);
  }
  assert.equal(new Set(sections.map(s=>s.id)).size,sections.length);
  for (const s of sections) {
    assert.equal(plan([s.id])[0].status,'queued',s.id);
    assert.ok(s.remaining && s.scope && s.start && s.targets.length);
    for (const t of s.targets) {
      if (data.rows.some(r=>r.scriptId===t && ((r.canRun && r.sitEffect)||r.fundGroup))) continue;
      assert.ok(!partial.has(t),t);
      const row = data.rows.find(r=>r.scriptId===t);
      assert.ok(row && row.status!=='暂跳' && !row.canRun,t);
      partial.add(t);
    }
    for (const step of s.steps) for (const a of step.actions) {
      if (a.type==='tap') {
        assert.ok(a.guard);
        assert.doesNotMatch(a.target.text || a.target.textContains || '',/仍要注销|同意并开通|确认挂失|移除银行卡|立即转钱|确定|提交/);
      }
    }
  }
  assert.equal(plan(['CHECK-UNKNOWN'])[0].status,'blocked');
  assert.equal(plan([sections[0].id],'com.example')[0].status,'blocked');
  assert.equal(plan([sections[0].id,sections[1].id])[0].status,'blocked');
  for (const id of ['CASE-101','CASE-110','CASE-124','CASE-126']) assert.equal(plan([id])[0].status,'blocked');
  console.log({sections:sections.filter(s=>s.targets.some(t=>partial.has(t))).length,partial:partial.size,paired:data.rows.filter(r=>r.fundGroup).length,full:data.rows.filter(r=>r.canRun).length});
});
