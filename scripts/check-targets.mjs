// 只读核验正式目标与工程资产的对应关系。不会连接设备，不将预检当成执行。
import assert from 'node:assert/strict';
import { coverage } from '../src/coverage.ts';
import { existsSync } from 'node:fs';
import { listCaseFiles, manualHistory } from '../src/panel.ts';
import { validateCase } from '../src/validate.ts';
import { loadFlow } from '../src/assetlib.ts';
import { toAssertion } from '../src/preflight.ts';

const data = coverage();
assert.ok(data, '目标目录不存在');
const files = new Map(listCaseFiles().filter(c => c.app === 'cn.gov.pbc.dcep').map(c => [c.id,c.raw]));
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
  assert.ok(!seen.has(scriptId), id + ' 与其他目标重复使用脚本');
  seen.add(scriptId);
  const source = files.get(scriptId);
  assert.ok(source && validateCase(source).ok, scriptId + ' 源文件无效');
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
