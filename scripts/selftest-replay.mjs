// 自测：回放执行器（步骤级断言 / 输入 / 失败留证 / 命中写回）。
// 用 mock-adb 模拟两台"屏幕"，不碰真机、不动钱。
import assert from 'node:assert';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const tmp = join(tmpdir(), `mtest-replay-${Date.now()}`);
const assets = join(tmp, 'assets');
process.env.MTEST_ADB = join(root, 'scripts', 'mock-adb.cmd');
process.env.MTEST_ASSETS_DIR = assets;
process.env.MTEST_REPORTS_DIR = join(tmp, 'reports');
process.env.MTEST_MOCK_STATE = join(tmp, 'mock-state.json');
mkdirSync(assets, { recursive: true });

const { savePageMap, loadPageMap, saveFlow } = await import('../src/assetlib.ts');
const { runReplay } = await import('../src/replayRun.ts');
const { standardizeCase } = await import('../src/standardize.ts');

const APP = 'com.example';
const A = (kind, value, hits = 1) => ({ kind, value, hits, misses: 0 });

savePageMap(APP, 'home', [
  { intent: '去详情', page: 'home', anchors: [A('resource-id', 'btn_go')] },
  { intent: '同意协议', page: 'home', anchors: [A('text', '同意协议')] },
]);
savePageMap(APP, 'detail', [
  { intent: '输入手机号', page: 'detail', anchors: [A('resource-id', 'et_phone')] },
  { intent: '提交', page: 'detail', anchors: [A('resource-id', 'btn_submit')] },
]);

const baseFlow = {
  id: 'TEST-REPLAY',
  app: APP,
  title: '回放执行器自测',
  preconditions: { data: { phone: '13800138000' } },
  observations: [],
  assertions: [],
};

saveFlow({
  ...baseFlow,
  intent_steps: [
    {
      intent: '同意协议', page: 'home', anchors: [A('text', '同意协议')],
      assertions: [{ fact: 'text_visible', value: '首页' }],
    },
    {
      intent: '点去详情', page: 'home', anchors: [A('resource-id', 'btn_go')],
      assertions: [{ fact: 'text_visible', value: '详情页' }],
    },
    {
      intent: '输入手机号', page: 'detail', anchors: [A('resource-id', 'et_phone')],
      input: { type: 'text', ref: 'phone', delayMs: 20 },
      assertions: [{ fact: 'value_equals', id: 'et_phone', value: '13800138000' }],
    },
    {
      intent: '提交', page: 'detail', anchors: [A('resource-id', 'btn_submit')],
      assertions: [
        { fact: 'activity_equals', value: 'ResultActivity' },
        { fact: 'text_visible', value: '提交成功' },
        { fact: 'text_absent', value: '失败' },
        { fact: 'element_present', id: 'tv_result' },
      ],
    },
  ],
});

const reset = () => { try { rmSync(process.env.MTEST_MOCK_STATE); } catch { /* 首次没有 */ } };

// 1) 全绿：trim 匹配（" 同意协议 "）、输入回读、四种断言、步骤级断言
reset();
const r1 = await runReplay(APP, 'TEST-REPLAY', 'mock-1', { stepTimeoutMs: 1200 });
assert.equal(r1.ok, true, `回放应通过: ${JSON.stringify(r1, null, 2)}`);
assert.equal(r1.steps.length, 4, '应执行 4 步');
assert.ok(r1.runId, '应产出证据 run');
const runMeta = JSON.parse(readFileSync(join(process.env.MTEST_REPORTS_DIR, r1.runId, 'meta.json'), 'utf8'));
assert.equal(runMeta.result, 'pass');
assert.equal(runMeta.caseId, 'TEST-REPLAY');
assert.ok(existsSync(join(process.env.MTEST_REPORTS_DIR, r1.runId, 'report.md')), '应有 report.md');

// 2) 命中写回：btn_go 命中次数 +1
const home = loadPageMap(APP, 'home');
const go = home.find((e) => e.intent === '去详情');
assert.equal(go.anchors[0].hits, 2, '回放命中应写回 hits');

// 3) 锚点失效：失败要留截图 + 层级 + heal-proposal
saveFlow({
  ...baseFlow,
  id: 'BAD-REPLAY',
  intent_steps: [
    { intent: '点一个不存在的按钮', page: 'home', anchors: [A('resource-id', 'btn_nope')], assertions: [{ fact: 'text_visible', value: '详情页' }] },
  ],
});
reset();
const r2 = await runReplay(APP, 'BAD-REPLAY', 'mock-1', { stepTimeoutMs: 400 });
assert.equal(r2.ok, false);
assert.equal(r2.steps[0].blocked, undefined, '锚点找不到是失败，不是阻塞');
assert.ok(r2.healProposal, '应产出自愈建议');
const evDir = join(process.env.MTEST_REPORTS_DIR, r2.runId);
assert.ok(existsSync(join(evDir, 'failure-screen.png')), '应留失败截图');
assert.ok(existsSync(join(evDir, 'failure-hierarchy.xml')), '应留失败层级');
const heal = JSON.parse(readFileSync(r2.healProposal, 'utf8'));
assert.equal(heal.step, '点一个不存在的按钮');

// 4) 输入未绑定：blocked（绝不"点一下就过"）
saveFlow({
  ...baseFlow,
  id: 'NOBIND-REPLAY',
  intent_steps: [{ intent: '输入手机号', page: 'detail', anchors: [A('resource-id', 'et_phone')] }],
});
reset();
const r3 = await runReplay(APP, 'NOBIND-REPLAY', 'mock-1', { stepTimeoutMs: 400 });
assert.equal(r3.ok, false);
assert.equal(r3.blocked, true);
assert.match(r3.message ?? '', /input 绑定/);

// 5) standardize 用「有没有锚点」判断，而不是拿意图字符串自证
const std = standardizeCase({
  schemaVersion: '1.0', id: 'TEST-REPLAY', title: 't', app: APP,
  preconditions: { data: { phone: '13800138000' } },
  steps: [
    { id: 's1', ai: '点去详情', expect: [{ type: 'textVisible', text: '详情页' }] },
    { id: 's2', ai: '点一个不存在的按钮', expect: [{ type: 'textVisible', text: 'x' }] },
  ],
});
assert.equal(std.steps[0].matched, true, '有锚点的步骤应判定可定位');
assert.ok(std.steps[0].knownAnchors >= 1, '应给出锚点数量');
assert.equal(std.steps[1].matched, false, '没锚点的步骤应判定需探索');

rmSync(tmp, { recursive: true, force: true });
console.log('selftest-replay OK：步骤级断言 + 输入回读 + trim 匹配 + 失败留证 + 命中写回 + 预检可定位性');
