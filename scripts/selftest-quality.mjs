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
const {stepImage}=await import('../src/replayRun.ts');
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
  assert.deepEqual((await getProgress()).deviceChecked,['B01']);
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
