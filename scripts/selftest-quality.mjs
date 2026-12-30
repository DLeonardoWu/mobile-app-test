import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const root=mkdtempSync(join(tmpdir(),'mtest-quality-')),serial='fixture-quality';
Object.assign(process.env,{MTEST_DATA_FILE:join(root,'db.yaml'),MTEST_REPORTS_DIR:join(root,'reports'),
  MTEST_MOCK_STATE:join(root,'state.json'),MTEST_ADB:resolve('scripts/mock-adb.cmd'),
  MTEST_MOCK_SERIAL:serial,MTEST_ASSETS_DIR:resolve('assets')});
const state=s=>writeFileSync(process.env.MTEST_MOCK_STATE,JSON.stringify({screen:'home',studio:true,clicks:0,...s}));
const {startWeb}=await import('../src/web.ts');
const {checkCapture,shotSummary}=await import('../src/shotEvidence.ts');
const {stepImage,secureWindow}=await import('../src/replayRun.ts');
const {listCaseRefs}=await import('../src/caseReports.ts');
const {reviewPlan}=await import('../src/reviewPlan.ts');
const {sitProfile,primaryCalibration,calibrationFor,calibrationIssues}=await import('../src/deviceProfile.ts');
const {SitDevice}=await import('../src/sitDevice.ts');
const {sitKeyboard,amountKeysReady}=await import('../src/sitKeyboard.ts');
const {app}=sitProfile;
const {server}=startWeb(0);
try{
  const ids=reviewPlan.batches.flatMap(b=>b.ids);
  assert.equal(reviewPlan.batches.length,28);
  assert.equal(new Set(ids).size,276);
  assert.equal(ids.length,276);
  const files=new Set(listCaseRefs().map(c=>c.caseId));
  assert.ok(ids.every(id=>files.has(id)));
  const ctx={serial,activity:()=>app+'/.VerifyPwdActivity'};
  const focus=ctx.activity();
  const dump='mCurrentFocus=Window{ab1 u0 '+focus+' type=1}\n'+
    'Window #1 Window{ab1 u0 '+focus+' type=1}:\n  fl=LAYOUT_IN_SCREEN SECURE\n'+
    'Window #2 Window{ab2 u0 '+focus+' type=1}:\n  fl=LAYOUT_IN_SCREEN';
  assert.equal(secureWindow(dump,focus),true);
  assert.equal(secureWindow(dump.replace('ab1','ab2'),focus),false);
  assert.equal(secureWindow(dump,app+'/.Other'),false);
  assert.equal(secureWindow(dump.replace(' SECURE',' NOT_SECURE'),focus),false);
  state({blankShots:2});
  const empty=stepImage(ctx,app,true);
  assert.match(empty.reason,/纯色/);
  assert.equal(empty.png,undefined);
  state({blankShots:1});
  const shot=stepImage(ctx,app,true);
  assert.ok(shot.png);
  assert.equal(checkCapture(shot.png),'valid');
  const corrupt=Buffer.from(shot.png);
  corrupt[corrupt.length-14]^=1;
  assert.equal(checkCapture(corrupt),'invalid');
  assert.equal(checkCapture(shot.png.subarray(0,-1)),'invalid');
  writeFileSync(join(root,'shot.png'),shot.png);
  writeFileSync(join(root,'zero.png'),'');
  writeFileSync(join(root,'old.png'),'<?xml version="1.0"?><hierarchy/>');
  assert.equal(shotSummary(root,[{shot:'old.png'}]).missing,1);
  writeFileSync(join(root,'old.png'),shot.png);
  assert.equal(shotSummary(root,[{shot:'old.png'}]).shots,1);
  const s={shot:'shot.png'};
  assert.equal(shotSummary(root,[s]).evidence,'complete');
  assert.equal(shotSummary(root,[{...s,shotFallback:'较早画面'}]).evidence,'fallback');
  assert.equal(shotSummary(root,[{...s,note:'本步截图为「选择方式」。未取到画面。'}]).fallback,1);
  assert.equal(shotSummary(root,[s,{shot:'lost.png'},{shot:'zero.png'},{shot:'../outside.png'}]).missing,3);
  assert.equal(shotSummary(root,[{}]).evidence,'none');
  assert.equal(shotSummary(root,[]).evidence,'empty');
  assert.equal(shotSummary(root,[s],2).evidence,'partial');
  assert.equal(JSON.parse(readFileSync(process.env.MTEST_MOCK_STATE)).clicks,0);
  writeFileSync(process.env.MTEST_DATA_FILE,JSON.stringify({items:[{id:'demo',env:'sit',app:'*',kind:'device',
    verified:true,fields:{model:'V2133A',serial,screen:'1080x2376'}}]}));
  if(!server.listening)await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const getProgress=async()=>await (await fetch(url+'/api/review-plan')).json();
  assert.deepEqual((await getProgress()).reviewed,[]);
  const mark=async(id,status,previous='pending',expected=200)=>{
    const response=await fetch(url+'/api/review-mark',{method:'POST',
      headers:{'content-type':'application/json','x-mtest':'studio',origin:url},
      body:JSON.stringify({id,status,previous,baseline:reviewPlan.baseline})});
    assert.equal(response.status,expected);
  };
  const first=reviewPlan.batches[0];
  assert.equal(first.id,'B01');
  assert.equal((await fetch(url+'/api/review-mark',{method:'POST'})).status,403);
  await mark('CASE-999','checked','pending',409);
  await mark(first.ids[0],'followup');
  await mark(first.ids[0],'checked','pending',409);
  for(const id of first.ids.slice(1))await mark(id,'checked');
  assert.deepEqual((await getProgress()).reviewed,[]);
  await mark(first.ids[0],'checked','followup');
  assert.deepEqual((await getProgress()).reviewed,['B01']);
  await mark(first.ids[0],'pending','checked');
  assert.deepEqual((await getProgress()).reviewed,[]);
  const proofPlan=await getProgress();
  assert.deepEqual(proofPlan.deviceChecked,['B01','B02','B03','B04','B05','B06','B07','B08','B09','B10','B11','B12','B13','B14']);
  const combined=proofPlan.batches.slice(3,7).flatMap(b=>b.ids);
  assert.equal(combined.length,33);
  const active=proofPlan.groups.slice(3,7).flatMap(b=>b.ids);
  assert.equal(active.length,27);
  assert.deepEqual(proofPlan.groups.find(b=>b.id==='B07').ids,['CASE-002','CASE-005','CASE-014','CASE-066','CASE-068','CASE-072-PAY']);
  assert.deepEqual(proofPlan.groups.find(b=>b.id==='temp').ids,["CASE-003","CASE-037","CASE-038","CASE-051","CASE-054","CASE-055","CASE-075","CASE-076","CASE-117","CASE-118","CASE-121","CASE-146","CASE-147","CASE-148","CASE-149","CASE-183","CASE-184","CASE-185","CASE-186","CASE-187","CASE-188","CASE-189"]);
  assert.deepEqual(proofPlan.groups.find(b=>b.id==='skipped').ids,["CASE-001","CASE-009","CASE-023","CASE-039","CASE-040","CASE-041","CASE-042","CASE-043","CASE-044","CASE-045","CASE-062","CASE-073","CASE-074","CASE-096","CASE-102","CASE-107","CASE-112","CASE-113","CASE-139","CASE-190","CASE-191","CASE-192","CASE-193","CASE-194","CASE-203"]);
  assert.deepEqual(proofPlan.groups.find(b=>b.id==="B14").ids,["CASE-195"]);
  assert.deepEqual(proofPlan.groups.find(b=>b.id==='B10').ids,['CASE-028','CASE-029','CASE-030','CASE-031','CASE-032','CASE-033']);
  assert.deepEqual(proofPlan.groups.find(b=>b.id==='B11').ids,['CASE-083','CASE-085','CASE-086','CASE-093','CASE-098','CASE-099','CASE-103','CASE-111']);
  assert.ok(!proofPlan.groups.flatMap(b=>b.ids).includes('CASE-121-C2C'));
  assert.ok(!proofPlan.groups.find(b=>b.id==='B12').ids.includes('CASE-139'));
  const evidence=proofPlan.reviewEvidence;
  const supplemented=['CASE-195','CASE-143','CASE-146','CASE-144','CASE-182','CASE-015','CASE-016','CASE-151','CASE-145','CASE-141','CASE-136','CASE-128','CASE-129','CASE-130','CASE-131','CASE-027','CASE-031','CASE-035','CASE-038','CASE-061','CASE-093','CASE-096','CASE-099','CASE-107'];
  assert.deepEqual(Object.keys(evidence).sort(),[...combined,...supplemented].sort());
  for(const id of supplemented)assert.match(evidence[id].supplement,/^run-\d+-\d+-\d+$/);
  for(const id of combined){
    const entry=evidence[id];
    assert.match(entry.runId,/^run-\d+-\d+-\d+$/);
    assert.ok(files.has(entry.caseId||id)&&proofPlan.followUps[id]);
    if(entry.caseId)assert.ok(['替代脚本','关联流程'].includes(entry.kind));
  }
  assert.equal(evidence['CASE-072'].runId,evidence['CASE-072-PAY'].runId);
  // 同一个编号可能属于无关旧脚本。报告用实际脚本 ID 反向关联业务目标。
  const {reportTargets}=await import('../src/coverage.ts');
  const targets=reportTargets(listCaseRefs());
  for(const id of proofPlan.batches.find(b=>b.id==='B04').ids){
    assert.equal(targets.get(evidence[id].caseId)?.id,id);
    assert.equal(targets.has(id),false);
  }
  const {startRun,addStep,finishRun}=await import('../src/record.ts');
  // 复核只接受同一用例的一次独立报告。附件数量与当前流程覆盖分开核对。
  {
    const {runDir}=await import('../src/record.ts');
    const {reviewEvidence}=await import('../src/reviewEvidence.ts');
    const {loadFlow}=await import('../src/assetlib.ts');
    const script='SMOKE-SETTINGS',flow=loadFlow(app,script);
    function fixture(source='replay',count=3,fallback=false){
      const run=startRun('fixture',app,script,source);
      if(source==='replay')assert.throws(()=>addStep(run,'引用旧图','pass',join(root,'shot.png')),/已有图片/);
      for(const step of flow.intent_steps.slice(0,count))addStep(run,step.intent,'pass',shot.png,undefined,{
        assertions:step.assertions.map(a=>({fact:a.fact,value:a.value??a.id,ok:true})),
        shotFallback:fallback?'同一步替代图':undefined});
      finishRun(run,'pass');return run;
    }
    const read=id=>reviewEvidence(id,app,script);
    assert.equal(read(fixture('manual')).complete,false);
    assert.equal(read(fixture('replay',1)).complete,false);
    assert.equal(read(fixture('replay',3,true)).complete,false);
    const run=fixture();assert.equal(read(run).complete,true);assert.equal(read(run).bound,3);
    assert.equal(reviewEvidence(run,app,'SMOKE-NAV'),undefined);
    const file=join(runDir(run),'steps.json'),rows=JSON.parse(readFileSync(file,'utf8'));
    const same=join(process.env.MTEST_REPORTS_DIR,'review-progress','same-images.json');
    writeFileSync(same,JSON.stringify({[run]:{[rows[0].capture.digest]:[script,'SMOKE-NAV']}}));
    assert.equal(read(run).complete,false);assert.equal(read(run).stepsComplete,true);
    assert.ok(read(run).same.includes(1));writeFileSync(same,'{}');
    rows[0].capture.runId='foreign';rows[1].capture.digest='wrong';rows[2].assertions[0].ok=false;
    writeFileSync(file,JSON.stringify(rows));
    assert.equal(read(run).complete,false);assert.deepEqual(read(run).invalid,[1,2]);assert.deepEqual(read(run).failed,[3]);
    const check=await (await fetch(url+'/api/review-evidence?group=B05')).json();
    assert.equal(check[script].complete,false);
  }
  async function reportFor(id){
    const run=startRun('fixture',app,id,'replay');
    addStep(run,'模拟检查点','pass',shot.png);
    finishRun(run,'pass');
    return (await fetch(url+'/api/report?runId='+run)).json();
  }
  const paid=await reportFor('CASE-072-PAY');
  assert.equal(paid.target.id,'CASE-072');
  assert.equal(paid.target.line,73);
  assert.match(paid.target.module,/修改支付密码/);
  assert.match(paid.target.expected,/新密码.*支付/);
  assert.equal(paid.meta.result,'blocked'); // 模拟单步缺少改密、实付和恢复，不能由台账代替。
  assert.ok(['change','exercise','reset'].every(key=>paid.meta.evidenceGaps.includes(key)));
  assert.equal(paid.meta.knowledge.rules[0].id,'payment-password');
  assert.equal(paid.target.status,targets.get('CASE-072-PAY').status);
  assert.equal((await reportFor('CASE-072')).target,undefined);
  assert.notEqual(evidence['DCEP-REGISTER-001'].runId,evidence['DCEP-OPEN-WALLET-001'].runId);
  assert.equal(new Set(combined.map(id=>evidence[id].runId)).size,32);
  await mark('CASE-072','checked');
  assert.deepEqual((await getProgress()).manual,{...proofPlan.manual,'CASE-072':'checked'});
  await mark('CASE-072','pending','checked');
  const profile=primaryCalibration;
  assert.ok(Object.isFrozen(profile.points.collectConfirm));
  assert.deepEqual(calibrationIssues(profile),[]);
  assert.equal(calibrationFor(profile.model,profile.screen,profile.version),profile);
  assert.ok(amountKeysReady(profile,'0.01'));
  const sameSize=structuredClone(profile);
  sameSize.keyboards.amount='amount-fixture-only';
  assert.equal(sitKeyboard(sameSize,'amount',['0']),null,'缺少独立键位表时不可回退到同分辨率的默认表');
  assert.equal(amountKeysReady(sameSize,'0.01'),false);
  const differentArea=structuredClone(profile);
  differentArea.amount.right=22;
  assert.equal(amountKeysReady(differentArea,'0.01'),false);
  for(let digit=0;digit<10;digit++){
    const col=(digit-1)%3,row=Math.floor((digit-1)/3);
    assert.deepEqual(profile.quota.digits[digit],digit?[135+267*col,1595+163*row]:[270,2090]);
    assert.deepEqual(profile.recipientDigits[digit],digit?[132+266*col,1708+154*row]:[260,2168]);
  }
  for(const field of ['model','screen','version']){
    const bad={...profile,[field]:'other'};
    assert.equal(calibrationFor(bad.model,bad.screen,bad.version),undefined);
  }
  for(const breakLayout of [
    p=>p.points.quickBrowse=[2000,25],p=>p.quota.digits[1]=p.quota.digits[0],
    p=>p.recipientDigits[1]=p.recipientDigits[2],p=>p.openingToast=[40,590,1040,2377],
    p=>p.points.quickBrowse=[100,200],
    p=>p.smallPay.trackTop=2500,p=>p.marks.heading[4]='bad',p=>p.keyboards.amount='pwd'
  ]){
    const p=structuredClone(profile);breakLayout(p);assert.ok(calibrationIssues(p).length);
  }
  const overview=await (await fetch(url+'/api/device-profiles')).json();
  assert.equal(overview.calibration.regions,8);
  assert.ok(!JSON.stringify(overview).includes(profile.marks.keypad[4]));
  const probe=async()=>{
    const res=await fetch(url+'/api/device-probe',{headers:{'sec-fetch-site':'same-origin','x-mtest':'inspect'}});
    assert.equal(res.status,200);
    const data=await res.json();
    assert.doesNotMatch(JSON.stringify(data),/fixture-quality|other-serial/);
    return data;
  };
  assert.equal((await fetch(url+'/api/device-probe')).status,403);
  state({});
  const base=(await probe()).devices[0];
  assert.deepEqual(base.issues,[]);
  assert.equal(base.keyboards.length,4);
  assert.equal(base.profile,profile.id);
  const ui=new SitDevice(serial);
  assert.throws(()=>ui.tapPoint([5,5]),/校准/);
  ui.verify();
  assert.equal(ui.calibration,profile);
  assert.throws(()=>ui.input('draganddrop','1','1','1080','200','500'),/超出/);
  state({model:'Different',secondDevice:true});
  const other=await probe();
  assert.equal(other.online,2);
  assert.equal(other.devices[0].layout,false);
  assert.equal(other.devices[0].profile,undefined);
  assert.ok(other.devices[0].keyboards.every(k=>k.missing.length===k.required));
  assert.throws(()=>ui.verify(),/机型|设备/);
  assert.throws(()=>ui.tapPoint([5,5]),/校准/);
  assert.equal(other.devices[0].registered,false);
  assert.throws(()=>new SitDevice(serial).verify(),/机型|设备/);
  state({overrideSize:'1260x2844',appVersion:'other'});
  const uncalibrated=(await probe()).devices[0];
  assert.equal(uncalibrated.screen,'1260x2844');
  assert.ok(uncalibrated.keyboards.some(k=>k.missing.length));
  assert.ok(uncalibrated.issues.some(t=>t.includes('版本')));
  assert.equal(JSON.parse(readFileSync(process.env.MTEST_MOCK_STATE)).clicks,0);
  console.log('截图有效性、较早画面、设备适配检测、多机保护和 28 批清单通过');
}finally{
  server.close();rmSync(root,{recursive:true,force:true});
}
