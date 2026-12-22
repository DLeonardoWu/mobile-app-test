// Kept separate from the live device, assets, reports and test data even when run directly.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = mkdtempSync(join(tmpdir(), 'mtest-nav-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const state = join(root, 'mock.json');
Object.assign(process.env, {
  MTEST_ADB: resolve('scripts/mock-adb.cmd'), MTEST_ASSETS_DIR: join(root, 'assets'),
  MTEST_REPORTS_DIR: join(root, 'reports'), MTEST_DATA_FILE: join(root, 'data.yaml'), MTEST_MOCK_STATE: state,
});
const { parseFocus, runReplay } = await import('../src/replayRun.ts');
const { saveFlow } = await import('../src/assetlib.ts');
const { toFlowAsset } = await import('../src/commands/asset.ts');
const { validateCase } = await import('../src/validate.ts');
const { standardizeCase } = await import('../src/standardize.ts');
const { loadRun, runDir } = await import('../src/record.ts');
const { planReplay, bindFlow } = await import('../src/replay.ts');
const { checkReplay } = await import('../src/preflight.ts');

assert.equal(parseFocus('mCurrentFocus=null\n mCurrentFocus=Window{aaa u0 com.example/com.example.Main type=1}'), 'com.example/com.example.Main');
assert.equal(parseFocus('mCurrentFocus=Window{bbb u0 com.example/.Main}'), 'com.example/.Main');
assert.equal(parseFocus('mCurrentFocus=null'), '');
const app = 'com.example';
const { navigate, bankChoiceError } = await import('../src/navigation.ts');
const dcep = 'cn.gov.pbc.dcep';
for (const choice of ['中国工商银行','兴业银行','其他银行,信用卡,1234','储蓄卡','虚拟运营机构','浙商银行,已添加','浙商银行储蓄卡','未知,储蓄卡,1234','从兴业银行手机银行导入']) {
  assert.ok(bankChoiceError(dcep,{text:choice}), choice);
  assert.ok(bankChoiceError(dcep,{'content-desc':choice}), choice);
}
for (const choice of ['浙商银行','银行卡管理','转银行卡','从浙商银行手机银行导入','浙商银行数字人民币钱包用户服务协议','银行卡扣款管理']) {
  assert.equal(bankChoiceError(dcep,{text:choice}), undefined, choice);
}
assert.ok(bankChoiceError(dcep,{text:'浙商银行'},true));
assert.equal(bankChoiceError(app,{text:'其他银行'}),undefined);
const wrongBank = {activity:()=>dcep+'/.Main', invalidate(){},
  nodes:()=>[{node:{attrs:{text:'其他银行',class:'android.widget.Button'}},bounds:[1,1,5,5]}]};
const blockedBank = await navigate(wrongBank,dcep,{type:'tap',target:{textContains:'银行',className:'android.widget.Button'}},30);
assert.ok(blockedBank.blocked);
assert.match(blockedBank.message,/浙商银行/);
let reads = 0;
const screen = {
  activity: () => ++reads === 1 ? '' : 'com.example/.Main',
  nodes: () => [{node:{attrs:{text:'已选定'}},bounds:[1,1,8,8]}],
  invalidate() {},
};
const verifySelection = {type:'wait',target:{text:'已选定'}};
assert.ok((await navigate(screen,app,verifySelection,1200)).ok);
assert.equal(reads,2);
assert.match((await navigate({...screen,activity:()=>''},app,verifySelection,0)).message,/无法读取/);
assert.match((await navigate({...screen,activity:()=>'other.app/.Main'},app,verifySelection,0)).message,/不在前台/);
const id = 'NAV-TEST';
const go = { id: 'btn_go', text: '去详情' };
const home = { id: 'tv_home' };
const expectHome = [{ type: 'textVisible', text: '首页' }];
const dismiss = { type: 'dismiss', guard: { text: '导航提示' }, target: { text: '关闭' } };
const scroll = { type: 'scrollUntil', direction: 'up', maxSwipes: 2, guard: home, target: { text: '更多' } };
const example = {
  id, app, title: '测试导航', schemaVersion: '1.0', preconditions: { app: { state: 'keep' } },
  steps: [
    { id: 'first', ai: ['关闭提示', '滚动到更多'], actions: [dismiss, scroll], expect: [
      { type: 'textVisible', text: '更多' }, { type: 'textAbsent', text: '隐藏项' }, { type: 'textAbsent', text: '不可见' },
    ] },
    { id: 'open', action: 'tap', target: go, waitAfter: { type: 'visible', target: { text: '详情页' } },
      expect: [{ type: 'activityEquals', activity: 'DetailActivity' }] },
    { id: 'home', action: 'back', waitAfter: { type: 'notVisible', target: { text: '详情页' } }, expect: expectHome },
    { id: 'swipe', action: 'swipe', direction: 'left', expect: expectHome },
  ],
};
const reset = extra => writeFileSync(state, JSON.stringify({ screen: 'home', ...extra }));
const read = () => JSON.parse(readFileSync(state));
const run = async flow => {
  saveFlow(flow);
  return runReplay(app, id, 'mock-1', { stepTimeoutMs: 4000, assertionTimeoutMs: 0 });
};
assert.ok(validateCase(example).ok);
for (const [contains,prefix,expected] of [['详情','去',true],['空列表','去',false],['详情','不存在',false]]) {
  reset({});
  const testCase = {...example,steps:[{id:'list',action:'assert',
    assertion:{type:'rowsStartWith',className:'android.widget.Button',contains,prefix}}]};
  assert.equal(validateCase(testCase).ok,true);
  assert.equal((await run(toFlowAsset(testCase))).ok,expected);
  assert.equal(read().clicks,undefined);
}
const flow = toFlowAsset(example);
reset({ dialog: true });
const result = await run(flow);
assert.ok(result.ok, JSON.stringify(result));
assert.equal(result.steps[0].operations[1].swipes, 2);
assert.equal(read().screen, 'home');
assert.equal(read().clicks, 2);
assert.match(read().lastSwipe, /^input swipe 864 1188 216 1188 350$/);
assert.equal(loadRun(result.runId).steps[1].operations.at(-1).type, 'wait');
assert.ok(standardizeCase(example).replayReady);
assert.ok(bindFlow(app, id, { force: true }).ok);
assert.deepEqual(planReplay(app, id).needsExploration, []);
const changed = structuredClone(example);
changed.steps[1].target.text = 'other';
assert.ok(!standardizeCase(changed).replayReady);
const invalid = structuredClone(example);
invalid.steps[0].actions[1].maxSwipes = 25;
assert.ok(!validateCase(invalid).ok);

const simple = actions => ({ ...flow, intent_steps: [{ intent: '导航', actions, assertions: [{ fact: 'text_visible', value: '首页' }] }] });
reset({});
assert.ok((await run(simple([dismiss]))).ok);
assert.equal(read().clicks, undefined);
for (const malformed of [[], [{ type: 'tap', target: {} }], [{ type: 'scrollUntil', target: go }],
  [{ type: 'tap', target: { text: 'test', below: 'label' } }], [null], [{ type: 'unknown' }]]) {
  saveFlow(simple(malformed));
  assert.ok(checkReplay(planReplay(app, id)).errors.length);
}
assert.ok((await run(simple([{ type: 'tap', target: go, guard: { id: 'wrong_page' }, timeoutMs: 1 }]))).blocked);
assert.equal(read().clicks, undefined);
reset({ duplicate: true });
assert.ok((await run(simple([{ type: 'tap', target: { text: '去详情' } }]))).blocked);
assert.equal(read().clicks, undefined);
reset({});
const limited = await run(simple([{ ...scroll, maxSwipes: 1 }]));
assert.equal(limited.ok, false);
assert.equal(read().scrolls, 1);
assert.match(limited.message, /上限/);
reset({});
const noCapture = await runReplay(app, id, 'mock-1', { capture: false, stepTimeoutMs: 3000 });
assert.equal(noCapture.ok, false);
assert.equal(loadRun(noCapture.runId).meta.result, 'fail');
assert.ok(loadRun(noCapture.runId).steps.every(step=>!step.shot && step.shotReason?.includes('已关闭截图')));
assert.ok(!readdirSync(runDir(noCapture.runId)).some(f => f.startsWith('failure-')));
console.log('selftest-navigation OK：窗口、复合动作、页面校验、弹窗、滚动、等待、返回、重复定位与报告');
