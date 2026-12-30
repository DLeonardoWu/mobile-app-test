import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const original = process.cwd();
const root = mkdtempSync(join(tmpdir(), 'mtest-web-'));
const html = readFileSync('web/index.html', 'utf8');
new Function(html.split('<script>')[1].split('</script>')[0]);
const dashboard = readFileSync('web/dashboard.js', 'utf8');
const targetsScript = readFileSync('web/targets.js', 'utf8');
new Function(targetsScript);
assert.doesNotMatch(html, /data-tab="cases"/);
assert.match(html, /data-tab="review"/);
const reportScript=readFileSync('web/report-text.js','utf8');
const words=new Function(reportScript+';return reportText')();
assert.equal(words.targetTitle({id:'CASE-072',module:'钱包管理-修改支付密码',title:'验证：通过原密码改密成功'}),
  'CASE-072 · 钱包管理-修改支付密码 · 验证：通过原密码改密成功');
assert.equal(words.heading('CASE-087','交易记录','CASE-087 replay'),'CASE-087 · 交易记录');
assert.equal(words.heading('CASE-088','','CASE-088 手工查验'),'CASE-088 · 手工查验');
assert.equal(words.heading(null,null,'未关联记录'),'未关联记录');
assert.equal(words.route('home → card_back'),'钱包首页 → 钱包背面');
assert.equal(words.operation('tap cn.gov.pbc.dcep:id/ll_pay_and_collect'),'点击“收付款入口”');
assert.equal(words.operation('wait 消失 加载中'),'等待“加载中”消失');
assert.equal(words.operation('scrollUntil up 更多设置'),'向上滚动查找“更多设置”');
assert.equal(words.message('失败 text_visible=交易记录'),'失败 页面显示文字“交易记录”');
for(const fact of ['text_contain','text_contains'])assert.equal(words.assertion({fact,value:'tap'}),'页面文字包含“tap”');
assert.equal(words.assertion({fact:'unknown_fact',value:'测试'}),'unknown_fact“测试”');
const style = readFileSync('web/panel.css', 'utf8');
new Function(dashboard);
process.chdir(root);
mkdirSync('web');
writeFileSync('web/index.html',html);
writeFileSync('web/dashboard.js',dashboard);
writeFileSync('web/targets.js',targetsScript);
writeFileSync('web/report-text.js',reportScript);
writeFileSync('web/panel.css',style);
Object.assign(process.env, {
  MTEST_DATA_FILE: join(root, 'data.yaml'), MTEST_ASSETS_DIR: join(root, 'assets'),
  MTEST_REPORTS_DIR: join(root, 'custom-reports'),
});
const { startWeb } = await import('../src/web.ts');
const { saveData } = await import('../src/data.ts');
const { startRun, addStep, finishRun } = await import('../src/record.ts');
const { saveFlow } = await import('../src/assetlib.ts');
const {manualHistory,caseRows,overview,caseDetail} = await import('../src/panel.ts');
const app = 'com.example';
const id = 'CASE-001';
mkdirSync('cases');
writeFileSync('cases/demo.case.yaml', JSON.stringify({
  app, id, schemaVersion: '1.0', title: 'Demo', steps: [{ id: 'a', ai: 'demo', expect: [{ type: 'textVisible', text: 'OK' }] }],
  preconditions: { data: { password: '@test.one.password', literal: 'private-value' } },
}));
saveFlow({ id, app, intent_steps: [{ intent: 'demo', assertions: [{ fact: 'text_visible', value: 'OK' }] }],
  preconditions: { app: { state: 'keep' } }, assertions: [], observations: [] });
saveData([{ id: 'test.one', fields: { password: 'private-value', phone: 'private-phone', boundCardCount:'2', autoTopupCount:'1', quickPayCount:'private-invalid', walletCheckedAt:'2026-12-15' }, note: 'private-note', app, tags: [] }]);
const run = startRun('demo', app, id);
const sample=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
writeFileSync('example.png', sample);
addStep(run, 'demo', 'blocked', 'example.png',undefined,{}, {png:sample});
finishRun(run, 'blocked');
const { server } = startWeb(0);
try {
  await once(server, 'listening');
  assert.equal(server.address().address, '127.0.0.1');
  const query = (path,options) => fetch(`http://127.0.0.1:${server.address().port}${path}`,options);
  const home = await (await query('/')).text();
  assert.ok(home.includes('src="/report-text.js"'));
  assert.equal(await (await query('/report-text.js')).text(),reportScript);
  for (const [file, type, source] of [['/dashboard.js','text/javascript',dashboard], ['/targets.js','text/javascript',targetsScript], ['/panel.css','text/css',style]]) {
    assert.ok(home.includes('"' + file + '"'));
    const res = await query(file);
    assert.equal(res.status,200);
    assert.equal(res.headers.get('content-type').split(';')[0],type);
    assert.equal(await res.text(),source);
  }
  for (const path of ['/api/data', '/api/case-detail?caseId=CASE-001', '/api/case?file=demo.case.yaml']) {
    const res = await query(path);
    assert.equal(res.status, 200);
    assert.doesNotMatch(await res.text(), /private-/);
  }
  const [item] = (await (await query('/api/data')).json()).items;
  assert.equal(item.fields.boundCardCount, '2');
  assert.equal(item.fields.autoTopupCount, '1');
  assert.equal(item.fields.quickPayCount, '••••');
  assert.equal(item.fields.walletCheckedAt, '2026-12-15');
  const localData='/api/data/local';
  assert.equal((await query(localData)).status,403);
  const localHeaders={'x-mtest':'data','sec-fetch-site':'same-origin'};
  assert.equal((await query(localData,{headers:{...localHeaders,'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await query(localData,{headers:{...localHeaders,origin:'http://other.invalid'}})).status,403);
  const localResponse=await query(localData,{headers:localHeaders});
  assert.equal(localResponse.status,200);
  assert.equal(localResponse.headers.get('cache-control'),'no-store');
  const [localItem]=(await localResponse.json()).items;
  assert.equal(localItem.fields.phone,'private-phone');
  assert.equal(localItem.fields.password,'private-value');
  assert.equal(localItem.note,'private-note');
  assert.doesNotMatch(await (await query('/api/data')).text(),/private-/);
  assert.equal(await (await query('/api/coverage')).json(),null);
  const {parse:parseTemplate}=await import('yaml');
  const detail = await (await query('/api/case-detail?caseId=CASE-001')).json();
  assert.deepEqual(parseTemplate(detail.scriptYaml),detail.case.raw);
  assert.ok(detail.typescript.shared);
  assert.equal(detail.typescript.links[0].entry,'runPlannedReplay');
  assert.equal(detail.typescript.files[0].file,'src/replayRun.ts');
  const {scriptSource}=await import('../src/scriptSource.ts');
  const {scenarios}=await import('../src/independentRun.ts');
  const {livePlan}=await import('../src/b04Plan.ts');
  const bankApp='cn.gov.pbc.dcep';
  for(const key of [...Object.keys(scenarios),'CASE-015','CASE-016','CASE-072-PAY','CASE-100','CASE-122','CASE-128','CASE-129','CASE-130','CASE-131']){
    const {files,links,shared}=scriptSource(bankApp,key);
    assert.ok(!shared&&links.length&&links[0].entry!=='run',key);
    if(scenarios[key]&&!livePlan(key)&&key!=='CASE-036')assert.deepEqual(links.slice(0,2).map(x=>x.entry),['inspect','exercise'],key);
    if(key==='CASE-195')assert.deepEqual(links.slice(2,4).map(x=>x.entry),['submit','returnFromScenario']);
    if(['CASE-128','CASE-129','CASE-130','CASE-131'].includes(key)){
      assert.equal(links[0].file,'src/scanTransfer.ts');
      if(key==='CASE-130')assert.ok(links.some(l=>l.entry==='checkOldCodes'));
      if(key==='CASE-131')assert.ok(links.some(l=>l.entry==='restoreVoice'));
      assert.deepEqual(links.slice(0,4).map(x=>x.entry),['runCollection','pickSaved','receiptCode','matchSerial']);
    }
    if(key==='CASE-015'||key==='CASE-016')assert.deepEqual(links.slice(0,2).map(x=>x.entry),['toggleCycle','runPosPayment']);
    for(const ref of links){
      const file=files.find(v=>v.file===ref.file);
      assert.match(file.file,/^src\/\w+\.ts$/);
      assert.ok(file.code.split('\n')[ref.line-1].trim(),ref.file);
      assert.doesNotMatch(file.code,/\d{11,}/);
    }
  }
  assert.equal((await query('/api/case-detail?caseId=..%2Fsrc%2Fweb.ts')).status,404);
  assert.ok((await (await query('/api/case-detail?caseId=CASE-001&file=web.ts')).json()).typescript.files.every(x=>x.file==='src/replayRun.ts'));
  assert.equal(parseTemplate(detail.scriptYaml).preconditions.data.literal,'••••');
  assert.equal(detail.runs[0].runId,run);
  assert.equal(detail.runs[0].source,'manual');
  for(const id of ['CASE-159','CASE-124-CROSS','all']){
    const response=await query('/api/receipts/template?id='+id);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-disposition'),'attachment; filename="receipts-'+id+'.yaml"');
    const {items}=parseTemplate(await response.text());
    assert.equal(items.length,id==='all'?142:id==='CASE-124-CROSS'?1:2);
    assert.ok(items.every(t=>t.verified===false&&t.kind==='assertion'&&!t.fields.ownerRef&&!t.fields.orderNo));
  }
  for(const id of ['CASE-122','../../','all%0D%0A'])assert.equal((await query('/api/receipts/template?id='+id)).status,400);
  const pairs=await (await query('/api/fund-pairs')).json();
  assert.deepEqual(pairs.map(p=>p.ids),[['CASE-100','CASE-109'],['CASE-122']]);
  assert.ok(pairs.every(p=>p.reason&&!p.balanced));
  const pairRequest=(options={})=>query('/api/batch/start',{method:'POST',headers:{
    'x-mtest':'batch','content-type':'application/json',origin:`http://127.0.0.1:${server.address().port}`},
    body:JSON.stringify({app:pairs[0].app,funds:'card',ids:pairs[0].ids,retries:0,...options})});
  assert.equal((await pairRequest()).status,400);
  assert.equal((await pairRequest({confirmPair:true,ids:['CASE-109']})).status,400);
  assert.equal((await pairRequest({confirmPair:true,retries:1})).status,400);
  const [row] = await (await query('/api/cases')).json();
  assert.equal(row.flowAssertions, 1);
  const bank = 'cn.gov.pbc.dcep';
  const path = join(process.env.MTEST_ASSETS_DIR,'apps',bank);
  mkdirSync(path,{recursive:true});
  const doc = { date:'2026-12-15',source:'docs/round6.md',round:6,cases:{'CASE-004':'隔离样本记录'} };
  const historyFile = join(path,'manual-history.yaml');
  writeFileSync(historyFile, JSON.stringify([doc,doc]));
  assert.throws(()=>manualHistory(bank),/重复/);
  writeFileSync(historyFile, JSON.stringify([{...doc,source:'../other.md'}]));
  assert.throws(()=>manualHistory(bank),/历史验收/);
  writeFileSync(historyFile, JSON.stringify([doc]));
  writeFileSync('cases/case-004.case.yaml',JSON.stringify({app:bank,id:'CASE-004',schemaVersion:'1.0',
    title:'测试',steps:[{id:'check',ai:'检查页面',expect:[{type:'textVisible',text:'完成'}]}]}));
  const checked = caseRows().find(c=>c.id==='CASE-004');
  assert.equal(checked.priorChecks.length,1);
  assert.equal(checked.runs,0);
  assert.equal(checked.lastResult,null);
  assert.equal(overview().summary.onlyPrior,1);
  assert.equal(caseDetail(checked.id).priorChecks[0].source,doc.source);
  await query('/api/cases');
  const later=startRun('later',bank,checked.id);
  addStep(later,'verify','fail');
  finishRun(later,'fail');
  const refreshed = await (await query('/api/cases',{headers:{'X-Mtest-Refresh':'1'}})).json();
  assert.equal(refreshed.find(c=>c.id===checked.id).lastResult,'fail');
  assert.equal(overview().summary.onlyPrior,0);
  assert.equal(overview().summary.withPrior,1);
  assert.equal(caseRows().find(c=>c.id===checked.id).lastResult,'fail');
  assert.equal(row.lastResult, 'blocked');
  assert.ok(row.replayErrors.length);
  const report = await (await query('/api/report?runId=' + run)).json();
  assert.equal(report.caseId,id);
  assert.equal(report.caseTitle,'Demo');
  assert.equal(report.meta.name,'demo');
  const timeline = await (await query('/api/timeline')).json();
  const entry = timeline.flatMap(day=>day.runs).find(item=>item.runId===run);
  assert.equal(entry.shots,1);
  assert.equal(entry.source,'manual');
  const shot = await query('/reports/' + run + '/' + encodeURIComponent(report.steps[0].shot));
  assert.deepEqual(Buffer.from(await shot.arrayBuffer()),sample);
  const extra=report.steps[0].detailShot;
  assert.equal(extra,'steps/01-time-detail.png');
  assert.deepEqual(Buffer.from(await (await query('/reports/'+run+'/'+encodeURIComponent(extra))).arrayBuffer()),sample);
  assert.equal(report.images.shots,1);
  assert.match(readFileSync(join(process.env.MTEST_REPORTS_DIR,run,'report.md'),'utf8'),/01-time-detail\.png/);
  rmSync(join(process.env.MTEST_REPORTS_DIR,run,extra));
  const lost=await (await query('/api/report?runId='+run)).json();
  assert.equal(lost.steps[0].detailShot,undefined);
  assert.match(lost.steps[0].detailShotReason,/文件丢失/);
  assert.equal(lost.images.shots,1);
  writeFileSync(join(process.env.MTEST_REPORTS_DIR,run,report.steps[0].shot),'<hierarchy/>');
  const xml=await (await query('/api/report?runId='+run)).json();
  assert.equal(xml.images.shots,0);
  assert.match(xml.steps[0].shotReason,/XML/);
  assert.equal((await query('/reports/'+run+'/'+encodeURIComponent(report.steps[0].shot))).status,404);
  assert.equal((await query('/reports/' + run + '/meta.json')).status, 404);
  assert.equal((await query('/api/report?runId=invalid!')).status, 400);
  console.log('selftest-web OK：本地监听、接口脱敏、用例预检和报告截图');
} finally {
  server.close();
  process.chdir(original);
  rmSync(root, { recursive: true, force: true });
}
