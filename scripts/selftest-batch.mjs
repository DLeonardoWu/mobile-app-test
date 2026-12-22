import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const original = process.cwd();
const root = mkdtempSync(join(tmpdir(), 'mtest-batch-'));
const state = join(root, 'mock.json');
process.chdir(root);
process.on('exit', () => { process.chdir(original); rmSync(root, { recursive: true, force: true }); });
Object.assign(process.env, {
  MTEST_ADB: join(original, 'scripts', 'mock-adb.cmd'), MTEST_ASSETS_DIR: join(root, 'assets'),
  MTEST_REPORTS_DIR: join(root, 'reports'), MTEST_DATA_FILE: join(root, 'testdata.yaml'), MTEST_MOCK_STATE: state,
});
const { saveFlow } = await import('../src/assetlib.ts');
const { toFlowAsset } = await import('../src/commands/asset.ts');
const { startWeb } = await import('../src/web.ts');
const { loadRun, startRun, addStep, finishRun } = await import('../src/record.ts');
const { buildCaseReports } = await import('../src/caseReports.ts');
const { batchDir, runBatch, loadBatch, planBatch, requestStop, withDevice } = await import('../src/batch.ts');
const app = 'com.example';
const serial = `mock-batch-${process.pid}`;
process.env.MTEST_MOCK_SERIAL = serial;
const reset = (extra={}) => writeFileSync(state, JSON.stringify({ screen:'home', ...extra }));
const read = () => JSON.parse(readFileSync(state, 'utf8'));
const choose = (...ids) => ({ ids, app, retries:1 });
mkdirSync('cases');
function fixture(id, action, text, web=true) {
  const c = { schemaVersion:'1.0', app, id, title:id, tags:web==='single'?['single-web']:web?['batch-web']:[], preconditions:{app:{state:'keep'}},
    steps:[{ id:'go', ai:'navigate', actions:[action], expect:[{ type:'textVisible', text }] }] };
  writeFileSync('cases/'+id.toLowerCase()+'.case.yaml', JSON.stringify(c));
  saveFlow(toFlowAsset(c));
}
const tap = { type:'tap', target:{ id:'btn_go' } };
fixture('NAV-GO',tap,'详情页');
fixture('NAV-BACK',{type:'back'},'首页');
fixture('NAV-BAD',tap,'不存在');
fixture('NAV-LOCAL',tap,'详情页',false);
fixture('NAV-ONE',tap,'详情页','single');
const one = {...choose('NAV-ONE'),web:true};
assert.equal(planBatch(one)[0].status,'queued');
assert.equal(planBatch({...choose('NAV-ONE','NAV-BACK'),web:true})[0].status,'blocked');
const pair = choose('NAV-GO','NAV-BACK');
assert.throws(() => planBatch(choose()));
assert.throws(() => planBatch(choose('NAV-GO','NAV-GO')));
assert.throws(() => planBatch({ ...pair, retries:3 }));
assert.equal(planBatch({ ...choose('NAV-LOCAL'),web:true })[0].status, 'blocked');
await withDevice(serial, async () => { await assert.rejects(runBatch(pair,serial), /设备锁/); });
reset({blankFocus:1});
const events = [];
const passed = await runBatch(pair,serial,b => events.push(loadBatch(b.batchId)));
assert.equal(passed.result,'pass');
assert.equal(passed.summary.retries,1);
assert.equal(read().clicks,1);
assert.equal(read().screen,'home');
assert.ok(events.some(b => b.items[0].step===1 && b.items[0].status==='running' && b.items[1].status==='queued'));
assert.equal(loadRun(passed.items[0].runId).meta.batchId,passed.batchId);
assert.match(readFileSync(join(batchDir(passed.batchId),'report.md'),'utf8'), /NAV-BACK/);
// 读到运行中快照后，工作进程恰好写入终态并退出。读者必须重新读盘。
const stepShot = loadRun(passed.items[0].runId).steps[0].shot;
assert.match(stepShot, /^steps\/01-.*\.png$/);
assert.ok(readFileSync(join(process.env.MTEST_REPORTS_DIR,passed.items[0].runId,stepShot)).length > 0);
const { captureManualStep, stepImage } = await import('../src/replayRun.ts');
reset({screen:'detail',field:'短信验证码'});
const sensitive = captureManualStep(serial,app);
assert.ok(sensitive.png);
assert.equal(sensitive.reason,undefined);
for(const page of ['LoginActivity','VerifyCodeActivity','VerifyPwdActivity','ChooseWalletActivity']){
  const ctx={serial,activity:()=>app+'/.'+page};
  assert.ok(stepImage(ctx,app).png);
  assert.ok(stepImage(ctx,app,true).png);
}
let focusReads=0;
const moved=stepImage({serial,activity:()=>++focusReads===1?app+'/.VerifyCodeActivity':'com.other/.Main'},app);
assert.ok(!moved.png);
assert.match(moved.reason,/前台已切换/);
assert.ok(!captureManualStep(serial,'com.other').png);
reset();
assert.ok(captureManualStep(serial,app).png);
const snapshot = join(batchDir(passed.batchId),'batch.json');
const finalSnapshot = readFileSync(snapshot,'utf8');
writeFileSync(snapshot, JSON.stringify({ ...passed, result: 'running', finishedAt:undefined }));
const kill = process.kill;
try {
  process.kill = () => {
    writeFileSync(snapshot, finalSnapshot);
    throw Object.assign(new Error('worker exited'), { code:'ESRCH' });
  };
  assert.equal(loadBatch(passed.batchId).result, 'pass');
} finally { process.kill = kill; }
const manual = startRun('demo',app,'NAV-GO');
addStep(manual,'demo','blocked');
finishRun(manual,'pass');
const stats = buildCaseReports().bySource;
assert.equal(stats.find(s=>s.source==='replay').rate,100);
assert.equal(stats.find(s=>s.source==='manual').rate,0);
assert.equal(stats.find(s=>s.source==='unknown').rate,null);
reset();
const failed = await runBatch(choose('NAV-MISSING','NAV-BAD','NAV-BACK'),serial);
assert.deepEqual(failed.items.map(i=>i.status),['blocked','fail','skipped']);
assert.deepEqual(failed.items.map(i=>i.kind),['preflight','assertion','previous']);
assert.equal(failed.result,'fail');
assert.equal(read().clicks,1);
assert.equal(failed.summary.retries,0);
reset({blankFocus:5});
const blocked = await runBatch(pair,serial);
assert.equal(blocked.result,'blocked');
assert.equal(blocked.items[0].kind,'device');
assert.equal(blocked.summary.retries,1);
assert.equal(read().clicks,undefined);
reset();
const cancelled = await runBatch(pair,serial,b=>{
  if (b.items[0].status==='running') requestStop(b.batchId);
});
assert.equal(cancelled.result,'cancelled');
assert.deepEqual(cancelled.items.map(i=>i.status),['pass','skipped']);
reset();
const { server } = startWeb(0);
try {
  await once(server,'listening');
  const origin = 'http://127.0.0.1:'+server.address().port;
  const post = headers => fetch(origin+'/api/batch/start',{method:'POST',headers,body:JSON.stringify(pair)});
  assert.equal((await post({})).status,403);
  const response = await post({origin,'content-type':'application/json','x-mtest':'batch'});
  const start = await response.json();
  assert.equal(response.status,202,JSON.stringify(start));
  let b;
  for(let i=0;i<100;i++){
    b=await (await fetch(origin+'/api/batch?batchId='+start.batchId)).json();
    if(b.result!=='running') break;
    await delay(200);
  }
  assert.equal(b.result,'pass',JSON.stringify(b));
  assert.equal(b.summary.pass,2);
  const report=await fetch(origin+'/api/batch/report?batchId='+start.batchId);
  assert.match(await report.text(),/NAV-GO/);
  const before = buildCaseReports().summary;
  const checkId = startRun('分段检查 · 只读', 'cn.gov.pbc.dcep', 'CHECK-TRANSFER','replay');
  addStep(checkId,'只读步骤','pass');
  finishRun(checkId,'pass');
  const sections = await (await fetch(origin+'/api/sections')).json();
  assert.equal(sections.find(s=>s.id==='CHECK-TRANSFER').runs[0].runId,checkId);
  assert.deepEqual(buildCaseReports().summary,before);
  console.log('selftest-batch OK：串行执行、设备独占、重试边界、失败分类、停止、来源统计、面板进度和下载');
} finally { server.close(); }
