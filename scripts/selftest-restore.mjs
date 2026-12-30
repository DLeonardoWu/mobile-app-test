// 只在临时目录、模拟设备和虚构账号上核对恢复流程。
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const root=mkdtempSync(join(tmpdir(),'mtest-restore-'));
const serial='mock-restore-'+process.pid;
const env=process.env;
Object.assign(env,{MTEST_TEAM_REMOTE:'',MTEST_TEAM_ROLE:'admin',MTEST_MEMBER:'Local',
  MTEST_REPORTS_DIR:join(root,'reports'),MTEST_DATA_FILE:join(root,'data.yaml'),
  MTEST_MOCK_SERIAL:serial,MTEST_MOCK_STATE:join(root,'mock.json'),MTEST_ADB:resolve('scripts/mock-adb.cmd')});
const {startWeb}=await import('../src/web.ts');
const {withDevice}=await import('../src/batch.ts');
const {pendingRestore,sitApp:app,sitSpec}=await import('../src/sitPlan.ts');
const {startRun,addStep,finishRun,runDir}=await import('../src/record.ts');
const {RestoreJournal}=await import('../src/sitRun.ts');
const {server}=startWeb(0);
try {
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const status=async()=>await (await fetch(origin+'/api/sit-restore')).json();
  const post=(body,host=origin)=>fetch(origin+'/api/batch/confirm-restore',{method:'POST',
    headers:{'content-type':'application/json','x-mtest':'batch',origin:host},body:JSON.stringify(body)});
  const journal=pendingRestore(),item=(id,kind,fields)=>({id,kind,app,env:'sit',verified:true,fields,tags:[]});
  const account=(suffix)=>item('sample-'+suffix,'account',{walletId:'100000000000000'+suffix,
    phone:'1000000000'+suffix,walletLevel:'二类',bank:'浙商银行',balance:'1.00'});
  writeFileSync(env.MTEST_DATA_FILE,JSON.stringify({items:[item('mobile','device',{serial,model:'V2133A',screen:'1080x2376'}),
    account(1),account(2)]}));
  const before=new Date(Date.now()-10000);
  utimesSync(env.MTEST_DATA_FILE,before,before);
  const device=(changed=false)=>writeFileSync(env.MTEST_MOCK_STATE,JSON.stringify({screen:'home',studio:true,clicks:1,changed}));
  device();
  assert.equal((await status()).pending,false);
  const id='CASE-002',spec=sitSpec(app,id);
  const runId=startRun(spec.title,app,id,'replay'),dir=runDir(runId);
  addStep(runId,spec.steps[0][1],'pass',undefined,'',{assertions:[{fact:'sit_check',value:spec.steps[0][2],ok:true}]});
  const j=new RestoreJournal(journal);
  j.accountRef='sample-1';
  j.begin(runId,id,'SWITCH');
  assert.match((await status()).problem,/执行/);
  addStep(runId,spec.steps.at(-1)[1],'blocked');
  finishRun(runId,'fail','未确认原登录状态或设置恢复');
  const original=readFileSync(journal,'utf8'),meta=readFileSync(join(dir,'meta.json'),'utf8');
  const raw=JSON.parse(original),args={runId,confirm:true};
  const info=await status();
  assert.equal(info.tail,'0001');
  assert.doesNotMatch(JSON.stringify(info),/sample-|1000000000|1\.00/);
  assert.equal((await post(args,'https://other.invalid')).status,403);
  env.MTEST_TEAM_ROLE='viewer';
  assert.equal((await post(args)).status,403);
  assert.equal((await status()).canWrite,false);
  env.MTEST_TEAM_ROLE='admin';
  assert.equal((await post({runId})).status,400);
  assert.equal((await post({...args,force:true})).status,400);
  const blocked=async (pattern,body=args)=>{
    const before=readFileSync(journal,'utf8');
    const res=await post(body);
    assert.equal(res.status,409);
    assert.match((await res.json()).error,pattern);
    assert.equal(readFileSync(journal,'utf8'),before);
  };
  await withDevice(serial,async()=>await blocked(/设备锁/));
  await blocked(/变化/,{runId:'run-1-1-1',confirm:true});
  writeFileSync(journal,JSON.stringify({...raw,baseline:'PHONE0'}));
  await blocked(/专项恢复/);
  writeFileSync(journal,JSON.stringify({...raw,originRef:'sample-2'}));
  await blocked(/钱包不符/);
  writeFileSync(journal,original);
  const later=new Date(Date.now()+5000);
  utimesSync(env.MTEST_DATA_FILE,later,later);
  await blocked(/测试数据/);
  utimesSync(env.MTEST_DATA_FILE,before,before);
  device(true);
  await blocked(/余额/);
  device();
  const double=await Promise.all([post(args),post(args)]);
  assert.deepEqual(double.map(r=>r.status).sort(),[200,409]);
  assert.equal((await double.find(r=>r.ok).json()).confirmed,true);
  assert.equal((await status()).pending,false);
  assert.equal(existsSync(journal),false);
  const archives=readdirSync(dir).filter(x=>x.startsWith('sit-restore-confirmed-'));
  assert.equal(archives.length,1);
  assert.equal(readFileSync(join(dir,archives[0]),'utf8'),original);
  assert.equal(readFileSync(join(dir,'meta.json'),'utf8'),meta);
  assert.deepEqual(readdirSync(env.MTEST_REPORTS_DIR),[runId]);
  assert.equal(JSON.parse(readFileSync(env.MTEST_MOCK_STATE,'utf8')).clicks,1);
  // 已挂失的实名钱包只允许 068 认领一次。失败后不能凭一张首页清空挂失标记。
  const {claimRelease}=await import('../src/sitRun.ts');
  const {realLossRecord}=await import('../src/sitPlan.ts');
  const loss=startRun('专用实名钱包挂失',app,'CASE-066','replay');
  const pending=new RestoreJournal(journal);
  pending.accountRef='sit-yujianping';
  pending.begin(loss,'CASE-066','REALLOSS');
  addStep(loss,'钱包挂失列表','pass');
  finishRun(loss,'pass');
  assert.equal(realLossRecord(),loss);
  assert.match((await status()).problem,/CASE-068/);
  const release=startRun('实名钱包解挂',app,'CASE-068','replay');
  assert.throws(()=>claimRelease(release));
  addStep(release,'重读挂失列表','pass');
  claimRelease(release);
  assert.equal(realLossRecord(),undefined);
  assert.equal(realLossRecord(release),loss);
  assert.throws(()=>claimRelease(release));
  addStep(release,'同号短信','pass');
  addStep(release,'本人核身','blocked');
  finishRun(release,'blocked');
  const held=await status();
  assert.equal(held.runId,release);assert.equal(held.id,'CASE-068');assert.equal(held.release,true);
  await blocked(/变化/,{runId:loss,confirm:true});
  await blocked(/原实名钱包|本人完成核身/,{runId:release,confirm:true});
  assert.equal(realLossRecord(release),loss);
  console.log('SIT 恢复核对、并发保护、归档及原报告保留通过');
}finally{
  server.close();
  rmSync(root,{recursive:true,force:true});
}
