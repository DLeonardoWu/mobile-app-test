// 自测：语义资产库（读写 / 稳定性排序 / 锚点查找 / 自愈 / 观测追加）
import assert from 'node:assert';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import {
  savePageMap, loadPageMap, lookupAnchors, upsertElement, addAnchor,
  recordHit, stability, saveFlow, loadFlow, listFlows, healAnchor, appendObservation,
} from '../src/assetlib.ts';

// 用临时目录当资产库，不污染真实 assets/
const tmp = join(tmpdir(), `mtest-assets-${Date.now()}`);
process.env.MTEST_ASSETS_DIR = tmp;
mkdirSync(tmp, { recursive: true });

// 1. 页面地图写读
let elements = [];
const search = upsertElement(elements, '搜索框', 'home');
addAnchor(search, 'resource-id', 'et_search');
addAnchor(search, 'text', '搜索');
savePageMap('com.example', 'home', elements);
const loaded = loadPageMap('com.example', 'home');
assert.equal(loaded.length, 1);
assert.equal(loaded[0].intent, '搜索框');
assert.equal(loaded[0].anchors.length, 2);

// 2. 稳定性：text 命中 3 次，应排到 resource-id（0 命中）前面
const textAnchor = loaded[0].anchors.find((a) => a.kind === 'text');
recordHit(loaded[0], textAnchor);
recordHit(loaded[0], textAnchor);
recordHit(loaded[0], textAnchor);
const sorted = lookupAnchors(loaded, '搜索框');
assert.equal(sorted[0].kind, 'text', '命中多的锚点应排前');
assert.ok(stability(sorted[0]) > stability(sorted[1]));

// 3. 自愈：追加一个新锚点（vision），只增不改；改完必须落盘，planReplay 才能读到
healAnchor(loaded[0], 'vision', '放大镜图标', 'VLM 重定位');
assert.equal(loaded[0].anchors.length, 3);
savePageMap('com.example', 'home', loaded); // ← 关键：落盘

// 4. 流程资产写读 + 观测追加
const flow = {
  id: 'LOGIN-001', app: 'com.example',
  intent_steps: [{ intent: '点击搜索框' }, { intent: '输入关键词', var: 'product' }],
  assertions: [{ fact: 'text_visible', value: '结果' }],
  preconditions: { app_state: 'fresh' },
  observations: [],
};
saveFlow(flow);
const f2 = loadFlow('com.example', 'LOGIN-001');
assert.equal(f2.intent_steps.length, 2);
appendObservation(f2, 'pass', '首次执行');
saveFlow(f2);
assert.equal(loadFlow('com.example', 'LOGIN-001').observations.length, 1);
assert.deepEqual(listFlows('com.example'), ['LOGIN-001']);

// 5. 标准化：对着资产库做可执行性预检（反哺）
const { standardizeCase } = await import('../src/standardize.ts');
const goodCase = {
  schemaVersion: '1.0', id: 'GOOD-001', title: 't', app: 'com.example',
  preconditions: { app: { state: 'fresh' } },
  steps: [{ id: 's1', ai: '点击搜索框', expect: [{ type: 'textVisible', text: '结果' }] }],
};
const std = standardizeCase(goodCase);
assert.equal(std.missing.length, 0, '前置+断言+意图匹配都齐，应无 missing');
assert.equal(std.steps[0].matched, true, '意图应反哺匹配到资产库');

const badCase = {
  schemaVersion: '1.0', id: 'BAD-002', title: 't', app: 'com.example',
  steps: [{ id: 's1', ai: '点击搜索框' }], // 无 expect、无 preconditions
};
const std2 = standardizeCase(badCase);
assert.ok(std2.missing.length >= 2, '缺前置+断言，应报 missing');

// 6. 重放计划 + 沉淀
const { planReplay, sedimentStep, sedimentFlow } = await import('../src/replay.ts');
saveFlow({ id: 'FLIP-001', app: 'com.example', intent_steps: [{ intent: '翻转钱包卡片到背面' }], assertions: [], preconditions: {}, observations: [] });
upsertElement(loadPageMap('com.example', 'home'), '转钱包', 'home');
savePageMap('com.example', 'home', loadPageMap('com.example', 'home'));
const flow2 = { id: 'SEARCH-001', app: 'com.example', intent_steps: [{ intent: '搜索框' }], assertions: [{ fact: 'text_visible', value: '结果' }], preconditions: {}, observations: [] };
saveFlow(flow2);
const plan = planReplay('com.example', 'SEARCH-001');
assert.equal(plan.ok, true);
assert.equal(plan.steps[0].matched, true, '意图应匹配到页面地图');
assert.equal(plan.steps[0].anchors.length, 3, '应有 3 个锚点候选');
assert.equal(plan.steps[0].anchors[0].kind, 'text', '命中多的 text 应排前');

// 动作词会被剥离：「点击搜索框」应命中页面地图里的「搜索框」
const plan2 = planReplay('com.example', 'LOGIN-001');
assert.equal(plan2.steps[0].matched, true, '剥掉动作词后应命中');
assert.ok(plan2.steps[0].anchors.length > 0, '应带出锚点候选');

// 但不能把长句错配到短词：这里「搜索框」不该去匹配任何长度占比过小的元素
const plan3 = planReplay('com.example', 'FLIP-001'); // 意图「翻转钱包卡片到背面」
assert.equal(plan3.steps[0].matched, false, '长句不应被短词「转钱包」误配');
assert.ok(plan3.needsExploration.includes('翻转钱包卡片到背面'));

sedimentStep('com.example', 'home', '保存按钮', 'text', '保存', true);
assert.ok(loadPageMap('com.example', 'home').some((e) => e.intent === '保存按钮'));

sedimentFlow(loadFlow('com.example', 'SEARCH-001'), 'pass', '重放验证');
assert.equal(loadFlow('com.example', 'SEARCH-001').observations.length, 1);

rmSync(tmp, { recursive: true, force: true });
console.log('selftest-assets OK：资产库 读写/稳定性/查找/自愈/观测 + 标准化反哺 + 重放计划/沉淀 全部通过');
