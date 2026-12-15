// 隔离的页面识别与共用路径测试。不会连接真实设备。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = mkdtempSync(join(tmpdir(), 'mtest-routes-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const state = join(root,'state.json');
Object.assign(process.env, {
  MTEST_ADB: resolve('scripts/mock-adb.cmd'), MTEST_ASSETS_DIR: join(root,'assets'),
  MTEST_REPORTS_DIR: join(root,'reports'), MTEST_DATA_FILE: join(root,'db.yaml'), MTEST_MOCK_STATE: state,
});
const { findPath, loadRoutes } = await import('../src/routes.ts');
const { inspectPage, runReplay } = await import('../src/replayRun.ts');
const { toFlowAsset } = await import('../src/commands/asset.ts');
const { saveFlow } = await import('../src/assetlib.ts');
const { planReplay, bindFlow } = await import('../src/replay.ts');
const { validateCase } = await import('../src/validate.ts');
const { standardizeCase } = await import('../src/standardize.ts');
const { loadRun } = await import('../src/record.ts');
const app='com.example', id='ROUTE-TEST', serial='mock-1';
const dir = join(process.env.MTEST_ASSETS_DIR,'apps',app);
mkdirSync(dir,{recursive:true});
const catalog = {
  pages: { home:[{ id:'tv_home' },{ text:'首页' }], detail:[{ id:'tv_detail' }], result:[{ text:'提交成功' }] },
  links: [
    { from:'home',to:'detail',actions:[{type:'tap',target:{id:'btn_go'}}] },
    { from:'detail',to:'home',actions:[{type:'back'}] },
    { from:'detail',to:'result',actions:[{type:'tap',target:{id:'btn_submit'}}] },
  ],
};
const writeBook = book => writeFileSync(join(dir,'routes.yaml'),JSON.stringify(book));
const reset = extra => writeFileSync(state,JSON.stringify({screen:'home',field:'fixture', ...extra}));
const read = () => JSON.parse(readFileSync(state,'utf8'));
const c = { schemaVersion:'1.0', id, app, title:'demo', preconditions:{app:{state:'keep'},startPage:'home'},
  steps:[{ id:'go',ai:'查看结果',toPage:'result',expect:[{type:'textVisible',text:'提交成功'}] }] };
writeBook(catalog);
assert.ok(validateCase(c).ok);
const flow=toFlowAsset(c);
saveFlow(flow);
assert.deepEqual(flow.pages,['home','detail','result']);
assert.ok(standardizeCase(c).replayReady);
assert.ok(bindFlow(app,id,{force:true}).ok);
assert.deepEqual(planReplay(app,id).steps[0].path.map(l=>l.to),['detail','result']);
assert.equal(findPath(catalog,'detail','home').length,1);
assert.throws(()=>findPath(catalog,'result','home'),/没有可用路径/);
assert.throws(()=>findPath(catalog,'home','home'),/已在/);
const bad=structuredClone(c);
bad.steps[0].actions=[{type:'back'}];
assert.ok(!validateCase(bad).ok);
delete bad.steps[0].actions;
bad.steps[0].toPage='detail';
assert.ok(!standardizeCase(bad).replayReady);
reset({blankAfterClick:true});
assert.equal(inspectPage(app,serial).page,'home');
const run = () => runReplay(app,id,serial,{capture:false,stepTimeoutMs:2000,assertionTimeoutMs:0});
const ok = await run();
assert.ok(ok.ok,ok.message);
assert.equal(read().clicks,2);
assert.equal(read().screen,'result');
assert.deepEqual(loadRun(ok.runId).steps[0].operations.map(o=>o.route),
  ['home → detail','home → detail','detail → result','detail → result']);
reset({screen:'detail'});
const wrong=await run();
assert.ok(wrong.blocked);
assert.match(wrong.message,/期望 home，实际 detail/);
assert.equal(read().clicks,undefined);
reset({title:'private-screen-content'});
const unknown=await run();
assert.ok(unknown.blocked);
assert.match(unknown.message,/缺少标记/);
assert.doesNotMatch(JSON.stringify(unknown),/private-screen-content/);
assert.equal(read().clicks,undefined);
reset({});
writeBook({...catalog,pages:{...catalog.pages,also_home:[{id:'tv_home'}]}});
const ambiguous = await run();
assert.ok(ambiguous.blocked);
assert.match(ambiguous.message,/同时匹配/);
assert.equal(read().clicks,undefined);
writeBook({...catalog,links:catalog.links.slice(0,2)});
assert.equal(planReplay(app,id).ok,false);
assert.equal(standardizeCase(c).replayReady,false);
writeBook({...catalog,links:catalog.links.concat(catalog.links[0])});
assert.throws(()=>loadRoutes(app),/重复路径/);
const insufficient = structuredClone(catalog);
insufficient.links[0].actions[0]={type:'tap',target:{textContains:'详情',className:'android.widget.Button',index:1},timeoutMs:1};
writeBook(insufficient);
const missing=await run();
assert.ok(missing.blocked);
assert.match(missing.message,/当前仅有 1 个/);
assert.equal(read().clicks,undefined);
reset({});
const environment = structuredClone(catalog);
environment.pages.network_error = [{id:'tv_detail'}];
environment.pages.detail = [{id:'missing'}];
environment.blockers = { network_error:'测试环境不可用' };
writeBook(environment);
const unavailable = await run();
assert.equal(unavailable.failureKind,'environment');
assert.match(unavailable.message,/测试环境不可用/);
assert.equal(read().clicks,1);
reset({});
const direct = structuredClone(c);
delete direct.preconditions.startPage;
delete direct.steps[0].toPage;
direct.steps[0].actions=[{type:'tap',target:{id:'btn_go'}},{type:'tap',target:{id:'btn_submit'}}];
saveFlow(toFlowAsset(direct));
const interrupted = await run();
assert.equal(interrupted.failureKind,'environment');
assert.equal(interrupted.steps[0].operations.at(-1).blockerPage,'network_error');
assert.equal(read().clicks,1);
saveFlow(flow);
writeBook(catalog);
const {routeGroups}=await import('../src/panel.ts');
const [group]=routeGroups();
assert.deepEqual(group.links[0].usedBy,[id]);
assert.deepEqual(group.links[2].usedBy,[id]);
assert.deepEqual(group.links[1].usedBy,[]);
console.log('selftest-routes OK：跨页复用、起始状态、歧义、断路、跳转空窗、数据不足与脱敏诊断');
