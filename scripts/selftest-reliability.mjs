import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = mkdtempSync(join(tmpdir(), 'mtest-reliability-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const state = join(root, 'mock.json');
Object.assign(process.env, {
  MTEST_ADB: resolve('scripts/mock-adb.cmd'), MTEST_ASSETS_DIR: join(root, 'assets'),
  MTEST_REPORTS_DIR: join(root, 'reports'), MTEST_DATA_FILE: join(root, 'data.yaml'), MTEST_MOCK_STATE: state,
});
const { saveFlow, loadPageMap, savePageMap, applyStepOutcomes, clearCache } = await import('../src/assetlib.ts');
const { runReplay } = await import('../src/replayRun.ts');
const { addStep, startRun, finishRun, loadRun, runDir } = await import('../src/record.ts');
const { toFlowAsset } = await import('../src/commands/asset.ts');
const { looksLikeInput } = await import('../src/preflight.ts');
const { standardizeCase } = await import('../src/standardize.ts');
const { listRuns } = await import('../src/caseReports.ts');
const app = 'com.example';
const flow = { id: 'TEST-01', app, preconditions: { app: { state: 'keep' } }, observations: [], assertions: [] };
const anchor = { kind: 'resource-id', value: 'btn_go', hits: 1, misses: 0 };
const go = { intent: 'go', page: 'home', anchors: [anchor], assertions: [{ fact: 'text_visible', value: '详情页' }] };
const gesture = { intent: 'tap', action: { type: 'tap', x: 10, y: 10 }, assertions: [{ fact: 'text_visible', value: '成功' }] };
async function run(steps, opts = {}, extra = {}) {
  saveFlow({ ...flow, intent_steps: steps, ...extra });
  const result = await runReplay(extra.app ?? app, flow.id, 'mock-1', { assertionTimeoutMs: 0, stepTimeoutMs: 2500, ...opts });
  const saved = loadRun(result.runId);
  assert.equal(saved.meta.result, result.ok ? 'pass' : result.blocked ? 'blocked' : 'fail');
  assert.equal(saved.meta.source, 'replay');
  assert.equal(listRuns().find(r => r.runId === result.runId).result, saved.meta.result);
  return result;
}
assert.equal(looksLikeInput('点击交易记录入口'), false);
assert.equal(looksLikeInput('录入账号'), true);
assert.ok((await run([])).blocked);
assert.ok((await run([{ ...go, assertions: [] }])).blocked);
const skipped = await run([go, { intent: 'missing', assertions: go.assertions }], { skipUnanchored: true });
assert.ok(skipped.blocked && !skipped.ok);
assert.match(readFileSync(join(runDir(skipped.runId), 'report.md'), 'utf8'), /阻塞/);
assert.ok((await run([go, { ...go, input: { type: 'text', ref: 'bad' } }])).blocked);
assert.ok((await run([go], {}, { app: 'com.other' })).blocked);
assert.equal(existsSync(state), false, 'preflight failures must not send actions');
const manual = startRun('manual');
addStep(manual, 'first', 'fail');
assert.equal(finishRun(manual, 'pass'), 'fail');
assert.equal(finishRun(startRun('empty'), 'pass'), 'blocked');
assert.throws(() => addStep(manual, 'late', 'pass'));
const c = { ...flow, schemaVersion: '1.0', title: 'demo', steps: [
  { id: 'go', ai: 'go', expect: [{ type: 'textVisible', text: '详情页' }] },
  { id: 'verify', action: 'assert', assertion: { type: 'textVisible', text: 'missing' } },
] };
const converted = toFlowAsset(c);
assert.equal(converted.intent_steps[1].assertOnly, true);
assert.equal(toFlowAsset({ ...c, steps: [{ id: 'back', action: 'back' }] }).intent_steps.length, 1);
writeFileSync(state, JSON.stringify({ screen: 'home', title: '未成功' }));
const neg = await run([gesture]);
assert.equal(neg.ok, false);
assert.equal(neg.steps[0].assertions[0].ok, false);
const contain = await run([{ ...gesture, assertions: [{ fact: 'text_contains', value: '成功' }] }]);
assert.ok(contain.ok);
const badActivity = await run([{ intent: 'check', assertOnly: true, assertions: [{ fact: 'activity_equals', value: 'omeActivity' }] }]);
assert.equal(badActivity.ok, false);
writeFileSync(state, JSON.stringify({ screen: 'home', pendingFrames: 1 }));
const delayed = await run([{ ...go, anchors: [{ ...anchor, value: 'wrong' }, anchor] }, converted.intent_steps[1]]);
assert.equal(delayed.steps[0].ok, true, 'target appears on second snapshot');
assert.equal(delayed.steps[0].anchor, 'resource-id="btn_go"');
assert.equal(delayed.steps[1].ok, false);
assert.deepEqual(delayed.sediment, { hits: 1, misses: 1 });
assert.equal(JSON.parse(readFileSync(state)).clicks, 1);
assert.equal(standardizeCase(c).replayReady, true);
const changed = structuredClone(c);
changed.steps[0].expect[0].text = 'changed';
assert.equal(standardizeCase(changed).replayReady, false);
const { bindFlow } = await import('../src/replay.ts');
const { loadFlow } = await import('../src/assetlib.ts');
const before = loadFlow(app, flow.id);
clearCache();
const orphan = { ...flow, id: 'ORPHAN', intent_steps: [{ ...go, intent: 'totally different' }] };
saveFlow(orphan);
assert.equal(bindFlow(app, orphan.id, { force: true }).ok, false);
assert.equal(loadFlow(app, orphan.id).intent_steps[0].anchors.length, 1);
assert.deepEqual(loadFlow(app, flow.id), before);
assert.equal(standardizeCase({ ...c, steps: c.steps.slice(1) }).replayReady, false);
const page = 'home';
savePageMap(app, page, [{ page, intent: 'go', anchors: [anchor] }]);
const file = join(process.env.MTEST_ASSETS_DIR, 'apps', app, 'pages', 'home.yaml');
writeFileSync(file, readFileSync(file, 'utf8').replace('hits: 1', 'hits: 5'));
applyStepOutcomes(app, [{ page, intent: 'go', tried: [anchor], matched: anchor }]);
clearCache();
assert.equal(loadPageMap(app, page)[0].anchors[0].hits, 6);
console.log('selftest-reliability OK：整条预检、真实命中、延迟加载、断言、报告和资产写回');
