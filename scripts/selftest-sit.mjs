import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync,readFileSync,existsSync } from 'node:fs';
import { join,dirname } from 'node:path';
import { parse,stringify } from 'yaml';

const file=process.env.MTEST_DATA_FILE;
if (!file||!process.env.MTEST_REPORTS_DIR||!process.env.MTEST_MOCK_STATE) throw Error('请使用 npm test 隔离运行');
const root=dirname(file);
mkdirSync(root,{recursive:true});
process.chdir(root);
mkdirSync('cases');
mkdirSync(process.env.MTEST_REPORTS_DIR,{recursive:true});
const {loadFlow,saveFlow}=await import('../src/assetlib.ts');
const {toFlowAsset}=await import('../src/commands/asset.ts');
const {sitApp,sitSource,sitErrors,pendingRestore,sitScreen}=await import('../src/sitPlan.ts');
const {SitDevice,SitStop,cents,walletMatches}=await import('../src/sitDevice.ts');
const {RestoreJournal,Session}=await import('../src/sitRun.ts');
const {planBatch}=await import('../src/batch.ts');
const {saveKb}=await import('../src/kb.ts');
const {planReplay}=await import('../src/replay.ts');
const {checkReplay}=await import('../src/preflight.ts');
const serial='fixture';
{
  // 窗口切换时只重读空焦点，禁止在其他应用读取或重放操作。
  const u=Object.create(SitDevice.prototype);
  let snaps=0,calls=0;
  u.focus=sitApp+'/MainActivity';
  u.ctx={invalidate(){},activity:()=>calls++?sitApp+'/PreLoginActivity':''};
  u.fastSnapshot=async()=>{snaps++;return '<hierarchy/>';};
  await u.refresh(0);
  assert.equal(u.focus,sitApp+'/PreLoginActivity');
  assert.equal(snaps,1);
  u.ctx.activity=()=>'other.app/OtherActivity';
  await assert.rejects(u.refresh(0),/目标应用不在前台/);
  assert.equal(snaps,1);
}
const data={version:'2.0',conventions:{smsCode:'813579',loginPwd:'fixture1',payPwd:'654321'},items:[
  {app:'*',id:'device',kind:'device',env:'sit',verified:true,fields:{model:'V2133A',screen:sitScreen,serial}},
  {id:'double',kind:'account',env:'sit',verified:true,app:sitApp,fields:{walletId:'2000000000000002',walletLevel:'二类',
    bank:'浙商银行',boundCardCount:'2',autoTopupCount:'2',balance:'0.05',cardNo:'1234567890123456',phone:'10000000002',loginPwd:'fixture1'}},
  {id:'payer',kind:'account',env:'sit',verified:true,app:sitApp,fields:{walletId:'2000000000000001',walletLevel:'二类',
    bank:'浙商银行',boundCardCount:'1',cardNo:'1234567890123456',phone:'10000000001',balance:'1.23',loginPwd:'fixture1'}},
  {id:'sit-round6-01',kind:'account',env:'sit',verified:true,app:sitApp,fields:{walletId:'1000000000000001',walletLevel:'四类',
    bank:'浙商银行',walletState:'正常',phone:'10000000000',loginPwd:'fixture1',payPwd:'654321'}}
]};
for(const [id,tail] of [['sit-yujianping','6848'],['sit-huangpeng','6962']]){
  data.items.push({id,kind:'account',env:'sit',app:sitApp,verified:true,fields:{walletId:'020100000000'+tail,
    walletLevel:'二类',bank:'浙商银行',phone:'1000000'+tail,boundCardCount:'1',autoTopupCount:'1',cardNo:'1234567890123456',balance:'1.00',loginPwd:'fixture1',payPwd:'654321'}});
}
writeFileSync(file,stringify(data));
{
  const {loadRun,finishRun,runDir}=await import('../src/record.ts');
  for(const [capture,truncated] of [[true,0],[true,1],[true,2],[false,0]]){
    const job=new Session('CASE-002',serial,{batchId:'batch-test-shots',capture});
    const u=job.ui;
    u.ctx.activity=()=>u.focus;
    await job.stage('inspect',async()=>{u.focus=sitApp+'/.VerifyCodeActivity';},true);
    await job.stage('exercise',async()=>{
      u.focus=sitApp+'/.VerifyWalletActivity';
      job.captureCheckpoint('选择验证方式');
      u.focus=sitApp+'/.VerifyPwdActivity';
      writeFileSync(process.env.MTEST_MOCK_STATE,JSON.stringify({truncatedShots:truncated}));
      job.captureCheckpoint('输入钱包支付密码');
      // 离开后前台不可用，报告必须用刚才的凭据页，不能再截图。
      u.focus='';
    },true);
    await job.stage('leave',async()=>{});
    const [sms,pin,exit]=loadRun(job.runId).steps;
    assert.equal(!!sms.shot,capture);
    if(capture && !truncated){
      const eventJob=new Session('CASE-388',serial,{batchId:'batch-test-shots',capture});
      const raw=readFileSync(join(runDir(job.runId),sms.shot));
      const copy=Buffer.from(raw);
      await eventJob.stage('negative',async()=>{
        eventJob.captureVerifiedFrame('错误验证码提示',raw);
        raw.fill(0);
      },true);
      const [saved]=loadRun(eventJob.runId).steps;
      assert.match(saved.note,/截图为「错误验证码提示」/);
      assert.deepEqual(readFileSync(join(runDir(eventJob.runId),saved.shot)),copy);
      finishRun(eventJob.runId,'pass');
      const qr=new Session('CASE-128',serial,{batchId:'batch-test-shots',capture});
      qr.ui.focus=sitApp+'/MainActivity';
      qr.ui.nodes=[{id:'main_iv_collect_qr_code',label:'收款二维码',attrs:{}}];
      await qr.stage('amount',async()=>qr.captureVerifiedFrame('已遮挡',copy));
      await assert.rejects(qr.stage('switch',async()=>{throw new SitStop('未确认相册原图');}));
      qr.ui.focus='com.android.providers.media.module/PhotoPickerGetContentActivity';
      await assert.rejects(qr.stage('scan',async()=>{throw new SitStop('相册发生变化');}));
      const [amount,aborted,album]=loadRun(qr.runId).steps;
      assert.deepEqual(readFileSync(join(runDir(qr.runId),amount.shot)),copy);
      assert.ok(!aborted.shot&&!album.shot);
      finishRun(qr.runId,'blocked');
    }
    assert.equal(!!pin.shot,capture);
    assert.equal(!!pin.shotFallback,capture&&truncated===2);
    if(capture)assert.match(pin.note,truncated===2?/截图为「选择验证方式」。输入钱包支付密码未取到画面/:/截图为「输入钱包支付密码」/);
    else assert.doesNotMatch(pin.note,/截图为/);
    assert.ok(!exit.shot);
    assert.match(exit.shotReason,capture?/未确认目标应用/:/已关闭截图/);
    finishRun(job.runId,'pass');
    const change=new Session('CASE-072-PAY',serial,{batchId:'batch-test-shots',capture});
    change.ui.ctx.activity=()=>change.ui.focus;
    await change.stage('exercise',async()=>{
      change.ui.focus=sitApp+'/.VerifyPwdActivity';
      writeFileSync(process.env.MTEST_MOCK_STATE,JSON.stringify({truncatedShots:truncated}));
      change.captureCheckpoint('设置新支付密码页');
      change.ui.focus=sitApp+'/.MainActivity';
      change.captureExitIfMissing('取消后首页');
    },true);
    const [frame]=loadRun(change.runId).steps;
    assert.equal(!!frame.shot,capture);
    assert.equal(!!frame.shotFallback,capture&&truncated===2);
    if(capture)assert.match(frame.note,truncated===2?/截图为「取消后首页」。设置新支付密码页未取到画面/:/截图为「设置新支付密码页」/);
    finishRun(change.runId,'pass');
  }
}
for(const name of ['pwd','login','login-num','amount'])saveKb({app:sitApp,name,screen:sitScreen,keys:{}});
const {independent,independentCase}=await import('../src/independentPlan.ts');
const {scenarios}=await import('../src/independentRun.ts');
const {livePlan}=await import('../src/b04Plan.ts');
const {replayScope,sitSpec}=await import('../src/sitPlan.ts');
assert.equal(Object.keys(independent).length,179);
assert.deepEqual(Object.keys(independent).sort(),Object.keys(scenarios).sort());
assert.equal(independentCase('toString'),undefined);
for(const [id,task] of Object.entries(independent)){
  assert.equal(replayScope(id),livePlan(id)?.effect??task.limit);
  assert.equal(typeof scenarios[id].inspect,'function');
  assert.equal(typeof scenarios[id].exercise,'function');
  const c=sitSource(id);
  assert.deepEqual(c.steps.map(s=>s.id),livePlan(id)?livePlan(id).steps.map(s=>s[0]):id==='CASE-123'?['home','receiver','owner','inspect','exercise','leave','restore-phone','return']:
    ['CASE-002','CASE-003'].includes(id)?['home','owner','inspect','exercise','set','login','restore-login','verify-login','leave','return']:
    ['CASE-093','CASE-195'].includes(id)?['home','owner','inspect','exercise','submit','leave','return']:
    id==='CASE-082'?['home','owner','inspect','choose-signed','manage-signed','documents','exercise','detail-return','leave','return']:
    ['home','owner','inspect','exercise','leave','return']);
  assert.equal(c.tags.includes('single-web'),true);
  assert.ok(!c.tags.includes('batch-web'));
  assert.ok(c.preconditions.requirements.includes(sitSpec(sitApp,id).effect));
}
const ids=['DCEP-LOGIN-001','DCEP-LOGIN-002','DCEP-LOGOUT-001','DCEP-REGISTER-001','DCEP-OPEN-WALLET-001','CASE-063','CASE-065','CASE-070','CASE-052','CASE-067','CASE-069','CASE-137','CASE-138','CASE-012','CASE-084','CASE-085','CASE-388','CASE-035','CASE-036','CASE-060','CASE-061','CASE-015','CASE-016','CASE-017','CASE-018','CASE-019','CASE-020','CASE-021','CASE-022','CASE-031','CASE-128','CASE-129','CASE-130','CASE-131','CASE-132','CASE-133','CASE-134','CASE-135','CASE-136',...Object.keys(independent),'CASE-005','CASE-066','CASE-068','CASE-072-PAY','CASE-073','CASE-074','CASE-004','CASE-006','CASE-008'];
const {businessToken:confirmToken}=await import('../src/limitRetest.ts');
const posDir=join(process.env.MTEST_ASSETS_DIR,'apps',sitApp);
mkdirSync(posDir,{recursive:true});
const fixturePos=parse(readFileSync(new URL('../assets/apps/cn.gov.pbc.dcep/business.yaml',import.meta.url),'utf8')).find(r=>r.id==='merchant-pos');
writeFileSync(join(posDir,'business.yaml'),stringify([{...fixturePos,appliesTo:undefined,pos:{environment:'sit',merchant:'sit-测试-商户'}}]));
assert.equal(new Set(ids).size,227,'SIT 专用脚本预检应覆盖 227 个不同编号');
for(const id of ids){
  const source=sitSource(id);
  // 同时核实工程实际交付的用例及流程，防止生成器自测通过而落盘资产过期。
  const stored=parse(readFileSync(new URL('../cases/'+id.toLowerCase()+'.case.yaml',import.meta.url),'utf8'));
  const storedFlow=parse(readFileSync(new URL('../assets/apps/'+sitApp+'/flows/'+id+'.yaml',import.meta.url),'utf8'));
  assert.deepEqual(stored,source,id+' 用例与当前登记定义不一致');
  assert.deepEqual(sitErrors(stored,storedFlow,serial),[],id+' 实际资产预检失败');
  writeFileSync(join('cases',id.toLowerCase()+'.case.yaml'),stringify(source));
  saveFlow(toFlowAsset(source));
  assert.ok(checkReplay(planReplay(sitApp,id)).errors.length);
  const flow=loadFlow(sitApp,id);
  assert.deepEqual(sitErrors(source,flow,serial),[]);
  if(['CASE-128','CASE-129','CASE-130','CASE-131'].includes(id)){
    const bad=structuredClone(data);
    bad.items.find(i=>i.id==='sit-huangpeng').fields.payPwd='';
    writeFileSync(file,stringify(bad));
    try{assert.match(sitErrors(source,flow,serial)[0],/相册扫码/);}
    finally{writeFileSync(file,stringify(data));}
  }
  assert.ok(sitErrors(source,flow,'different').length);
  const tampered=structuredClone(flow);
  tampered.intent_steps[0].actions=[{type:'tap',target:{text:'提交'}}];
  assert.ok(sitErrors(source,tampered,serial).length);
  const modified=structuredClone(source);
  modified.steps.pop();
  assert.ok(sitErrors(modified,flow,serial).length);
}
const plan=(ids,confirmSit=true)=>planBatch({app:sitApp,ids,web:true,retries:0,confirmSit},serial);
assert.ok(plan(ids).every(i=>i.status==='blocked'));
for(const id of ids){
  assert.equal(plan([id],false)[0].status,'blocked');
  if(livePlan(id)||id==='CASE-195')assert.equal(plan([id])[0].status,'blocked');
  const planned=livePlan(id)||id==='CASE-195'?planBatch({app:sitApp,ids:[id],web:true,retries:0,confirmSit:true,confirmBusiness:confirmToken(id)},serial)[0]:plan([id])[0];
  if(livePlan(id)?.mode==='smallPay')assert.equal(planBatch({app:sitApp,ids:[id],web:true,retries:0,confirmSit:true,confirmBusiness:id},serial)[0].status,'blocked');
  assert.equal(planned.status,['CASE-001','CASE-003','CASE-009','CASE-039','CASE-040','CASE-041','CASE-042','CASE-043','CASE-044','CASE-045','CASE-051','CASE-054','CASE-055','CASE-096','CASE-102','CASE-107','CASE-112','CASE-113','CASE-117','CASE-118','CASE-146','CASE-147','CASE-148','CASE-149','CASE-183','CASE-184','CASE-185','CASE-186','CASE-187','CASE-188','CASE-189','CASE-190','CASE-191','CASE-192','CASE-193','CASE-194','CASE-203','CASE-139','CASE-073','CASE-074','CASE-121-C2C','CASE-068',"CASE-023","CASE-037","CASE-038","CASE-062","CASE-075","CASE-076"].includes(id)?'blocked':'queued',id+' '+(planned.reason??''));
}
{
  const billSource=sitSource('CASE-183'),billFlow=loadFlow(sitApp,'CASE-183');
  try{
    const other=structuredClone(data);
    for(const a of other.items)if(a.kind==='account')delete a.fields.walletLevel;
    writeFileSync(file,stringify(other));
    assert.match(sitErrors(billSource,billFlow,serial)[0],/二类钱包/);
  }finally{writeFileSync(file,stringify(data));}
  const {billEntry,billNotice,leaveBilling}=await import('../src/scenarioBilling.ts');
  const ui=new SitDevice(serial);
  const node=(label,bounds=[60,100,160,200],kind='android.view.View')=>({label,bounds,attrs:{class:kind,clickable:'true'}});
  ui.focus=sitApp+'/.H5Activity';
  const menu=[node('生活缴费'),node('返回'),node('新增缴费'),node('切换地区',[300,920,370,990]),node('缴费记录',[60,1700,300,1800])];
  const title=node('电费',[160,1450,260,1550],'android.widget.TextView');
  ui.nodes=[...menu,node('北京市'),node('电费',[60,1300,360,1630]),title];
  assert.equal(billEntry(ui,'电费'),title);
  assert.throws(()=>billEntry(ui,'水费'));
  ui.nodes.push(title);assert.throws(()=>billEntry(ui,'电费'));
  ui.nodes.pop();title.bounds[2]=560;assert.throws(()=>billEntry(ui,'电费'));
  const phone='10000000001';
  const purpose=node('申请将您的手机号100****0001提供给缴费单位或缴费单位授权的第三方，用于查询您的账单信息');
  ui.nodes=[node('申请获取您的手机号'),node('拒绝'),node('允许',[500,100,650,200]),purpose,
    node('云缴费用户协议'),node('隐私保护协议'),node('未成年人个人信息保护规则')];
  billNotice(ui,phone);
  assert.throws(()=>billNotice(ui,'10000000002'));
  purpose.label=purpose.label.replace('查询','支付');assert.throws(()=>billNotice(ui,phone));
  const empty=city=>[...menu,node(city),node('当前城市无支持缴费类型')];
  const service=[node('#home'),node('手机充值'),node('生活缴费'),node('元管家'),
    {id:'nav_home_item',label:''},{id:'nav_service_item',label:''}];
  const calls=[];
  ui.tap=async k=>{
    calls.push(k);
    if(k==='拒绝'){ui.nodes=empty('咸阳市');return;}
    if(k==='返回'){ui.focus=sitApp+'/.MainActivity';ui.nodes=service;return;}
    assert.equal(k,'生活缴费');ui.focus=sitApp+'/.H5Activity';ui.nodes=empty('咸阳市');
  };
  const s={ui,changed:true};
  await leaveBilling(s);
  assert.equal(s.changed,false);
  assert.deepEqual(calls,['拒绝','返回','生活缴费','返回']);
  ui.focus=sitApp+'/.H5Activity';ui.nodes=empty('咸阳市');
  s.changed=true;
  const tap=ui.tap;
  ui.tap=async k=>{await tap(k);if(k==='生活缴费')ui.nodes=empty('北京市');};
  await assert.rejects(leaveBilling(s),/原地区不一致/);
  assert.equal(s.changed,true);
}
{
  const {receiptPage,leavePurchase}=await import('../src/scenarioPurchase.ts');
  const {signedName}=await import('../src/scenarioSigning.ts');
  const u=new SitDevice(serial),s={ui:u};
  const node=(label,y=100)=>({label,attrs:{class:'android.widget.Button',clickable:'true'},bounds:[20,y,380,y+50]});
  const paid={voucher:'1234567890123456',merchant:'模拟店铺',amount:'2.00'};
  const list=()=>[node('交易记录'),node('流水打印'),node('返回'),node('筛选'),node('消费-模拟店铺,支出 2点00 元,日期',680)];
  u.focus=sitApp+'/.H5Activity';
  const calls=[];
  u.touch=n=>{
    assert.equal(n.label,list()[4].label);
    calls.push('支出明细');
    u.nodes=['交易详情','当前状态','返回','消费-模拟店铺','支出2.00元','交易成功','凭证号'+paid.voucher].map(x=>node(x));
  };
  u.refresh=async()=>{};
  u.tap=async key=>{
    assert.equal(key,'返回');calls.push(key);
    u.nodes=u.has('交易详情')?list():[node('更多功能'),node('浙商银行')];
  };
  u.nodes=list();await receiptPage(s,paid);await leavePurchase(u);
  assert.deepEqual(calls,['支出明细','返回','返回']);
  u.nodes=[...list(),list()[4]];await assert.rejects(receiptPage(s,paid),/多条/);
  u.nodes=list();u.nodes[4].bounds[1]=90;await assert.rejects(receiptPage(s,paid),/遮挡/);
  u.nodes=list();u.nodes.splice(4);let scrolls=0;u.swipe=async()=>scrolls++;
  await assert.rejects(receiptPage(s,paid),/前四屏/);
  assert.equal(scrolls,3);assert.equal(calls.length,3);
  u.focus=sitApp+'/.SubWalletManagerHomeActivity';
  u.nodes=[node('已开通'),node('模拟店铺',400),node('可开通',740)];
  signedName(s,'模拟店铺');
  u.nodes[1]=node('模拟店铺',900);assert.throws(()=>signedName(s,'模拟店铺'));
  u.nodes.push(node('模拟店铺',400));assert.throws(()=>signedName(s,'模拟店铺'));
}
const transient=new SitDevice(serial);
let reads=0;
transient.ctx={invalidate(){},nodes(){return [];},activity(){return ++reads===1?'':sitApp+'/.MainActivity';}};
await transient.refresh(0);
assert.equal(reads,3);
transient.ctx.activity=()=>{reads++;return 'com.example/.Other';};
transient.ctx.nodes=()=>assert.fail('目标应用不在前台时不应读取界面');
transient.nodes=[{label:'旧页面'}];
await assert.rejects(transient.refresh(0),/不在前台/);
assert.equal(reads,4);
assert.deepEqual(transient.nodes,[]);
transient.ctx.activity=()=>++reads===5?sitApp+'/.MainActivity':'com.example/.Other';
transient.ctx.nodes=()=>[];
await assert.rejects(transient.refresh(0),/已离开前台/);
assert.equal(reads,6);
let gap=0;
transient.ctx.activity=()=>++gap<=4?'':sitApp+'/.MainActivity';
transient.input=()=>assert.fail('等待页面稳定时不能重放输入');
await transient.refresh(0);
assert.equal(gap,6);
// 模拟短信页空白首帧和已输入验证码的状态。二次进入时不可重复输入。
const transientSms=new SitDevice(serial);
const idLabel=(id,label)=>({id,label,attrs:{},bounds:[0,1,10,10]});
const target=transientSms.accounts.find(a=>a.id==='sit-round6-01');
const masks=()=>[idLabel('tv_send_vcode','验证码已发送至100******00'),idLabel('verify_input',''),idLabel('','请输入验证码'),idLabel('tv_notice','54秒后重发验证码')];
let typed=0;
transientSms.loginReady=a=>assert.equal(a,target);
transientSms.fillLoginPhone=transientSms.agreeLogin=async a=>assert.equal(a,target);
transientSms.requestLogin=async()=>{transientSms.focus='VerifyCodeActivity';transientSms.nodes=[];};
transientSms.refresh=async()=>{
  if(!typed){transientSms.nodes=masks();return;}
  transientSms.focus='PreLoginActivity';
  transientSms.nodes=[idLabel('','当前账号已挂失'),idLabel('commonview_notice_ensure_lines','解除挂失'),idLabel('','取消')];
};
transientSms.touch=()=>{};
transientSms.input=(action,digit)=>{assert.equal(action,'text');assert.equal(digit,data.conventions.smsCode[typed]);typed++;};
await transientSms.login(target,'blocked');
assert.equal(typed,6);
transientSms.requestLogin=async()=>{transientSms.focus='VerifyCodeActivity';transientSms.nodes=masks();transientSms.nodes[1].label='0';};
await assert.rejects(transientSms.login(target,'blocked'),/输入状态不一致/);
assert.equal(typed,6);
transientSms.nodes=masks();
transientSms.nodes.pop();
transientSms.nodes.push(idLabel('tv_get_code','重新发送'));
transientSms.refresh=async()=>{};
await assert.rejects(transientSms.waitSmsReady(target.fields.phone),/倒计时/);
assert.equal(typed,6);
await assert.rejects(transientSms.login(transientSms.accounts.find(x=>x.id==='payer'),'blocked'),/仅限专用/);
const {accountLossOption,jointSelection,checkIdentity,nextLoginAt,placeholderRow,lostGroup}=await import('../src/accountProtection.ts');
const {masked}=await import('../src/sitDevice.ts');
assert.equal(nextLoginAt(['58 秒后重发验证码'],1000),61000);
assert.equal(nextLoginAt(['重新发送'],1000),123000);
const protect=new SitDevice(serial);
protect.focus='H5Activity';
const fake=target.fields.phone;
const uiLabel=label=>({id:'',label,attrs:{enabled:'true'},bounds:[0,1,99,99]});
{
  const {signedAgreementRow,quickAgreementStatus}=await import('../src/scenarioServices.ts');
  const title='浙商银行数字钱包授权钱包快付服务协议',body='请阅读本协议中的钱包快付服务条款。'.repeat(8);
  assert.ok(quickAgreementStatus(title,[title,body]).ok);
  assert.ok(!quickAgreementStatus(title,['浙商银行浙银普惠用户隐私政策','本隐私政策。'.repeat(40)]).ok);
  assert.ok(!quickAgreementStatus(title,['网页无法打开',body]).ok);
  assert.ok(!quickAgreementStatus(title,[title,'一般法律条款。'.repeat(40)]).ok);
  assert.ok(!quickAgreementStatus('其他协议',[title,body]).ok);
  const u=new SitDevice(serial);
  u.focus=sitApp+'/.SubWalletManagerHomeActivity';
  const row=(label,y)=>({...uiLabel(label),bounds:[30,y,920,y+65],attrs:{enabled:'true',clickable:'true'}});
  const signed=row('已开通',640),item=row('虚拟推送',760),available=row('可开通',1020);
  u.nodes=[signed,item,available];
  assert.equal(signedAgreementRow(u,item.label),item);
  for(const invalid of ['','~虚拟推送','确认开通','取消','其他商户'])assert.throws(()=>signedAgreementRow(u,invalid));
  for(const nodes of [[available,item],[signed,available,row(item.label,1210)],[signed,item,item],
    [signed,item,uiLabel('暂无')],[signed,uiLabel('立即开通'),item],[signed,row('其他商户',760)]]){
    u.nodes=nodes;
    assert.throws(()=>signedAgreementRow(u,item.label));
  }
  const taps=[];
  u.openBack=async()=>{};
  u.tap=async key=>{taps.push(key);};
  u.nodes=[available,row(item.label,1200),signed,uiLabel('暂无')];
  const session={ui:u,target:{fields:{quickPayCount:'1',quickPayMerchant:item.label}}};
  await assert.rejects(scenarios['CASE-082'].inspect(session),e=>e.blocked&&/已开通暂无/.test(e.message));
  assert.deepEqual(taps,['钱包快付管理'],'未签约时不得点击可开通商户或走普通协议入口');
}
{
  const {bankScenarios}=await import('../src/scenarioBank.ts');
  const u=new SitDevice(serial);
  await assert.rejects(bankScenarios['CASE-107'].inspect({id:'CASE-107',ui:u,targetBalance:0}),/余额不足/);
  await assert.rejects(bankScenarios['CASE-032'].exercise({ui:u}),/原始卡序/);
  const {enterMoney}=await import('../src/fundsRun.ts');
  let keys=0;
  u.tap=async()=>{};
  u.focus=sitApp+'/.DepositActivity';
  u.nodes=[idLabel('deposit_ll_card_name_group','其他银行储蓄卡尾号0001'),
    {...idLabel('deposit_et_amount',''),attrs:{focused:'true'}}];
  u.keys=async()=>{keys++;};
  await assert.rejects(enterMoney(u,false,{fields:{cardNo:'0000000000000001'}}),/卡片/);
  assert.equal(keys,0);
}
// 第二十一批。金额方向、模式和合计均需从页面回读，跨行或商户歧义立即停止。
{
  const {dismissCashGuide}=await import('../src/scenarioRed.ts');
  const guide=new SitDevice(serial);
  const openGuide=(tip)=>{
    guide.focus=sitApp+'/.MainActivity';
    guide.nodes=[uiLabel('现金红包'),uiLabel('消费红包'),idLabel('nav_service_item','服务'),idLabel('introdutionview',''),
      idLabel('tv_service_redpacket_detail',tip),idLabel('tv_next_introdution','下一步')];
  };
  const visited=[];
  guide.tap=async key=>{
    visited.push(key);
    if(visited.length===1)openGuide('点击查看红包详情');
    if(visited.length===2){
      guide.focus=sitApp+'/.H5Activity';guide.nodes=['返回','更多','消费红包'].map(uiLabel);
    }
    if(visited.length===3){
      guide.focus=sitApp+'/.MainActivity';guide.nodes=[idLabel('nav_service_item','服务'),uiLabel('现金红包')];
    }
  };
  openGuide('同意授权');await assert.rejects(dismissCashGuide(guide),/引导内容/);
  openGuide('点击可以收红包\n发红包了');await dismissCashGuide(guide);
  assert.deepEqual(visited,['#tv_next_introdution','#tv_next_introdution','返回']);
  const {verifyDraft,distribution,packetRules,receiving,packetStat}=await import('../src/scenarioRed.ts');
  const {merchantRow,chosen,verifyOffer}=await import('../src/scenarioQuick.ts');
  const u=new SitDevice(serial);
  u.focus=sitApp+'/.SendRedPacketActivity';
  const tab=(label,yes)=>({...idLabel('tv_red_packet_navigation_tab',label),attrs:{selected:String(yes)}});
  u.nodes=[tab('群红包',true),tab('专属红包',false),idLabel('iv_send_red_packet_back','返回'),uiLabel('个数'),
    idLabel('et_lucky_red_packet_number','2'),idLabel('et_lucky_red_packet_total_amount','0.03'),
    idLabel('tv_lucky_red_packet_total_amount','0.06'),idLabel('tv_lucky_red_packet_total_amount_title','单个金额'),
    idLabel('btn_send_lucky_red_packet','塞进红包'),idLabel('iv_average_red_packet_selected',''),uiLabel('红包总金额0.06元')];
  assert.equal(verifyDraft(u,'平均金额',2,'0.03'),6);
  assert.throws(()=>verifyDraft(u,'拼手气',2,'0.03'));
  u.one('#et_lucky_red_packet_total_amount').label='003';
  assert.throws(()=>verifyDraft(u,'平均金额',2,'0.03'));
  u.one('#et_lucky_red_packet_total_amount').label='0.03';
  u.one('#tv_lucky_red_packet_total_amount').label='0.03';
  assert.throws(()=>verifyDraft(u,'平均金额',2,'0.03'));
  u.focus=sitApp+'/.RedPacketMainActivity';
  u.nodes=['现金红包介绍','群红包','关闭','红包分享链接','【拼手速】领取金额先到多得'].map(uiLabel);
  distribution(u,'拼手速');assert.throws(()=>distribution(u,'拼手气'));
  u.nodes=['现金红包的领取有效期为24小时，超过24小时未领取金额原路退回至发红包的付款钱包'].map(uiLabel);
  packetRules(u,'CASE-143');u.nodes[0].label=u.nodes[0].label.replace('付款','收款');assert.throws(()=>packetRules(u,'CASE-143'));
  u.focus=sitApp+'/.ReceiveRedPacketWalletListActivity';
  u.nodes=['红包领取设置','将按以下顺序领取红包','长按拖动调整顺序'].map(uiLabel).concat(idLabel('wallet_name','浙商银行钱包(0001)'));
  receiving(u,'10000000001');assert.throws(()=>receiving(u,'10000000002'));
  assert.deepEqual(packetStat('发出2个,共0.06元',true,false),[2,6]);
  assert.deepEqual(packetStat('共收到红包0个, 0元',false,true),[0,0]);
  assert.throws(()=>packetStat('共发出红包0个, 0元',false,true));
  const name='虚拟推送';
  u.focus=sitApp+'/.MerchantListActivity';
  const item={...idLabel('subwallet_rl_item_merchant',''),attrs:{clickable:'true'}};
  const label=idLabel('subwallet_tv_merchant_name',name);
  u.nodes=[tab('商户平台',true),tab('支付平台',false),uiLabel('可开通'),idLabel('subwallet_iv_back','返回'),item,label];
  assert.equal(merchantRow(u,'商户平台',name),label);
  assert.throws(()=>merchantRow(u,'支付平台',name));
  u.nodes.push(label);assert.throws(()=>merchantRow(u,'商户平台',name));
  u.focus=sitApp+'/.ChooseWalletActivity';
  const choose={...idLabel('subwallet_rl_item_choose',''),attrs:{clickable:'true'}};
  u.nodes=[uiLabel('选择数字钱包'),idLabel('title_left_ly','返回'),idLabel('subwallet_cw_merchantname',name),
    idLabel('subwallet_cw_subwalletname','添加数字人民币钱包到'+name+'使用'),idLabel('subwallet_wallet_item_icon','浙商银行'),
    idLabel('subwallet_wallet_name','浙商银行钱包'),idLabel('subwallet_wallet_suffix','(0001)'),choose];
  assert.equal(chosen(u,name,'10000000001'),choose);assert.throws(()=>chosen(u,name,'10000000002'));
  u.one('#subwallet_wallet_item_icon').label='其他银行';assert.throws(()=>chosen(u,name,'10000000001'));
  const platform='双平台（实名一致手机号一致）23';
  u.nodes=[idLabel('tv_btn_reject','拒绝'),idLabel('tv_btn_allow','同意'),idLabel('tv_merchant_name',platform),
    uiLabel('要求实名一致开通钱包快付'),idLabel('tv_dialog_content',platform+'留存的实名信息需与浙商银行钱包实名信息一致，证件')];
  verifyOffer(u,true);u.one('#tv_dialog_content').label='无实名要求';assert.throws(()=>verifyOffer(u,true));
  const {anonymousPrompt}=await import('../src/scenarioQuick.ts');
  u.nodes=['确认平台账号'].map(uiLabel).concat(idLabel('title_left_ly','返回'),idLabel('pb','第2步，共3步'),
    idLabel('subwallet_cw_merchantname','虚拟推送'),idLabel('subwallet_cw_subwalletname','确认开通钱包快付的虚拟推送账号'),
    idLabel('subwallet_confirm_tv_wallet','SIT(0001)'),{...idLabel('subwallet_confirm_cb',''),attrs:{checked:'false'}},
    idLabel('suwabllet_confirm_agreement','我已阅读并同意《服务协议》'),idLabel('subwallet_confirm_btn','注册并开通'));
  anonymousPrompt(u,'虚拟推送','0001');assert.throws(()=>anonymousPrompt(u,'虚拟推送','0002'));
  u.one('#subwallet_confirm_cb').attrs.checked='true';assert.throws(()=>anonymousPrompt(u,'虚拟推送','0001'));
  const named='支付平台（要求实名一致、手机号一致）21';
  u.nodes=[idLabel('tv_dialog_title','开通钱包快付需升级实名钱包'),idLabel('tv_btn_allow','升级钱包'),
    idLabel('tv_btn_reject','取消'),idLabel('cl_upgrade_push_dialog','')];
  anonymousPrompt(u,platform,'0001');assert.throws(()=>anonymousPrompt(u,named,'0001'));
  u.one('#tv_btn_reject').label='拒绝';u.nodes.push(idLabel('tv_dialog_content',named+'申请获取姓名、证件类型、证件号码'));
  anonymousPrompt(u,named,'0001');assert.throws(()=>anonymousPrompt(u,platform,'0001'));
}
// 第二十批只读保护、收钱金额和语音还原。全部使用隔离夹具。
{
  const {accessScenarios,checkQuery,digitalLink,checkAppeal,bioGuide,gradeChoice}=await import('../src/scenarioAccess.ts');
  const {receiptCode,enableVoice,restoreVoice,voiceMenu}=await import('../src/scenarioCollect.ts');
  const u=new SitDevice(serial),a=u.accounts.find(x=>x.id==='payer');
  const sess={target:a,origin:a,ui:u,runId:'fixture-collect',id:'CASE-131',options:{capture:false},changed:false,
    journal:new RestoreJournal(pendingRestore())};
  u.focus=sitApp+'/.H5Activity';
  const choice=['浙商银行','选择升级实名钱包类型','返回','当前钱包未实名','二类钱包','三类钱包','仅需实名认证，无需绑卡'];
  u.nodes=choice.concat('升级到二类钱包','实名认证','绑定银行卡').map(uiLabel);
  gradeChoice(u,false);assert.throws(()=>gradeChoice(u,true));
  u.nodes=choice.concat('升级到三类钱包').map(uiLabel);
  gradeChoice(u,true);assert.throws(()=>gradeChoice(u,false));
  u.nodes.push(uiLabel('绑定银行卡'));assert.throws(()=>gradeChoice(u,true));
  const link={...uiLabel('数字身份服务协议'),attrs:{class:'android.widget.Button',clickable:'true'}};
  const create={...uiLabel('立即创建'),bounds:[100,120,600,170]};
  u.nodes=['创建数字身份','身份快验','安全可靠','点击“立即创建”即同意','返回'].map(uiLabel).concat(link,create);
  assert.equal(digitalLink(u),link);
  link.bounds=create.bounds;
  assert.throws(()=>digitalLink(u));
  const notice='钱包信息查询涉及您的个人隐私，仅限本人使用居民身份证查询，每三十天内查询次数为5次。';
  for(const mode of ['本人核身','本人核身','已同意','未确认','空白页','次数变更','未启用','重复按钮','自动重试']){
    const q=new SitDevice(serial),id='CASE-195',actor={fields:{walletId:'0201000000006848'}};
    q.focus=u.focus;
    const consent={...uiLabel(''),attrs:{class:'android.widget.CheckBox',checked:'false',clickable:'true',enabled:'true'}};
    const button={...uiLabel('申请查询'),attrs:{class:'android.widget.Button',enabled:'false',clickable:'true'}};
    q.nodes=['查询须知',mode==='次数变更'?notice.replace('5次','1次'):notice,'返回','我已阅读并同意'].map(uiLabel);
    q.nodes.push(consent,button,{...uiLabel('个人钱包查询授权及服务协议'),attrs:{clickable:'true'}});
    if(mode==='已同意')button.attrs.enabled='true';
    if(mode==='重复按钮')q.nodes.push(button);
    let sent=0,agreed=0;
    q.touch=n=>{
      if(n===consent){agreed++;if(mode!=='未启用')button.attrs.enabled='true';return;}
      assert.equal(n,button);assert.equal(agreed,1);sent++;
      q.nodes=mode==='空白页'?[]:['身份验证','请使用身份证 NFC','返回'].map(uiLabel);
    };
    q.refresh=async()=>{};
    if(mode==='本人核身')assert.equal(checkQuery(q),consent);
    const options={confirmBusiness:mode==='未确认'?'':id,focusRetries:mode==='自动重试'?1:0};
    await assert.rejects(accessScenarios[id].submit({ui:q,id,origin:actor,target:actor,options}),
      mode==='本人核身'?/需本人核身/:mode==='空白页'?/未重试/:/未确认|未提交|未申请|不唯一/);
    assert.equal(sent,['本人核身','空白页'].includes(mode)?1:0);
    assert.equal(agreed,sent||Number(mode==='未启用'));
  }
  u.focus=sitApp+'/.RiskLimitAppealMainActivity';
  u.nodes=['风险管控申诉','申诉钱包选择','继续','每次仅支持对1个钱包进行申诉'].map(uiLabel);
  u.nodes.push(idLabel('ll_select_wallet','浙商银行2000********0001'),idLabel('tv_select_appeal_wallet','2000********0001'),
    idLabel('tv_support_banks','仅限浙商银行'),idLabel('tv_appeal_hint','人脸识别、NFC，同意，身份证件号码'));
  checkAppeal(sess);u.one('#ll_select_wallet').label='其他银行2000********0001';
  assert.throws(()=>checkAppeal(sess));
  u.focus=sitApp+'/.VerificationBioGuideActivity';
  u.nodes=['生物支付','指纹支付','返回'].map(uiLabel);
  u.nodes.push({...uiLabel('开启'),id:'verification_guide_start_bt'},idLabel('verification_guide_details_tv','转账、兑换和消费时验证指纹'));
  bioGuide(u);u.one('开启').attrs.enabled='false';assert.throws(()=>bioGuide(u));
  u.focus=sitApp+'/.MainActivity';
  const reset=()=>{
    u.nodes=['收钱','收款记录','向我付钱','关闭收钱'].map(uiLabel);
    u.nodes.push(idLabel('main_tv_collect_nickname','浙商银行钱包(0001)'),idLabel('main_btn_set_collect_amount','设置金额'),
      idLabel('title_right_ly','更多'),{...idLabel('main_cv_qr_code','收款二维码'),bounds:[10,10,520,520]},
      {...idLabel('main_iv_collect_qr_code',''),bounds:[20,20,500,500]});
  };
  reset();receiptCode(sess);
  u.one('#main_tv_collect_nickname').label='其他银行(0001)';assert.throws(()=>receiptCode(sess));
  reset();u.one('#main_iv_collect_qr_code').bounds[0]=-1;assert.throws(()=>receiptCode(sess));
  reset();u.one('设置金额').label='清除金额';u.nodes.push(idLabel('main_tv_collect_amount','¥0.01'));
  receiptCode(sess,true);assert.throws(()=>receiptCode(sess));u.one('#main_tv_collect_amount').label='¥1.01';
  assert.throws(()=>receiptCode(sess,true));
  reset();
  const start='开启收钱到账语音提醒',stop='关闭收钱到账语音提醒';
  let on=false,changes=0;
  u.read=()=>{};
  u.tap=async key=>{
    if(key==='#title_right_ly'){
      u.nodes=[idLabel('common_view_dialog_fragment_item_cancel','取消'),uiLabel(on?stop:start)];return;
    }
    if(key!=='#common_view_dialog_fragment_item_cancel'){
      assert.equal(key,on?stop:start);
      assert.equal(JSON.parse(readFileSync(pendingRestore(),'utf8')).baseline,'VOICE0');
      changes++;on=!on;
    }
    reset();
  };
  await enableVoice(sess);
  assert.equal(changes,1);assert.equal(on,true);assert.equal(sess.voiceWasOn,false);
  await restoreVoice(sess);
  assert.equal(changes,2);assert.equal(on,false);assert.equal(sess.voiceWasOn,undefined);sess.journal.clear();
  on=true;await enableVoice(sess);assert.equal(sess.voiceWasOn,true);
  await restoreVoice(sess);assert.equal(changes,2);assert.equal(on,true);sess.journal.clear();
  assert.throws(()=>voiceMenu(u));
}
// 独立回归的前置、边界条件和退出保护。绝不对真实设备执行。
{
  const {runIndependent,returnFromScenario}=await import('../src/independentRun.ts');
  const {registeredCard,feedbackMatches,feedbackDraft,feedbackAccepted}=await import('../src/scenarioCards.ts');
  const {originalPinScreen}=await import('../src/scenarioPassword.ts');
  const {realRecoveryPage,recoverCode,recoveryWallet,recoveryPin}=await import('../src/scenarioPassword.ts');
  // 195 只退出已确认的读证引导，按钮用途不明确时保持原地。
  for(const next of ['下一步','未知']){
    const ui=new SitDevice(serial),target={id:'payer'};
    ui.focus=sitApp+'/.NfcDisplayGuideActivity';
    ui.nodes=[idLabel('nfc_display_back','返回'),idLabel('nfc_display_btn_title',next),
      uiLabel('验证身份证'),uiLabel('本次操作需要验证您本人的身份证\n请准备好证件原件用于验证')];
    let taps=0,home=0;
    ui.tap=async key=>{
      assert.equal(key,'#nfc_display_back');taps++;
      ui.focus=sitApp+'/.MainActivity';
      ui.nodes=[idLabel('ll_pay_and_collect',''),idLabel('main_front_ll_org_info','浙商银行')];
    };
    ui.waitFront=async a=>assert.equal(a,target);
    ui.expectHome=(a,n)=>{assert.equal(a,target);assert.equal(n,18500);home++;};
    const leave=returnFromScenario({ui,id:'CASE-195',target,targetBalance:18500});
    if(next==='下一步')await leave;else await assert.rejects(leave,/退出路径/);
    assert.equal(taps,Number(next==='下一步'));assert.equal(home,taps);
  }
  const resetPage=new SitDevice(serial);
  resetPage.focus=sitApp+'/.H5Activity';
  const blankField={...uiLabel(''),attrs:{class:'android.widget.EditText'}};
  resetPage.nodes=[...['验证实名信息','输入本人身份证信息','身份证号码','姓名','继续','返回'].map(uiLabel),
    {...blankField},{...blankField}];
  realRecoveryPage(resetPage);
  resetPage.nodes.at(-1).label='已有值';
  assert.throws(()=>realRecoveryPage(resetPage));
  resetPage.focus=sitApp+'/.VerifyCodeActivity';
  resetPage.nodes=[...masks(),uiLabel('手机号登录')];
  resetPage.input=()=>assert.fail('找回登录密码不允许在登录页输入验证码');
  await assert.rejects(recoverCode({ui:resetPage,target}),/禁止输入/);
  resetPage.nodes.push(uiLabel('找回登录密码'));
  resetPage.one('#verify_input').label='1';
  await assert.rejects(recoverCode({ui:resetPage,target}),/禁止输入/);
  const pick={ui:resetPage,target,targetBalance:0};
  resetPage.focus=sitApp+'/.VerifyWalletActivity';
  resetPage.nodes=[uiLabel('找回登录密码'),uiLabel('选择可验证的钱包'),idLabel('user_item_verify_wallet_cl',''),
    idLabel('user_item_verify_wallet_tv_wallet_inst','浙商银行 100****0000'),idLabel('user_item_verify_wallet_tv_wallet_name','SITONE'),
    idLabel('user_item_verify_wallet_iv_select','已选中'),idLabel('common_view_layout_action_btn_tv','验证“当前”')];
  assert.throws(()=>recoveryWallet(pick));
  resetPage.nodes.at(-1).label='验证“SITONE”';
  assert.equal(recoveryWallet(pick),'SITONE');
  resetPage.nodes.push(idLabel('user_item_verify_wallet_cl',''));
  assert.throws(()=>recoveryWallet(pick));
  resetPage.focus=sitApp+'/.VerifyPwdActivity';
  resetPage.nodes=[uiLabel('找回登录密码'),uiLabel('输入钱包支付密码'),idLabel('tv_secondary','SITONE(0000)支付密码'),
    {...idLabel('payPwdView','密码输入栏'),attrs:{enabled:'true',text:''}}];
  recoveryPin(pick,'SITONE');
  assert.throws(()=>recoveryPin(pick,'SITTWO'));
  resetPage.nodes.push(uiLabel('确认付款'));
  assert.throws(()=>recoveryPin(pick,'SITONE'));
  const {matchingOrder,cardDetails}=await import('../src/scenarioServices.ts');
  const guide=new SitDevice(serial);
  const invoice={merchant:'测试商户',orderNo:'ORDER-SAMPLE',status:'成功',amount:'1.20',cardTail:'3456',
    benefit:'电影票',expiry:'2030-02-01',balance:'12.00',cardStatus:'有效',refundable:'5.00'};
  for(const [page,line] of [['交易记录','测试商户 ORDER-SAMPLE 收入 1.20 成功'],
    ['查询权益','电影票 2030-02-01'],['卡片详情','余额12.00元 有效'],['退卡申请','退卡规则 可退5.00元']]){
    guide.nodes=[page,'测试商户 尾号3456',line].map(uiLabel);
    cardDetails(guide,page,invoice);
    assert.throws(()=>cardDetails(guide,page,{...invoice,cardTail:'9898'}));
    guide.nodes.pop();
    assert.throws(()=>cardDetails(guide,page,invoice));
  }
  guide.nodes=['测试商户 ORDER-SAMPLE 11.20 成功','其他订单 1.20 成功'].map(uiLabel);
  assert.throws(()=>matchingOrder(guide,invoice));
  guide.nodes=['测试商户 ORDER-SAMPLE 1.20 成功','其他商户 ORDER-SAMPLE 1.20 成功'].map(uiLabel);
  assert.throws(()=>matchingOrder(guide,invoice));
  const {transferEntry,addCardPreview}=await import('../src/scenarioDraft.ts');
  const rechargeForm=new SitDevice(serial);
  rechargeForm.focus=sitApp+'/.RechargeWalletActivity';
  const bankLink={...idLabel('recharge_tv_from_mobile_in_1','从手机银行转入'),bounds:[100,340,600,390],attrs:{enabled:'true',clickable:'true'}};
  rechargeForm.nodes=[uiLabel('充钱包'),uiLabel('下一步'),idLabel('recharge_footer','浙商银行'),idLabel('recharge_input_edit',''),
    idLabel('recharge_wallet_balance','当前余额 1.20元'),idLabel('recharge_wallet_limit_tip','本次最多可充 1,000.00元'),
    {...idLabel('recharge_btn_next_1',''),attrs:{enabled:'false'},bounds:[100,120,600,320]}, bankLink];
  const rechargeData={ui:rechargeForm,targetBalance:120};
  transferEntry(rechargeData);
  assert.throws(()=>transferEntry({...rechargeData,targetBalance:121}));
  bankLink.attrs.enabled='false';assert.throws(()=>transferEntry(rechargeData));
  rechargeForm.nodes=[uiLabel('请选择银行卡'),idLabel('common_view_picker_tail_tv_hint','添加新卡充钱'),
    {...idLabel('common_view_picker_cl_tail',''),attrs:{clickable:'true'}},
    idLabel('common_view_picker_item_tv_name','浙商银行储蓄卡（0123）'),
    idLabel('common_view_picker_item_tv_name','浙商银行储蓄卡（4567）'),uiLabel('浙商银行储蓄卡（0123）已选中')];
  assert.equal(addCardPreview(rechargeForm,['0123','4567']),'0123');
  assert.throws(()=>addCardPreview(rechargeForm,['0123','7890']));
  rechargeForm.nodes[4].label='其他银行储蓄卡（4567）';
  assert.throws(()=>addCardPreview(rechargeForm,['0123','4567']));
  const {chargeCandidates,queryRecipient}=await import('../src/scenarioDraft.ts');
  const {receiptSwitch,confirmReceiptOff}=await import('../src/phoneReceipt.ts');
  const settings=new SitDevice(serial);
  settings.focus=sitApp+'/.H5Activity';
  settings.nodes=['允许手机号收款','开启后，允许他人通过手机号向您转账。','返回',
    '浙商银行,浙商银行钱包,尾号0001,允许手机号收款已关闭'].map(uiLabel);
  const toggle={...uiLabel(''),attrs:{enabled:'true',clickable:'true',class:'android.widget.ToggleButton',checked:'false'}};
  settings.nodes.push(toggle);
  assert.equal(receiptSwitch(settings,'10000000001').on,false);
  settings.nodes[3].label=settings.nodes[3].label.replace('关闭','开启');
  assert.equal(receiptSwitch(settings,'10000000001').on,true);
  assert.throws(()=>receiptSwitch(settings,'10000000002'));
  settings.nodes.push(toggle);
  assert.throws(()=>receiptSwitch(settings,'10000000001'));
  settings.nodes.pop(); toggle.bounds=[120,0,131,35];
  assert.throws(()=>receiptSwitch(settings,'10000000001'));
  settings.nodes=['您确定关闭吗？','关闭后，他人将无法通过手机号向您发起转钱，其他收钱方式不受影响','取消'].map(uiLabel);
  settings.nodes.push(idLabel('commonview_notice_ensure_btn','仍要关闭'));
  assert.equal(confirmReceiptOff(settings),'#commonview_notice_ensure_btn');
  settings.nodes[1].label='关闭后无法使用其他业务';
  assert.throws(()=>confirmReceiptOff(settings));
  const form=new SitDevice(serial);
  const recipient='10000000001';
  const formPage=sitApp+'/.TransferMoneyActivity';
  form.focus=formPage;
  form.nodes=[idLabel('common_view_decp_account_et',recipient),idLabel('transfer_phone_next_btn','确定'),
    uiLabel('浙商银行,浙商银行已选中')];
  let calls=0,reads=0;
  form.touch=button=>{assert.equal(button.id,'transfer_phone_next_btn');calls++;};
  form.refresh=async()=>{};
  form.ctx={activity:()=>++reads===1?sitApp+'/.TransferPreEnterAmountActivity':formPage};
  await assert.rejects(queryRecipient(form,'10000000003'),/未确认本行手机号/);
  assert.equal(calls,0);
  await assert.rejects(queryRecipient(form,recipient),e=>!e.blocked&&e.message.includes('退回原手机号'));
  assert.equal(calls,1);
  form.ctx.activity=()=>sitApp+'/.TransferEnterAmountActivity';
  form.refresh=async()=>{form.nodes=[uiLabel('收款钱包'),uiLabel('立即转钱'),idLabel('transfer_item_money_editable_amount_et','')];};
  await queryRecipient(form,recipient);
  assert.equal(calls,2);
  const {selectRegisteredBank,recipientUnavailable}=await import('../src/fundsRun.ts');
  const messageUi=new SitDevice(serial);
  messageUi.focus=formPage;
  const close=idLabel('commonview_notice_cancel_no_title','确定');
  close.attrs.clickable='true';
  messageUi.nodes=[idLabel('commonview_notice_content_no_title','对方手机号在您选择的运营机构无钱包或关闭手机号转钱功能。'),close];
  assert.ok(recipientUnavailable(messageUi));
  close.label='确认支付';
  assert.ok(!recipientUnavailable(messageUi));
  const bankUi=new SitDevice(serial);
  bankUi.focus=formPage;
  const marker='浙商银行,浙商银行未选中';
  bankUi.nodes=[idLabel('transfer_phone_next_btn','确定'),idLabel('common_view_decp_account_et',recipient),
    uiLabel('手机号转钱'),uiLabel('请选择收款人开通钱包的运营机构'),uiLabel(marker),uiLabel('其他银行已选中')];
  bankUi.one('手机号转钱').attrs.selected='true';
  bankUi.one('确定').attrs.enabled='false';
  bankUi.tap=async key=>{
    assert.equal(key,marker);
    bankUi.one(marker).label='浙商银行,浙商银行已选中';
    bankUi.one('确定').attrs.enabled='true';
  };
  await assert.rejects(selectRegisteredBank(bankUi,recipient),/未改选/);
  bankUi.nodes.pop();
  bankUi.nodes.pop();
  bankUi.nodes.push(uiLabel('钱包编号转钱'),idLabel('tv_transfer_money_all_inst_name','其他银行一'),
    idLabel('tv_transfer_money_all_inst_name','其他银行二'));
  bankUi.swipe=async()=>{};
  await assert.rejects(selectRegisteredBank(bankUi,recipient),/列表末尾/);
  bankUi.swipe=async()=>{bankUi.one('#common_view_decp_account_et').label='';};
  await assert.rejects(selectRegisteredBank(bankUi,recipient),/滚动后收款手机号/);
  bankUi.one('#common_view_decp_account_et').label=recipient;
  bankUi.swipe=async up=>{assert.equal(up,true);bankUi.nodes.push(uiLabel(marker));};
  await selectRegisteredBank(bankUi,recipient);
  assert.ok(bankUi.has('浙商银行,浙商银行已选中'));
  const ui=new SitDevice(serial);
  const primary=ui.accounts.find(a=>a.id==='payer');
  const sample={origin:primary,target:primary,ui,targetBalance:2000,stage:async(key,fn)=>fn()};
  ui.focus=sitApp+'/.H5Activity';
  ui.input=()=>assert.fail('只读样本不允许原始输入');
  ui.keys=async()=>assert.fail('预检未通过时禁止验密');
  ui.back=async()=>assert.fail('未知页面不得退出');
  ui.tap=async()=>assert.fail('缺少业务条件时不得点击');
  ui.nodes=[uiLabel('其他应用弹窗')];
  await assert.rejects(returnFromScenario(sample),/退出路径/);
  await assert.rejects(runIndependent({...sample,id:'CASE-086'}),/境外钱包/);
  ui.nodes=[uiLabel('选择相关钱包 浙商银行钱包1234')];
  assert.equal(feedbackMatches(ui,'2000000000001234'),true);
  assert.equal(feedbackMatches(ui,'2000000000004321'),false);
  assert.equal(feedbackMatches(ui,'10000001234'),false);
  ui.nodes.push(uiLabel('选择相关钱包 浙商银行钱包4321'));
  assert.equal(feedbackMatches(ui,'2000000000001234'),false);
  ui.focus=sitApp+'/H5Activity';
  ui.nodes=['问题反馈','问题类别 其他','上传截图0/3（选填）','选择相关钱包浙商银行钱包1234','提交'].map(uiLabel);
  const input={...uiLabel('SIT CASE093 order feedback test only. No action needed.'),attrs:{class:'android.widget.EditText'}};
  ui.nodes.push(input);
  feedbackDraft(ui,'2000000000001234');
  assert.throws(()=>feedbackDraft(ui,'2000000000001235'));
  input.label='其他内容';assert.throws(()=>feedbackDraft(ui,'2000000000001234'));
  ui.nodes=[uiLabel('问题反馈'),uiLabel('提交')];assert.equal(feedbackAccepted(ui),false);
  ui.nodes=[uiLabel('您的反馈已提交成功，您可前往头像活动中心查看。')];assert.equal(feedbackAccepted(ui),true);
  ui.nodes.push(uiLabel('网络异常'));assert.equal(feedbackAccepted(ui),false);
  ui.nodes=['银行卡管理','银行卡扣款管理','+ 绑定银行卡','浙商银行,储蓄卡,尾号3456'].map(uiLabel);
  assert.equal(registeredCard(sample),ui.nodes[3]);
  const original=ui.nodes[2];
  ui.nodes[2]={...original,attrs:{class:'android.widget.Button',clickable:'true'}};
  ui.nodes.push({...original,attrs:{class:'android.widget.TextView',clickable:'false'}});
  assert.equal(registeredCard(sample),ui.nodes[3]);
  ui.nodes.at(-1).bounds=[0,91,99,190];
  assert.throws(()=>registeredCard(sample));
  ui.nodes.pop();ui.nodes[2]=original;
  ui.nodes[3].label='其他银行,储蓄卡,尾号3456';
  assert.throws(()=>registeredCard(sample));
  ui.nodes[3].label='浙商银行,储蓄卡,尾号8888';
  assert.throws(()=>registeredCard(sample));
  ui.nodes.push(uiLabel('浙商银行,储蓄卡,尾号3456'));
  assert.deepEqual(chargeCandidates(ui,primary.fields.cardNo),['8888','3456']);
  ui.nodes.at(-1).label='其他银行,储蓄卡,尾号3456';
  assert.throws(()=>chargeCandidates(ui,primary.fields.cardNo));
  ui.nodes.at(-1).label='浙商银行,储蓄卡,尾号8888';
  assert.throws(()=>chargeCandidates(ui,primary.fields.cardNo));
  ui.nodes=['修改支付密码','请输入原支付密码','浙商银行(0001)支付密码'].map(uiLabel);
  assert.equal(originalPinScreen(sample),ui.nodes[2]);
  ui.nodes[2].label='浙商银行(0002)支付密码';
  assert.throws(()=>originalPinScreen(sample));
  const recharge=new SitDevice(serial);
  recharge.focus=sitApp+'/.RechargeWalletActivity';
  const upgradeStep=()=>scenarios['CASE-102'].exercise({ui:recharge,id:'CASE-102'});
  const setButton=suffix=>{
    recharge.nodes=[uiLabel('充钱包'),idLabel('recharge_footer','浙商银行'),idLabel('recharge_input_edit',''),
      {...idLabel('recharge_btn_bankcard_'+suffix,'银行卡充钱'),attrs:{enabled:'true',clickable:'true'}}];
  };
  recharge.tap=async()=>assert.fail('非登记入口或已有金额禁止点击');
  setButton(1);await assert.rejects(upgradeStep(),/空金额入口/);
  setButton(2);recharge.one('#recharge_input_edit').label='0.01';
  await assert.rejects(upgradeStep(),/空金额入口/);
  for(const suffix of [2,3]){
    setButton(suffix);
    recharge.tap=async key=>{
      assert.equal(key,'#recharge_btn_bankcard_'+suffix);
      recharge.nodes=['绑卡升级为二类钱包','取消'].map(uiLabel);
    };
    await upgradeStep();
  }
  const pin=new SitDevice(serial);
  let presses=0;
  pin.focus=sitApp+'/.VerifyPwdActivity';
  const clearPin=()=>{
    pin.focus=sitApp+'/.VerifyPwdActivity';
    pin.nodes=['修改支付密码','请输入原支付密码','SITTEST(0000)支付密码'].map(uiLabel);
    pin.nodes.push({...idLabel('payPwdView','密码输入栏'),attrs:{enabled:'true',text:''}});
  };
  pin.input=()=>assert.fail('口令测试只允许专用键盘');
  pin.keys=async(key,digit)=>{
    assert.equal(key,'pwd');assert.equal(digit.length,1);
    assert.equal(digit,target.fields.payPwd[presses++]);
    if(presses===6){pin.focus=sitApp+'/.setting.activity.SetPwdActivity';pin.nodes=[uiLabel('设置新支付密码')];}
    else pin.one('#payPwdView').label='密码输入栏，共6位，当前输入'+presses+'位';
  };
  pin.refresh=async()=>{};
  const {validateOriginal}=await import('../src/b04Live.ts');
  const pinStep=()=>validateOriginal({ui:pin,target,targetBalance:0,captureCheckpoint:()=>{}},target.fields.payPwd);
  clearPin();
  pin.one('#payPwdView').label='密码输入栏，共6位，当前输入1位';
  await assert.rejects(pinStep(),/位数不一致/);
  assert.equal(presses,0);
  clearPin();await pinStep();assert.equal(presses,6);
  presses=0;clearPin();
  pin.refresh=async()=>{pin.one('#payPwdView').label='密码输入栏，共6位，当前输入2位';};
  await assert.rejects(pinStep(),/位数不一致/);
  assert.equal(presses,1);
  ui.nodes=['软钱包','已在首页展示','浙商银行'].map(uiLabel);
  const released=new Session('CASE-068',serial,{batchId:'batch-gate',capture:false});
  released.ui.verify=()=>{};
  await assert.rejects(released.initial(),/挂失样本/);
  (await import('../src/record.ts')).finishRun(released.runId,'blocked','缺少挂失样本');
  assert.match(sitSpec(sitApp,'CASE-035').effect,/5486.*双方/);
  assert.match(sitSpec(sitApp,'CASE-036').effect,/不提交付款/);
  assert.equal(sitSpec(sitApp,'CASE-036').steps.some(([key])=>key==='amount'),false);
  const {posCashier,cardPaymentDeclined}=await import('../src/b08Live.ts');
  const cashier=new SitDevice(serial);
  cashier.focus=sitApp+'/.cashier.activity.CashierMainActivity';
  const node=(id,label)=>({...uiLabel(label),id});
  cashier.nodes=[node('cashier_payee_name','向 商户_测零九 付款'),node('cashier_tv_payer_wallet_name','浙商银行钱包'),
    node('cashier_tv_payer_wallet_id','(3870)'),node('cashier_main_amount','1.01'),
    node('cashier_tv_payer_wallet_extra','可用\u00a040.82元'),node('cashier_main_bt_next','立即付钱')];
  const state=()=>posCashier(cashier,'商户_测零九','10000003870','1.01',4082);
  assert.equal(state(),'confirm');
  cashier.nodes.push(uiLabel('请输入钱包支付密码'),node('cashier_main_cl_pwd_root_view',''),
    node('cashier_pwd_password_input','密码输入栏'),node('cashier_pwd_amount','1.01'));
  assert.equal(state(),'pin');
  for(const [key,wrong] of [['cashier_payee_name','向 其他商户 付款'],['cashier_main_amount','1.00'],['cashier_pwd_amount','1.00'],
    ['cashier_tv_payer_wallet_id','(9999)'],['cashier_tv_payer_wallet_extra','可用40.81元'],['cashier_pwd_password_input','当前输入1位']]){
    const field=cashier.one('#'+key),label=field.label;
    field.label=wrong;assert.equal(state(),undefined);field.label=label;
  }
  cashier.nodes.push(uiLabel('银行卡支付'));assert.equal(state(),undefined);
  cashier.nodes.pop();
  const extra='可用 0.00 元，支持随用随充，从银行卡补足';
  const combined='付款钱包 浙商银行 浙商银行钱包(3870)'+extra;
  cashier.one('#cashier_tv_payer_wallet_extra').label=extra;
  cashier.one('#cashier_main_amount').label=cashier.one('#cashier_pwd_amount').label='0.01';
  cashier.nodes.push(node('cashier_cv_payer_info',combined));
  const topup=(ordered=true)=>posCashier(cashier,'商户_测零九','10000003870','0.01',0,ordered);
  assert.equal(topup(),'pin');
  assert.equal(topup(false),undefined);
  cashier.nodes.at(-1).label=combined.replace('3870','9999');assert.equal(topup(),undefined);
  cashier.nodes.at(-1).label=combined;
  cashier.nodes.splice(6,4);assert.equal(topup(),'confirm');
  cashier.nodes.push(uiLabel('银行卡支付'));assert.equal(topup(),undefined);
  cashier.focus=sitApp+'/.cashier.activity.CashierResultActivity';
  cashier.nodes=[node('cashier_result_title','支付失败'),node('cashier_result_detail','交易失败'),node('cashier_result_amount','0.01'),
    node('cashier_result_counterparty','付钱给 商户_测零九'),node('cashier_result_finish','完成')];
  assert.equal(cardPaymentDeclined(cashier,'商户_测零九','0.01'),true);
  assert.equal(cardPaymentDeclined(cashier,'其他商户','0.01'),false);
  for(const field of cashier.nodes){
    const saved=field.label;field.label='处理中';
    assert.equal(cardPaymentDeclined(cashier,'商户_测零九','0.01'),false);
    field.label=saved;
  }
  for(const id of ['CASE-018','CASE-019','CASE-020']){
    assert.equal(scenarios[id],undefined);
    assert.equal(livePlan(id).mode,'smallPay');
    assert.match(sitSpec(sitApp,id).effect,/POS/);
  }
}
// 查询异常也必须还原实名收款方的原开关，并核实账号和余额。
for (const initial of [true,false]){
  const {mobileQuery}=await import('../src/phoneReceipt.ts');
  const u=new SitDevice(serial);
  const real=u.accounts.find(a=>a.id==='sit-huangpeng'), anon=u.accounts.find(a=>a.id==='sit-round6-01');
  real.fields.balance='1.23';
  const journal=new RestoreJournal(pendingRestore());
  journal.accountRef=real.id;
  const s={origin:real,target:real,targetBalance:123,ui:u,id:'CASE-123',runId:'fixture-mobile',
    stage:async(key,task)=>task(),journal,changed:false};
  let active=real,on=initial,presses=0;
  const parent=()=>{u.nodes=['手机号收款设置','允许手机号收款','默认收款钱包设置'].map(uiLabel);};
  const state=()=>{
    u.focus=sitApp+'/.H5Activity';
    u.nodes=['允许手机号收款','返回','开启后，允许他人通过手机号向您转账。',
      '浙商银行,浙商银行钱包,尾号'+real.fields.phone.slice(-4)+',允许手机号收款已'+(on?'开启':'关闭')].map(uiLabel);
    u.nodes.push({...uiLabel(''),attrs:{class:'android.widget.ToggleButton',enabled:'true',clickable:'true'}});
  };
  u.expectHome=(a,b)=>{assert.equal(a,active);assert.equal(b,a===real?123:0);};
  u.loginReady=u.read=()=>{};
  u.login=async a=>{active=a;};u.logout=async a=>{assert.equal(a,active);active=null;};
  u.my=async a=>{assert.equal(a,real);u.nodes=[idLabel('tv_me_wallet_num','1')];};
  u.refresh=async()=>{};
  u.tap=async key=>{
    if(key==='支付设置')u.nodes=['支付设置','手机号收款设置'].map(uiLabel);
    else if(key==='手机号收款设置'||key==='返回')parent();
    else if(key==='允许手机号收款')state();
    else{assert.equal(key,'#commonview_notice_ensure_btn');on=false;state();}
  };
  u.touch=b=>{
    assert.equal(b.attrs.class,'android.widget.ToggleButton');
    assert.equal(JSON.parse(readFileSync(journal.path,'utf8')).baseline,'PHONE0');
    presses++;
    if(!on){on=true;state();}
    else u.nodes=[...['您确定关闭吗？','关闭后，他人将无法通过手机号向您发起转钱','取消'].map(uiLabel),idLabel('commonview_notice_ensure_btn','仍要关闭')];
  };
  await assert.rejects(mobileQuery(s,anon,async()=>{
    assert.equal(active,anon);assert.equal(on,true);throw new Error('fixture-query-rejected');
  },async()=>{}),/fixture-query-rejected/);
  assert.equal(on,initial);assert.equal(s.changed,false);
  assert.equal(presses,initial?0:2);
  if(!initial)assert.equal(active,real);
  journal.clear();
}
// 通过完整的会话调度核对跨账号执行和阻塞退出，所有设备操作都使用隔离夹具。
for(const blocked of [false,true]){
  const job=new Session('CASE-112',serial,{batchId:'batch-sit-switch',capture:false});
  const phone=job.ui;
  const start=phone.accounts.find(a=>a.id==='double');
  const other=phone.accounts.find(a=>a.id==='sit-round6-01');
  let active=start;
  const trail=[];
  const home=()=>{
    phone.focus=sitApp+'/.MainActivity';
    phone.nodes=[idLabel('ll_pay_and_collect',''),idLabel('main_front_ll_org_info','浙商银行'),uiLabel('匿名钱包')];
  };
  home();
  phone.input=()=>assert.fail('切换账户夹具不得调用实际设备');
  phone.read=phone.verify=phone.loginReady=()=>{};
  phone.waitFront=async()=>{};
  phone.uniqueWallet=()=>active;
  phone.balance=()=>active===start?5:0;
  phone.expectHome=(who,balance)=>{
    assert.equal(active,who);assert.equal(phone.balance(),balance);
    assert.ok(phone.has('#ll_pay_and_collect'));
  };
  phone.logout=async who=>{
    assert.equal(active,who);
    assert.equal(JSON.parse(readFileSync(pendingRestore(),'utf8')).originRef,start.id);
    active=null;trail.push('out:'+who.id);
  };
  phone.login=async who=>{
    assert.equal(active,null);active=who;home();trail.push('in:'+who.id);
  };
  phone.tap=async key=>{
    assert.equal(active,other);
    if(key==='#ll_to_bank'){
      if(blocked)throw new SitStop('fixture-blocked');
      phone.focus=sitApp+'/.DepositActivity';
      phone.nodes=['需要升级钱包并绑定银行卡','去升级','取消'].map(uiLabel);
    }else{
      assert.equal(key,'取消');home();
    }
  };
  const result=await job.run();
  assert.equal(result.ok,!blocked,result.message);
  assert.equal(result.blocked,blocked,result.message);
  assert.deepEqual(trail,['out:'+start.id,'in:'+other.id,'out:'+other.id,'in:'+start.id]);
  assert.equal(active,start);
  assert.ok(!existsSync(pendingRestore()));
}
{
  const option={...uiLabel('挂失账号'),attrs:{class:'android.widget.RadioButton',enabled:'true',clickable:'true'}};
  const label={...uiLabel('挂失账号'),attrs:{class:'android.widget.TextView',clickable:'false'}};
  protect.nodes=[uiLabel('账号/钱包挂失'),uiLabel('当前账号：'+masked(fake)),uiLabel('挂失钱包'),
    {...uiLabel('挂失'),attrs:{enabled:'false'}},label,option];
  assert.equal(accountLossOption(protect,fake),option);
  assert.throws(()=>accountLossOption(protect,'10000000001'));
  protect.nodes.push({...option});
  assert.throws(()=>accountLossOption(protect,fake));
  protect.nodes.pop();
  option.attrs.enabled='false';
  assert.throws(()=>accountLossOption(protect,fake));
}
protect.nodes=['选择挂失方式','仅挂失账号','正在挂失 '+masked(fake),'\ue051 挂失账号和钱包','挂失账号和钱包'].map(uiLabel);
jointSelection(protect,fake);
assert.throws(()=>jointSelection(protect,'10000000001'));
protect.nodes[3].label='\ue051 仅挂失账号';
assert.throws(()=>jointSelection(protect,fake));
protect.nodes=['挂失账号','请输入登录密码','当前密码已隐藏','确定',masked(fake)+'的登录密码'].map(uiLabel);
checkIdentity(protect,fake,'挂失账号');
assert.throws(()=>checkIdentity(protect,fake,'解除挂失'));
assert.throws(()=>checkIdentity(protect,'10000000001','挂失账号'));
protect.nodes[1].label='输入钱包支付密码';
assert.throws(()=>checkIdentity(protect,fake,'挂失账号'));
await assert.rejects(Session.prototype.returnHome.call({id:'CASE-004',changed:true}),/尚未确认解挂/);
const {reserveFresh,updateFresh}=await import('../src/freshData.ts');
const {checkFresh,agreementReady,confirmation,enterEmptyProfile,rejectionVisible,cancelNegative,waitRegistrationPage,cancelEmptyRegistration}=await import('../src/walletLifecycle.ts');
const {loadData}=await import('../src/data.ts');
const beforeFresh=loadData().map(x=>x.id);
const unique=reserveFresh('run-fixture-first');
assert.equal(unique.skip,true);
assert.equal(unique.verified,false);
assert.equal(unique.fields.walletState,'待注册');
assert.throws(()=>reserveFresh('run-fixture-first'));
assert.throws(()=>updateFresh(unique,'run-fixture-unrelated','已注销'));
assert.deepEqual(loadData().slice(0,-1).map(x=>x.id),beforeFresh);
assert.ok(!new SitDevice(serial).accounts.some(a=>a.id===unique.id));
{
  const reg=new SitDevice(serial),pending={...unique,fields:{...unique.fields,walletState:'准备注册'}};
  const activity=sitApp+'/.SetPwdActivity',phases=['','other/.SetPwdActivity',sitApp+'/.PreLoginActivity',activity];
  reg.ctx.activity=()=>phases.shift();
  let reads=0;
  reg.refresh=async()=>{reads++;assert.equal(phases.length,0);reg.focus=activity;};
  await waitRegistrationPage(reg,async()=>{});
  assert.equal(reads,1);
  reg.ctx.activity=()=>activity;
  reg.refresh=async()=>{reg.focus=sitApp+'/.PreLoginActivity';};
  await assert.rejects(waitRegistrationPage(reg,async()=>{}),/已变化/);
  reg.focus=activity;
  const ready=[uiLabel('设置登录密码'),uiLabel('确认密码'),idLabel('user_activity_set_pwd_et_pwd','请输入登录密码'),
    idLabel('user_activity_set_pwd_et_pwd_confirm','再次输入新密码'),idLabel('user_activity_set_pwd_iv_back','返回'),
    {...idLabel('user_activity_set_pwd_btn_finish',''),attrs:{enabled:'false'}}];
  let clicks=[];
  reg.tap=async key=>{
    clicks.push(key);
    reg.focus=sitApp+'/.PreLoginActivity';
    reg.nodes=key==='#user_activity_set_pwd_iv_back'?[uiLabel('注册账号'),uiLabel('注册须知'),uiLabel('同意并注册'),
      idLabel('ivPhoneNumText',pending.fields.phone),idLabel('title_left_ly','返回')]:[uiLabel('手机号登录'),uiLabel('验证并登录')];
  };
  reg.nodes=ready;
  await assert.rejects(cancelEmptyRegistration(reg,pending,'other-run'));
  ready[2].label='●';
  await assert.rejects(cancelEmptyRegistration(reg,pending,pending.fields.freshRun));
  assert.equal(clicks.length,0);
  ready[2].label='请输入登录密码';
  await cancelEmptyRegistration(reg,pending,pending.fields.freshRun);
  assert.deepEqual(clicks,['#user_activity_set_pwd_iv_back','#title_left_ly']);
  const {leavePendingRegistration}=await import('../src/walletLifecycle.ts');
  reg.nodes=[uiLabel('注册账号'),uiLabel('注册须知'),uiLabel('同意并注册'),uiLabel('不同意'),
    idLabel('ivPhoneNumText','10000000000'),idLabel('title_left_ly','返回')];
  clicks=[];
  await assert.rejects(leavePendingRegistration(reg,pending,pending.fields.freshRun));
  reg.one('#ivPhoneNumText').label=pending.fields.phone;
  await assert.rejects(leavePendingRegistration(reg,pending,'other-run'));
  await assert.rejects(leavePendingRegistration(reg,{...pending,verified:true},pending.fields.freshRun));
  assert.deepEqual(clicks,[]);
  await leavePendingRegistration(reg,pending,pending.fields.freshRun);
  assert.deepEqual(clicks,['#title_left_ly']);
}
const exitProfile=new SitDevice(serial);
const exitSample={...unique,fields:{...unique.fields,walletState:'无钱包'}};
exitProfile.focus=sitApp+'/.H5Activity';
const backRow={...uiLabel('返回'),attrs:{class:'android.widget.Button'},bounds:[69,153,342,207]};
const backTop={...backRow,bounds:[0,96,171,225]};
const listRows=['选择运营机构','软钱包','硬钱包'].map(uiLabel);
exitProfile.nodes=[...listRows,backRow,uiLabel('选择运营机构'),backTop];
const profileRows=[uiLabel('软钱包'),idLabel('nav_my_item',''),idLabel('tv_me_phone',masked(unique.fields.phone)),idLabel('tv_me_wallet_num','0')];
let exits=0;
exitProfile.refresh=async()=>{};
exitProfile.touch=n=>{
  assert.equal(n,exits===0?backTop:backRow);
  if(exits++===0)exitProfile.nodes=[...listRows,backRow];
  else{exitProfile.focus=sitApp+'/.MainActivity';exitProfile.nodes=profileRows;}
};
exitProfile.tap=async key=>{
  assert.ok(['#nav_home_item','#nav_my_item'].includes(key));
  exitProfile.nodes=key==='#nav_home_item'?[idLabel('cl_main_no_wallet',''),idLabel('nav_my_item','')]:profileRows;
};
await cancelNegative(exitProfile,exitSample,exitSample.fields.freshRun);
assert.equal(exits,2);
await assert.rejects(cancelNegative(exitProfile,exitSample,'different'),/本次新号/);
const {openingEventSignal,smsRejection}=await import('../src/openingEvent.ts');
assert.equal(await openingEventSignal(serial),false); // 模拟环境禁止调用真机监听
for(const message of ['短信验证码校验未通过','（A123）验证码不正确','错误的验证码','手机验证码输入有误，请重试']){
  assert.ok(smsRejection.test(message));
}
for(const message of ['错误','验证码已发送','没有验证码错误','验证码错误次数上限','短信验证码已过期','请输入正确的验证码','支付密码错误']){
  assert.equal(smsRejection.test(message),false);
}
const testFreshUI=new SitDevice(serial);
testFreshUI.focus=sitApp+'/.H5Activity';
testFreshUI.nodes=[uiLabel('请输入验证码'),uiLabel('验证失败')];
assert.equal(rejectionVisible(testFreshUI),false);
testFreshUI.nodes.push(uiLabel('没有验证码错误'),uiLabel('验证码错误次数上限为 3 次'),uiLabel('请避免输入错误的验证码'));
assert.equal(rejectionVisible(testFreshUI),false);
testFreshUI.nodes.push(uiLabel('短信验证码输入有误，请重新输入'));
assert.equal(rejectionVisible(testFreshUI),true);
await assert.rejects(testFreshUI.login(target,'empty'),/无钱包协议样本/);
// 空首页已经显示，“我的”打开后才出现头像奖励。
const profile=new SitDevice(serial);
profile.focus=sitApp+'/.MainActivity';
const blank=[idLabel('cl_main_no_wallet',''),idLabel('nav_my_item','')];
profile.nodes=blank;
profile.refresh=async()=>{};
let picked=0;
profile.tap=async k=>{
  if(k==='#nav_my_item'){
    assert.equal(picked++,0);
    profile.nodes=[uiLabel('专属头像'),uiLabel('稍后领取')];
  }else{
    assert.equal(k,'稍后领取');
    profile.nodes=[uiLabel('软钱包'),idLabel('tv_me_phone',masked(unique.fields.phone)),idLabel('tv_me_wallet_num','0')];
  }
};
await enterEmptyProfile(profile,unique);
assert.equal(picked,1);
// 个人页先有控件，手机号和数量异步回填。整个过程只允许点击一次“我的”。
{
const slow=new SitDevice(serial);
slow.focus=sitApp+'/.MainActivity';slow.nodes=blank;
let myClicks=0,reads=0;
slow.tap=async key=>{
  assert.equal(key,'#nav_my_item');myClicks++;
  slow.nodes=[uiLabel('软钱包'),idLabel('tv_me_phone',''),idLabel('tv_me_wallet_num','--')];
};
slow.refresh=async()=>{
  if(slow.has('软钱包')&&++reads===2)slow.nodes=profileRows;
};
await enterEmptyProfile(slow,unique);
assert.equal(myClicks,1);
slow.nodes=blank;
slow.refresh=async()=>{};
await assert.rejects(enterEmptyProfile(slow,unique),/软钱包总数不符/);
assert.equal(myClicks,2);
const {openRegisteredWallet}=await import('../src/walletLifecycle.ts');
const opening={ui:slow,target:exitSample,origin:target,runId:unique.fields.freshRun,journal:{started:true}};
slow.nodes=[...profileRows,uiLabel('开通/添加钱包')];
await assert.rejects(openRegisteredWallet({...opening,runId:'other-run'}),/空钱包状态/);
await assert.rejects(openRegisteredWallet({...opening,journal:{started:false}}),/空钱包状态/);
await assert.rejects(openRegisteredWallet({...opening,target:{...exitSample,verified:true}}),/空钱包状态/);
}
{
  const {selectOpeningBank}=await import('../src/walletLifecycle.ts');
  const bankRow=(label,y)=>({...uiLabel(label),bounds:[69,y,1011,y+186],attrs:{clickable:'true'}});
  const base=[uiLabel('返回'),bankRow('软钱包',90),uiLabel('硬钱包'),uiLabel('选择运营机构')];
  const u=new SitDevice(serial),touches=[];
  u.focus='app/H5Activity';
  u.touch=n=>touches.push(n);
  u.refresh=async()=>{};
  const direct=bankRow('浙商银行,',640),popup=bankRow('浙商银行',500);
  u.nodes=[...base,bankRow('浙商银行,',0)];
  u.swipe=async up=>{assert.equal(up,false);u.nodes=[...base,direct];};
  await selectOpeningBank(u);
  assert.deepEqual(touches,[direct]);
  u.nodes=[...base,uiLabel('全部运营机构 30家')];
  u.tap=async key=>{
    assert.equal(key,'~全部运营机构');
    u.nodes.push(uiLabel('返回'),uiLabel('选择运营机构'),direct,popup);
  };
  await selectOpeningBank(u);
  assert.deepEqual(touches,[direct,popup]);
  await assert.rejects(selectOpeningBank(u),/层次不明/);
  u.nodes=[...base,direct,bankRow('浙商银行，',900)];
  await assert.rejects(selectOpeningBank(u),/不唯一/);
  u.swipe=async()=>{};
  u.nodes=[...base,bankRow('浙商银行,已开通',500),bankRow('其他银行,',800)];
  await assert.rejects(selectOpeningBank(u),/未找到/);
  assert.equal(touches.length,2);
}
{
  const {enterFocusedPin}=await import('../src/walletLifecycle.ts');
  const title='请设置6位支付密码',writes=[];
  let count=0,focused=false,accept=false;
  const key='~当前输入0位';
  const input={
    focus:'app/H5Activity',one:k=>{assert.equal(k,key);return k;},
    has:(page,label)=>page===title&&label==='~当前输入'+count+'位',
    touch:k=>{assert.equal(k,key);focused=true;},refresh:async()=>{},
    keys:async(layout,part)=>{assert.equal(layout,'pwd');assert.ok(focused);writes.push(part.length);if(accept)count+=part.length;}
  };
  await assert.rejects(enterFocusedPin(input,unique,title),/首位未确认/);
  assert.deepEqual(writes,[1]);
  focused=false;accept=true;
  await enterFocusedPin(input,unique,title);
  assert.deepEqual(writes,[1,1,5]);
  await assert.rejects(enterFocusedPin(input,unique,title),/不为空/);
  assert.equal(count,6);
  count=0;
  await assert.rejects(enterFocusedPin(input,unique,title,()=>count===0),/首位未确认/);
  assert.equal(count,1,'首位后验密对象变化，不输入余下数字');
  assert.deepEqual(writes,[1,1,5,1]);
}
const tail=unique.fields.phone.slice(-2);
const prefix=unique.fields.phone.slice(0,3);
{
  const {reachLoginAfterReset}=await import('../src/loginReset.ts');
  const {masked}=await import('../src/sitDevice.ts');
  const phone=unique.fields.phone,activity='app/H5Activity';
  let loggedOut=0,proof=0,match=false;
  const ui={
    focus:activity,has:()=>true,wait:async()=>{},until:async fn=>assert.ok(fn()),
    one:key=>({label:key==='#common_view_decp_account_et'?phone:match?masked(phone):'无关号码'}),
    tap:async()=>{},back:async()=>{},
    logoutFromMy:async a=>{assert.equal(a,unique);loggedOut++;ui.focus='app/PreLoginActivity';}
  };
  const ctx={id:'CASE-002',changed:true,ui,target:unique,captureCheckpoint(){proof++;}};
  await assert.rejects(reachLoginAfterReset(ctx),/登录对象不符/);
  assert.equal(loggedOut,0);
  match=true;
  await reachLoginAfterReset(ctx);
  assert.match(ctx.evidence,/未自动跳转/);
  assert.equal(proof,1);
  await reachLoginAfterReset(ctx);
  assert.equal(loggedOut,1);
}
testFreshUI.nodes=['浙商银行数字人民币钱包用户服务协议','浙商银行数字人民币钱包个人信息保护政策',
  '使用 '+prefix+',6个星号,'+tail+' 开通钱包','同意并开通','取消'].map(uiLabel);
assert.throws(()=>agreementReady(testFreshUI,unique));
updateFresh(unique,'run-fixture-first','无钱包');
agreementReady(testFreshUI,unique);
testFreshUI.nodes[1].label='其他银行';
assert.throws(()=>agreementReady(testFreshUI,unique));
assert.throws(()=>updateFresh(unique,'run-fixture-first','正常',target.fields.walletId));
updateFresh(unique,'run-fixture-first','正常','3000000000000003');
assert.throws(()=>checkFresh(testFreshUI,unique,'run-other'));
assert.throws(()=>checkFresh(testFreshUI,target,'run-fixture-first'));
const {checkCountdown}=await import('../src/walletLifecycle.ts');
testFreshUI.nodes=['注销钱包','您正在申请注销浙商银行的钱包','消费红包','取消已经开通的钱包快付','返回','仍要注销 (2s)'].map(uiLabel);
assert.throws(()=>checkCountdown(testFreshUI));
testFreshUI.nodes.at(-1).attrs.enabled='false';
checkCountdown(testFreshUI);
testFreshUI.nodes.at(-1).label='仍要注销';
assert.throws(()=>checkCountdown(testFreshUI));
testFreshUI.nodes=['注销钱包','您正在申请注销浙商银行的钱包','消费红包','取消已经开通的钱包快付','返回',
  '浙商银行服务提示','取消','注销后24小时内无法用同一个手机号开立本机构钱包','仍要注销','仍要注销'].map(uiLabel);
for(const n of testFreshUI.nodes.slice(-2))n.attrs.class='android.widget.Button';
assert.throws(()=>confirmation(testFreshUI));
testFreshUI.nodes.at(-2).attrs.enabled='false';
assert.equal(confirmation(testFreshUI),testFreshUI.nodes.at(-1));
testFreshUI.nodes[5].label='其他银行服务提示';
assert.throws(()=>confirmation(testFreshUI));
const {lowerOnly,quotas,checkScale}=await import('../src/walletQuota.ts');
const max=[20000,20000,500000];
assert.ok(lowerOnly(max,[5000,7000,90000]));
for(const wrong of [[5000,4000,90000],[20000,20000,500000],[5000,7000,510000],[0,7000,90000]]){
  assert.equal(lowerOnly(max,wrong),false);
}
const quotaUI=new SitDevice(serial);
quotaUI.focus=sitApp+'/.H5Activity';
const line=(label,y,cls='android.widget.TextView')=>({...uiLabel(label),bounds:[69,y,540,y+60],attrs:{class:cls}});
const rows=['消费单笔限额','消费日累计限额','消费年累计限额'];
quotaUI.nodes=[uiLabel('调整消费限额'),...rows.flatMap((word,i)=>[
  line(word,420+200*i),line('¥'+max[i],417+200*i,'android.widget.EditText'),line('剩余可用 100元',500+200*i)
])];
assert.deepEqual(quotas(quotaUI,'消费','info'),max);
assert.throws(()=>quotas(quotaUI,'转钱包','info'));
quotaUI.nodes.push(line('¥6000',420,'android.widget.EditText'));
assert.throws(()=>quotas(quotaUI,'消费','info'));
quotaUI.nodes=[uiLabel('调整消费限额'),...rows.map((word,i)=>
  line(word+' '+max[i]+'元,'+(i?' 剩余可用 100元':''),417+200*i)
),line('¥20,000',617,'android.widget.EditText')];
assert.deepEqual(quotas(quotaUI,'消费','info'),max);
quotaUI.nodes[2].label=rows[1]+' 20,000元, 剩余可用 19,996点9 8 元';
assert.deepEqual(quotas(quotaUI,'消费','info'),max);
quotaUI.nodes.at(-1).label='¥100';
assert.throws(()=>quotas(quotaUI,'消费','info'));
quotaUI.nodes.pop();
quotaUI.nodes.push(quotaUI.nodes[1]);
assert.throws(()=>quotas(quotaUI,'消费','info'));
quotaUI.nodes.pop();
quotaUI.nodes.pop();
assert.throws(()=>quotas(quotaUI,'消费','info'));
quotaUI.nodes=[uiLabel('调整限额'),uiLabel('关闭'),uiLabel('确定'),...rows.flatMap((word,i)=>[
  line(word,312+459*i),line(max[i]+'元',417+459*i),line('编辑金额',441+459*i),
  line('可调下限 0元',705+459*i),{...line('可调上限 '+max[i]+'元',705+459*i),bounds:[800,705+459*i,1011,774+459*i]}
])];
assert.deepEqual(quotas(quotaUI,'消费','edit'),max);
checkScale(quotaUI,max);
{
  const {validateUpgrade,checkQuotaPreview,singleField}=await import('../src/scenarioLimits.ts');
  const enabled=quotaUI.one('确定').attrs;
  enabled.enabled='false';
  checkQuotaPreview(quotaUI,20000);
  assert.throws(()=>checkQuotaPreview(quotaUI,19999));
  const amountRow=quotaUI.nodes.find(n=>n.bounds[1]===417&&n.label==='20000元');
  amountRow.label='19999元';
  assert.throws(()=>checkQuotaPreview(quotaUI,19999));
  enabled.enabled='true';
  checkQuotaPreview(quotaUI,19999);
  amountRow.label='20000元';
  const u=new SitDevice(serial);
  u.focus=sitApp+'/.H5Activity';
  u.nodes=['钱包升级','返回','服务提示','当前等级：二类钱包','升级为一类钱包需前往浙商银行的营业网点办理'].map(uiLabel);
  validateUpgrade(u);
  u.nodes.at(-1).label='升级为一类钱包需前往其他银行的营业网点办理';
  assert.throws(()=>validateUpgrade(u));
  u.nodes=['调整限额','关闭','消费单笔限额'].map(uiLabel).concat(line('2000',417,'android.widget.EditText'));
  singleField(u,'2000');assert.throws(()=>singleField(u,'20000'));
  u.nodes.at(-1).bounds[1]=876;assert.throws(()=>singleField(u,'2000'));
  u.nodes.at(-1).bounds[1]=417;u.nodes.push(uiLabel('确定'));assert.throws(()=>singleField(u,'2000'));
}
quotaUI.nodes.at(-1).bounds[1]++;
assert.throws(()=>checkScale(quotaUI,max));
const {payRow,toggleState,enablePrompt}=await import('../src/paySettings.ts');
const payUI=new SitDevice(serial);
payUI.focus=sitApp+'/.H5Activity';
const phone='10000001112';
const pick={...uiLabel('浙商银行,浙商银行钱包,尾号1112'),attrs:{class:'android.view.View'}};
payUI.nodes=[uiLabel('选择钱包进行设置'),uiLabel('返回'),pick];
assert.equal(payRow(payUI,phone),pick);
assert.throws(()=>payRow(payUI,'10000000000'));
payUI.nodes.push(pick);
assert.throws(()=>payRow(payUI,phone));
payUI.nodes=[...['小额免密','付钱码、碰一碰小额免密 已打开','小额免密服务协议','返回','免密限额 500元'].map(uiLabel)];
assert.equal(toggleState(payUI),true);
payUI.nodes.at(-1).label='免密限额 100元';
assert.throws(()=>toggleState(payUI));
payUI.nodes=['小额免密','返回','付钱码、碰一碰小额免密 已关闭'].map(uiLabel);
assert.equal(toggleState(payUI),false);
payUI.nodes=['输入钱包支付密码','输入支付密码即同意','小额免密支付服务协议及风险提示','当前输入0位','输入浙商银行钱包( 1 1 1 2 )的支付密码'].map(uiLabel);
enablePrompt(payUI,phone);
assert.throws(()=>enablePrompt(payUI,'10000000000'));
payUI.nodes[2].label='其他协议';
assert.throws(()=>enablePrompt(payUI,phone));
const {orderState,orderOwner,cardListPage,emptyCardPage,unboundCardPage}=await import('../src/cardOrder.ts');
assert.equal(orderOwner(payUI).id,'double');
payUI.nodes=['银行卡管理','返回'].map(uiLabel);
assert.equal(emptyCardPage(payUI),true);
payUI.nodes.push(uiLabel('服务繁忙'));
assert.equal(emptyCardPage(payUI),false);
payUI.nodes=['银行卡管理','返回','支持多家常用银行，随用随充更方便','绑定银行卡','绑定银行卡'].map(uiLabel);
payUI.nodes[3].attrs={class:'android.widget.TextView',clickable:'false'};
payUI.nodes[4].attrs={class:'android.widget.Button',clickable:'true'};
assert.ok(unboundCardPage(payUI));
assert.equal(cardListPage(payUI),false);
payUI.nodes.push(payUI.nodes[4]);assert.equal(unboundCardPage(payUI),false);
payUI.nodes.pop();payUI.nodes.push(uiLabel('浙商银行,储蓄卡,尾号3456'));assert.equal(unboundCardPage(payUI),false);
payUI.nodes=['银行卡管理','银行卡扣款管理','+ 绑定银行卡'].map(uiLabel);
assert.equal(emptyCardPage(payUI),false);
assert.equal(cardListPage(payUI),true);
payUI.nodes.push(uiLabel('绑定银行卡'));
assert.equal(cardListPage(payUI),false);
payUI.nodes.pop();
payUI.nodes[2].label='解除绑定银行卡';
assert.equal(cardListPage(payUI),false);
payUI.focus=sitApp+'/.BankCardChargebackActivity';
payUI.nodes=['随用随充设置','已开启随用随充','拖动银行卡可调整银行卡扣款顺序'].map(uiLabel);
for(const [i,tail] of ['3456','8123'].entries()){
  const y=500+i*300;
  payUI.nodes.push(idLabel('tv_card_name','浙商银行储蓄卡'),{...idLabel('tv_card_tail',tail),bounds:[30,y,140,y+50]},
    {...idLabel('bankcard_iv_drag',''),bounds:[905,y,1035,y+54]},
    {...idLabel('bankcard_sw_open',''),attrs:{checked:'true'},bounds:[730,y,800,y+50]});
}
assert.equal(orderState(payUI,'3456,8123').order,'3456,8123');
assert.throws(()=>orderState(payUI,'3456,9999'));
payUI.nodes.at(-1).attrs.checked='false';
assert.throws(()=>orderState(payUI,'3456,8123'));
payUI.nodes.at(-1).attrs.checked='true';
payUI.nodes.at(-1).bounds[2]=1000;
assert.throws(()=>orderState(payUI,'3456,8123'));
const {draftCheck,matchesHistoryWallet}=await import('../src/transferDraft.ts');
const bill=new SitDevice(serial);
const billLabel={...uiLabel('付款钱包编号'),bounds:[69,1281,324,1362]};
const billValue={...uiLabel('1000********0001'),bounds:[633,1287,1011,1359]};
bill.nodes=[uiLabel('付款钱包'),uiLabel('浙商银行匿名钱包'),uiLabel(''),billLabel,billValue];
assert.ok(matchesHistoryWallet(bill,target.fields.walletId));
bill.nodes.push(billValue);
assert.equal(matchesHistoryWallet(bill,target.fields.walletId),false);
bill.nodes.pop();
billValue.bounds=[633,1387,1011,1459];
assert.equal(matchesHistoryWallet(bill,target.fields.walletId),false);
bill.nodes=[uiLabel('付款钱包编号 1000********0002'),billLabel,{...billValue,bounds:[633,1287,1011,1359]}];
assert.equal(matchesHistoryWallet(bill,target.fields.walletId),false);
const draftUI=new SitDevice(serial);
const from=draftUI.accounts.find(a=>a.id==='payer');
draftUI.focus=sitApp+'/.TransferEnterAmountActivity';
draftUI.nodes=['收款钱包','未实名'].map(uiLabel).concat(Object.entries({
  transfer_item_payee_wallet_id_tv:masked(target.fields.phone),transfer_item_payee_wallet_name_tv:'SITTEST',
  transfer_item_phone_recommend_tv:target.fields.phone,transfer_item_payer_wallet_name_tv:'浙商银行(0001)',
  transfer_item_payer_wallet_extra_info_tv:'余额 0.10元',transfer_next_bt:'立即转钱',
  transfer_item_payer_wallet_cl:'浙商银行',transfer_item_payee_wallet_cl:'浙商银行',transfer_item_money_editable_amount_et:''
}).map(([k,v])=>idLabel(k,v)));
draftCheck(draftUI,from,target,false,10,'');
assert.throws(()=>draftCheck(draftUI,from,target,false,11,''));
assert.throws(()=>draftCheck(draftUI,from,target,true,10,''));
draftUI.one('#transfer_item_phone_recommend_tv').label='10000000100';
assert.throws(()=>draftCheck(draftUI,from,target,false,10,''));
draftUI.one('#transfer_item_payee_wallet_id_tv').label='1000********0001';
draftCheck(draftUI,from,target,true,10,'');
draftUI.nodes.push(uiLabel('银行卡扣款'));
assert.throws(()=>draftCheck(draftUI,from,target,true,10,''));
const journal=new RestoreJournal(pendingRestore());
journal.accountRef='origin';
journal.begin('run-mobile','CASE-123','SWITCH');
assert.throws(()=>journal.phone('run-wrong','payer'));
journal.phone('run-mobile','payer');
const mobileRecord=JSON.parse(readFileSync(journal.path,'utf8'));
assert.equal(mobileRecord.baseline,'PHONE0');
assert.equal(mobileRecord.receiverRef,'payer');
assert.throws(()=>journal.phone('run-mobile','payer'));
journal.clear();
journal.begin('run-reorder','CASE-031','SWITCH');
assert.throws(()=>journal.order('run-other',1));
journal.order('run-reorder',2);
assert.equal(JSON.parse(readFileSync(journal.path)).baseline,'ORDER2');
assert.throws(()=>journal.order('run-reorder',1));
journal.clear();
assert.throws(()=>journal.begin('run-test',ids[0],'中文名'));
journal.begin('run-test',ids[0],'SITTEST');
assert.equal(plan([ids[2]])[0].status,'blocked');
for(const id of ids.slice(-3))assert.equal(plan([id])[0].status,'blocked');
assert.throws(()=>new RestoreJournal(pendingRestore()).begin('run-test',ids[2],'500'));
assert.equal(JSON.parse(readFileSync(journal.path)).baseline,'SITTEST');
journal.clear();
assert.ok(!existsSync(journal.path));
assert.equal(plan([ids[1]])[0].status,'queued');
assert.ok(walletMatches('1000000000000001','钱包编号1000****0001点击复制'));
assert.ok(!walletMatches('1000000000000001','钱包编号1000****0002'));
assert.ok(!walletMatches('1000000000000001','1000****0001'));
assert.equal(cents('¥1,000.05'),100005);
assert.throws(()=>cents('****'));
const screen=new SitDevice(serial);
const node=(id,label)=>({id,label,attrs:{},bounds:[0,1,100,30]});
screen.nodes=[node('ll_pay_and_collect',''),node('nav_my_item',''),node('main_front_ll_org_info','浙商银行'),
  node('','钱包编号1000****0001点击复制'),node('','匿名钱包')];
const lostHome=new SitDevice(serial);
lostHome.focus=sitApp+'/.MainActivity';
lostHome.nodes=[node('nav_my_item',''),node('cl_main_no_wallet','')];
assert.equal(lostHome.lostHome(target),'empty');
lostHome.nodes=[node('nav_my_item',''),node('ll_pay_and_collect',''),node('main_front_ll_org_info','浙商银行'),
  node('','钱包编号1000****0001点击复制'),node('main_tv_front_wallet_balance_amount','¥--.--')];
assert.equal(lostHome.lostHome(target),'placeholder');
lostHome.nodes[3].label='钱包编号1000****0002点击复制';
assert.equal(lostHome.lostHome(target),undefined);
lostHome.nodes[3].label='钱包编号1000****0001点击复制';
lostHome.nodes[4].label='¥0.00';
assert.equal(lostHome.lostHome(target),undefined);
const group=new SitDevice(serial);
group.focus=sitApp+'/.WalletOverallActivity';
group.nodes=[node('','软钱包'),node('','已在首页展示'),node('iv_overall_back',''),
  node('tv_overall_content','浙商银行 1000****0001'),node('tv_overall_money','--.--')];
assert.ok(placeholderRow(group,target.fields.walletId));
assert.ok(!placeholderRow(group,'1000000000000002'));
group.nodes[4].label='0.00';
assert.ok(!placeholderRow(group,target.fields.walletId));
group.nodes[4].label='--.--';
group.nodes[3].label='其他银行 1000****0001';
assert.ok(!placeholderRow(group,target.fields.walletId));
// 008 的前三次列表读取可能都只显示同一张占位卡。只能退回并核实同一登录，不能点击占位卡。
{
  const fixture=()=>{
    const u=new SitDevice(serial),waits=[];
    const my=[node('','软钱包'),node('tv_me_phone',masked(target.fields.phone))];
    const card=node('tv_overall_content','浙商银行 1000****0001');
    u.nodes=my;
    u.refresh=async ms=>{waits.push(ms)};
    u.tap=async key=>{
      if(key==='#iv_overall_back'){u.nodes=my;return;}
      assert.equal(key,'#cl_me_wallet_manager');
      u.focus=sitApp+'/.WalletOverallActivity';
      u.nodes=waits.length<3?[node('','软钱包'),node('','已在首页展示'),node('iv_overall_back',''),card,node('tv_overall_money','--.--')]:
        [node('','未在首页展示'),node('','已挂失'),card,node('tv_overall_nick','SITTEST')];
    };
    return {ui:u,target,originalName:'SITTEST',waits};
  };
  const delayed=fixture();
  assert.equal(await lostGroup(delayed),3);
  assert.deepEqual(delayed.waits,[1300,4000,9000]);
  const switched=fixture();
  switched.ui.refresh=async()=>{switched.ui.nodes=[node('tv_me_phone','其他账号')]};
  await assert.rejects(()=>lostGroup(switched),/登录号码不符/);
}
// 031 的拖动、重入和失败恢复都在隔离的模拟界面演练。
const {cardOrder}=await import('../src/cardOrder.ts');
payUI.nodes.at(-1).bounds[2]=800;
for(const interrupt of [false,true]){
  const sample=structuredClone(payUI.nodes);
  const ui=new SitDevice(serial);
  const owner=orderOwner(ui);
  let drags=0,screen='首页',attempt=0;
  const enter=p=>{
    screen=p;
    ui.focus=sitApp+(p==='排序'?'/BankCardChargebackActivity':'/H5Activity');
    ui.nodes=p==='排序'?sample:
      p==='卡片'?['银行卡管理','银行卡扣款管理',interrupt?'绑定银行卡':'+ 绑定银行卡','浙商银行,储蓄卡,尾号3456','浙商银行,储蓄卡,尾号8123'].map(uiLabel):
      p==='管理'?['银行卡管理','银行卡扣款管理','随用随充设置'].map(uiLabel):[];
  };
  ui.read=()=>{};
  ui.refresh=async()=>{};
  ui.expectHome=(w,v)=>{assert.equal(screen,'首页');assert.equal(w,owner);assert.equal(v,5);};
  ui.openBack=async()=>enter('卡背');
  ui.front=async()=>enter('首页');
  ui.tap=async key=>{
    const pages={'银行卡管理':'卡片','银行卡扣款管理':'管理','随用随充设置':'排序','返回':'卡背'};
    assert.ok(pages[key]);
    enter(pages[key]);
    if(key==='随用随充设置'&&++attempt===2&&interrupt)throw new Error('模拟重进中断');
    if(key==='随用随充设置'&&attempt===3){
      // 还原后第一次重开仍看到调整后的顺序，禁止再次写入。
      ui.nodes=structuredClone(sample);
      const [a,b]=ui.all('#tv_card_tail');
      [a.label,b.label]=[b.label,a.label];
    }
  };
  ui.back=async key=>{assert.ok(['随用随充设置','银行卡扣款管理'].includes(key));enter(screen==='管理'?'卡片':'管理');};
  ui.input=(op,x,y,x2,y2)=>{
    assert.equal(op,'draganddrop');
    assert.ok(+x>800&&x===x2&&+y>+y2);
    drags++;
    const [a,b]=ui.all('#tv_card_tail');
    [a.label,b.label]=[b.label,a.label];
  };
  const s={id:'CASE-031',origin:owner,target:owner,targetBalance:5,runId:'run-order',
    journal:new RestoreJournal(pendingRestore()),ui,stage:async(key,task)=>task()};
  if(interrupt)await assert.rejects(cardOrder(s),/模拟重进中断/);
  else await cardOrder(s);
  assert.equal(attempt,4);
  assert.equal(drags,2);
  assert.equal(screen,'首页');
  assert.equal(s.changed,false);
  assert.deepEqual(sample.filter(n=>n.id==='tv_card_tail').map(n=>n.label),['3456','8123']);
  s.journal.clear();
}
// 132 的草稿只允许回读数字和返回，任何付款动作都会使模拟测试失败。
const {draftRun}=await import('../src/transferDraft.ts');
saveKb({app:sitApp,name:'amount',screen:sitScreen,keys:{'0':[330,2100],'.':[120,2100],'1':[120,1700]}});
draftUI.nodes.pop();
draftUI.one('#transfer_item_payee_wallet_id_tv').label=masked(target.fields.phone);
draftUI.one('#transfer_item_phone_recommend_tv').label=target.fields.phone;
draftUI.one('#transfer_next_bt').attrs.enabled='true';
const form=structuredClone(draftUI.nodes);
// 121 的钱包补足提示和通用银行卡文案都不能证明已换卡。只允许点查找收款人。
{
  const {fundScenarios}=await import('../src/scenarioDraft.ts');
  for(const hint of ['余额 0.10 元，可从银行卡补足','银行卡']){
    const u=new SitDevice(serial);
    u.focus=sitApp+'/TransferMoneyActivity';
    u.nodes=[idLabel('transfer_phone_next_btn','确定'),idLabel('common_view_decp_account_et',target.fields.phone),
      uiLabel('浙商银行,浙商银行已选中')];
    u.tap=async key=>{
      assert.equal(key,'#transfer_phone_next_btn');
      u.focus=sitApp+'/TransferEnterAmountActivity';
      u.nodes=structuredClone(form);
      u.one('#transfer_item_money_editable_amount_et').attrs.focused='true';
    };
    u.touch=()=>assert.fail('禁止提交付款');
    u.refresh=async()=>{};
    u.keys=async(k,v)=>{
      assert.equal(k,'amount');assert.equal(v,'0.11');
      u.one('#transfer_item_money_editable_amount_et').label=v;
      u.one('#transfer_item_payer_wallet_extra_info_tv').label=hint;
    };
    const id='CASE-121-C2C';
    await assert.rejects(fundScenarios[id].exercise({id,ui:u,target:from,targetBalance:10}),
      e=>e instanceof SitStop&&e.blocked&&e.message.includes('尚未验证首卡余额不足')&&
        e.message.includes(hint==='银行卡'?'未确认银行卡补足提示':'页面提示可从银行卡补足'));
  }
}
let drafts=0,amountTyped=0;
const draftPage=page=>{
  draftUI.focus=sitApp+'/'+page;
  draftUI.nodes=page==='TransferMoneyActivity'?
    [uiLabel('最近转钱'),uiLabel('手机号转钱'),uiLabel('钱包编号转钱'),idLabel('record_account',masked(target.fields.phone)),idLabel('record_title','SITTEST')]:
    page==='TransferEnterAmountActivity'?structuredClone(form):[idLabel('ll_pay_and_collect','')];
  if(page==='TransferEnterAmountActivity')draftUI.one('#transfer_item_money_editable_amount_et').attrs.focused='true';
};
draftPage('MainActivity');
draftUI.expectHome=(a,b)=>{assert.equal(a.id,from.id);assert.equal(b,10);assert.ok(draftUI.has('#ll_pay_and_collect'));};
draftUI.tap=async k=>{assert.equal(k,'#ll_transfer');draftPage('TransferMoneyActivity');};
draftUI.touch=n=>{assert.equal(n.id,'record_account');drafts++;draftPage('TransferEnterAmountActivity');};
draftUI.refresh=async()=>{};
draftUI.keys=async(k,v)=>{
  assert.equal(k,'amount');assert.equal(v,'0.01');amountTyped++;
  draftUI.one('#transfer_item_money_editable_amount_et').label=v;
};
draftUI.back=async marker=>{
  assert.ok(draftUI.has(marker));
  draftPage(marker==='收款钱包'?'TransferMoneyActivity':'MainActivity');
};
draftUI.balance=()=>10;
draftUI.waitFront=async()=>assert.ok(draftUI.has('#ll_pay_and_collect'));
await draftRun({id:'CASE-132',target:from,origin:from,targetBalance:10,ui:draftUI,stage:async (key,fn)=>fn()});
assert.equal(drafts,2);
assert.equal(amountTyped,1);
const level=screen.nodes.pop();
screen.nodes.push(node('main_tv_front_wallet_balance_amount','0.00'));
let loaded=0;
screen.refresh=async()=>{loaded++;screen.nodes.push(level);};
await screen.waitFront();
assert.equal(loaded,1);
assert.equal(screen.uniqueWallet().id,'sit-round6-01');
// 登录后仅在明确的钱包首页加载错误时允许一次只读刷新。
{
  const actor=screen.uniqueWallet(),initial=[node('','首页'),node('','数据加载失败'),node('','刷新重试')];
  const ui=new SitDevice(serial);
  ui.focus=sitApp+'/.MainActivity';
  ui.nodes=initial;
  ui.accounts=screen.accounts;
  let attempts=0;
  ui.tap=async(key,marker)=>{assert.equal(key,'刷新重试');assert.equal(marker,'数据加载失败');attempts++;ui.nodes=screen.nodes;};
  ui.refresh=async()=>{};
  await ui.finishLogin(actor);
  assert.equal(attempts,1);
  await assert.rejects(ui.finishLogin({...actor,id:'wrong'}),/身份不匹配/);
  ui.nodes=[...initial,node('','打开红包'),node('iv_c2c_redpacket_cancel','关闭红包'),node('','领取说明')];
  const order=[];
  ui.tap=async key=>{
    order.push(key);
    if(key==='#iv_c2c_redpacket_cancel')ui.nodes=initial;
    else if(key==='刷新重试')ui.nodes=screen.nodes;
    else assert.fail('只能关闭红包和刷新首页');
  };
  await ui.finishLogin(actor);
  assert.deepEqual(order,['#iv_c2c_redpacket_cancel','刷新重试']);
  ui.tap=async()=>{attempts++;};
  ui.nodes=initial;
  await assert.rejects(ui.finishLogin(actor),/未加载完整/);
  assert.equal(attempts,2);
  ui.focus=sitApp+'/.PreLoginActivity';
  await assert.rejects(ui.finishLogin(actor),/未加载完整/);
  assert.equal(attempts,2);
}
screen.accounts.push({...screen.uniqueWallet(),id:'repeat'});
assert.throws(()=>screen.uniqueWallet(),/唯一/);
screen.accounts.pop();
screen.nodes[2].label='其他银行';
assert.throws(()=>screen.uniqueWallet(),/浙商银行/);
data.items[0].env='stable';
writeFileSync(file,stringify(data));
assert.equal(plan([ids[0]])[0].status,'blocked');
const {reconcileFunds}=await import('../src/sitLedger.ts');
const events=(key,phases)=>phases.map((phase,i)=>({key,phase,cents:1,at:new Date(i*1000).toISOString()}));
const settled=key=>{ const g=events(key,['reserve','confirmed','settled']);
  g[2].balanceDeltaCents=key==='CASE-100'?1:-1;
  g[2].originalBalance=true;
  return g;
};
const pair=key=>[...settled(key),{...events(key,['reconciled'])[0],at:new Date(3000).toISOString(),
  receiverDeltaCents:1,bothSerialsMatch:true,bothMemosMatch:true,receiptMatched:true,originalBalance:true}];
const zero=events('CASE-133',['reserve','noDebit','blocked']);
Object.assign(zero[1],{originalBalance:true,noNewRecord:true});zero[2].actualCents=0;
const ledger=new Map([
  ['day/round7-funds.jsonl',[...settled('CASE-100'),...settled('CASE-109'),...pair('CASE-122'),...pair('RETURN-122')]],
  ['day/round8-funds.jsonl',[...pair('CASE-132'),...pair('RETURN-132')]],
  ['day/round9-funds.jsonl',zero],
]);
assert.equal(reconcileFunds(ledger).remaining,4);
const original=ledger.get('day/round7-funds.jsonl')[2];
original.balanceDeltaCents=-1;
assert.equal(reconcileFunds(ledger).remaining,null);
original.balanceDeltaCents=1;
const extra='day/round12-funds.jsonl';
ledger.set(extra,events('CASE-100',['reserve']));
assert.equal(reconcileFunds(ledger).remaining,null);
ledger.set(extra,[...settled('CASE-100'),...settled('CASE-100')]);
assert.equal(reconcileFunds(ledger).remaining,null);
ledger.delete(extra);
const {PairBook,pairBlock}=await import('../src/pairBook.ts');
const {receiptRow,verifiedCard,oneCent,transferProof,accountKey}=await import('../src/fundsRun.ts');
const {groups,fundsSource,validFunds}=await import('../src/fundsPlan.ts');
const {localFunds}=await import('../src/sitLedger.ts');
const day=join(process.env.MTEST_REPORTS_DIR,'coverage','2026-12-16');
mkdirSync(day,{recursive:true});
for(const [f,g] of ledger)writeFileSync(join(day,f.split('/')[1]),g.map(e=>JSON.stringify(e)).join('\n')+'\n');
for(const [group,cases] of Object.entries(groups)){
  for(const id of cases){
    const c=fundsSource(id);
    writeFileSync(join('cases',id.toLowerCase()+'.case.yaml'),stringify(c));
    saveFlow(toFlowAsset(c));
    assert.ok(validFunds(c,loadFlow(sitApp,id),group));
    c.steps.pop();
    assert.ok(!validFunds(c,loadFlow(sitApp,id),group));
    assert.equal(plan([id])[0].status,'blocked');
  }
}
assert.throws(()=>planBatch({app:sitApp,funds:'card',ids:['CASE-109'],retries:0}));
assert.throws(()=>planBatch({app:sitApp,funds:'card',ids:groups.card,retries:1}));
assert.ok(oneCent('¥ 0.01'));
assert.throws(()=>accountKey('x'));
assert.deepEqual(accountKey('0'),[260,2168]);
const memo=['转钱包附言','测试808080808080808SIT'];
const lines=['流水号 U 1234567890 123456789',...memo];
assert.throws(()=>transferProof(['流水号 X 1234567890 123456789',...memo],true));
assert.equal(transferProof(lines,true),transferProof(lines.slice(0,1),false));
assert.throws(()=>transferProof(['凭证号 1234567890123456789',...memo],true));
assert.throws(()=>transferProof([...lines,lines[0]],true));
assert.throws(()=>transferProof(lines.slice(0,2),true));
const {mediaRows,noticeRow}=await import('../src/notifications.ts');
const noticeAt=Date.parse('2026-12-16T10:15:12+08:00');
const noticePeriod={start:noticeAt,end:noticeAt+9000};
const noticeLine='转钱包-转给测试 支出0点01元 2026年12月16日10:15 余额2点34元';
assert.ok(noticeRow(noticeLine,noticePeriod));
for(const [old,value] of [['10:15','10:16'],['支出','收入'],['0点01','1点01'],['转钱包-转给','转银行卡-']]){
  assert.equal(noticeRow(noticeLine.replace(old,value),noticePeriod),false);
}
const templateSpec=sitSpec(sitApp,'CASE-138').steps;
assert.deepEqual(templateSpec.filter(([key])=>key.startsWith('template')).map(([,label])=>label),
  ['生日快乐','平安喜乐','步步高升','幸福美满'].map(label=>'切换至'+label+'模板'));
assert.deepEqual(templateSpec.map(([key])=>key),['home','history','open','save-main','template0','save0','template1','save1','template2','save2','template3','save3','close','return']);
assert.equal(sitSpec(sitApp,'CASE-137').steps.filter(([k])=>k.startsWith('save')).length,1);
assert.match(sitSpec(sitApp,'CASE-138').effect,/五张/);
assert.deepEqual(mediaRows('No result found.'),[]);
assert.throws(()=>mediaRows('Permission denied'));
assert.equal(mediaRows('Row: 0 _id=11, date_added=12345, width=1000, height=2000, _size=100')[0].bytes,100);
assert.ok(!oneCent('¥ 10.01'));
assert.ok(!oneCent('0.010'));
assert.ok(verifiedCard('浙商银行储蓄卡尾号(9876)','1234567890129876'));
assert.ok(!verifiedCard('浙商银行储蓄卡尾号(9875)','1234567890129876'));
assert.ok(!verifiedCard('他行储蓄卡尾号(9876)','1234567890129876'));
const tx='充钱包-浙商银行 ( 9 8 7 6 ) 收入 0点0 1 元 2025年11月15日10:00 余额 0点0 1 元';
const at=Date.parse('2025-11-15T02:00:32Z');
assert.ok(receiptRow(tx,'充钱包-浙商银行(9876)',true,1,at));
assert.ok(!receiptRow(tx,'充钱包-浙商银行(9876)',true,1,at+3600000));
assert.ok(!receiptRow(tx,'充钱包-浙商银行(9876)',true,2,at));
const job='batch-1700000000000-12345678';
const book=new PairBook('card',job);
assert.equal(pairBlock('card'),undefined);
assert.throws(()=>book.record('CASE-109','reserve'));
book.record('CASE-100','reserve');
assert.throws(()=>new PairBook('card',job).record('CASE-100','reserve'));
assert.throws(()=>book.record('CASE-100','reserve'));
assert.ok(pairBlock('phone'));
book.record('CASE-100','confirmed');
assert.throws(()=>book.record('CASE-100','settled',{balanceDeltaCents:-1}));
book.record('CASE-100','settled',{balanceDeltaCents:1});
book.record('CASE-109','reserve');book.record('CASE-109','confirmed');
book.record('CASE-109','settled',{balanceDeltaCents:-1,originalBalance:true});
assert.equal(localFunds().remaining,2);
assert.ok(pairBlock('card'));
assert.equal(pairBlock('phone'),undefined);
const payment=new PairBook('phone',job);
for(const key of ['CASE-122','RETURN-122']){
  payment.record(key,'reserve');payment.record(key,'confirmed');
  payment.record(key,'settled',{balanceDeltaCents:-1,originalBalance:true});
  payment.record(key,'reconciled',{receiverDeltaCents:1,bothSerialsMatch:true,bothMemosMatch:true,receiptMatched:true,originalBalance:true});
}
assert.equal(localFunds().remaining,0);
// 草稿测试必须在本地往返账本已核实、可用额度为零时完成。任何提交动作均报错。
const {historyWindow}=await import('../src/transferDraft.ts');
for(const reverse of [false,true]){
  const ui=draftUI;
  const {start,end}=historyWindow(reverse);
  assert.ok(end>=start);
  const when=new Date(start+8*3600000).toISOString().slice(0,19).replace('T',' ');
  const stamp=when.slice(0,16).replace(/^(\d+)-(\d+)-(\d+) /,'$1年$2月$3日');
  const direction=reverse?'收入':'支出';
  const historyLine=(reverse?'转钱包-来自':'转钱包-转给')+' 测试 '+direction+'0点01元 '+stamp+' 余额 '+(reverse?'0点10':'0点09')+'元';
  const pages=page=>{
    ui.focus=sitApp+'/.H5Activity';
    if(page==='list')ui.nodes=[uiLabel('流水打印'),uiLabel('筛选'),{...uiLabel(historyLine),attrs:{class:'android.widget.Button'}}];
    else if(page==='detail')ui.nodes=['交易详情','转钱包成功','当前状态','凭证号','给TA转钱',direction+'0点01元',when,
      reverse?'付款钱包编号 1000********0001':'收款钱包手机号码 '+masked(target.fields.phone)].map(uiLabel);
    else if(page==='card')ui.nodes=[idLabel('main_back_bottom_tv_return_front',''),uiLabel('更多功能')];
    else draftPage('MainActivity');
  };
  let filled=0;
  pages('home');
  ui.openBack=async()=>pages('card');
  ui.front=async()=>pages('home');
  ui.tap=async key=>{
    if(key==='交易记录')return pages('list');
    assert.equal(key,'给TA转钱');
    assert.ok(ui.has('转钱包成功'));
    draftPage('TransferEnterAmountActivity');
    if(reverse)ui.one('#transfer_item_payee_wallet_id_tv').label='1000********0001';
    filled++;
  };
  ui.touch=n=>{
    if(n.label===historyLine)return pages('detail');
    assert.ok(!reverse&&n.label.startsWith('收款钱包手机号码'));
    n.label='收款钱包手机号码 '+target.fields.phone;
  };
  ui.back=async key=>{
    assert.ok(ui.has(key));
    const action={'收款钱包':'detail','当前状态':'list','流水打印':'card'}[key];
    assert.ok(action);pages(action);
  };
  await draftRun({id:reverse?'CASE-134':'CASE-133',target:from,origin:from,targetBalance:10,ui,stage:async(key,fn)=>fn()});
  assert.equal(filled,1);
  assert.equal(localFunds().remaining,0);
}
// 把真实点击、键盘和登录替换成封闭状态机，串联附言编辑与只读历史核验。
{
  const ui=draftUI;
  const peer=ui.accounts.find(a=>a.id===target.id);
  let current=from,buffer='',formBefore=[],memoResult='',receipts=0;
  const {start}=historyWindow(false);
  const when=new Date(start+8*3600000).toISOString().slice(0,19).replace('T',' ');
  const stamp=when.slice(0,16).replace(/^(\d+)-(\d+)-(\d+) /,'$1年$2月$3日');
  const showBill=page=>{
    const paid=current===from;
    const row=(paid?'转钱包-转给':'转钱包-来自')+' 测试 '+(paid?'支出':'收入')+'0点01元 '+stamp+' 余额 '+(paid?'0点09':'0点01')+'元';
    ui.focus=sitApp+'/.H5Activity';
    if(page==='list')ui.nodes=[uiLabel('流水打印'),uiLabel('筛选'),{...uiLabel(row),attrs:{class:'android.widget.Button'}}];
    else if(page==='detail')ui.nodes=['交易详情','当前状态','凭证号','转钱包成功',(paid?'支出':'收入')+'0点01元',when,...lines].map(uiLabel);
    else if(page==='card')ui.nodes=[idLabel('main_back_bottom_tv_return_front',''),uiLabel('更多功能')];
    else draftPage('MainActivity');
  };
  ui.expectHome=(a,v)=>{assert.equal(a,current);assert.equal(v,current===from?10:0);assert.ok(ui.has('#ll_pay_and_collect'));};
  ui.loginReady=a=>assert.ok(a===from||a===peer);
  ui.logout=async a=>assert.equal(current,a);
  ui.login=async a=>{assert.equal(a,peer);current=peer;showBill('home');};
  const update=t=>{
    buffer=t.slice(0,20);
    ui.one('#et_transfer_money_postscript').label=buffer;
    ui.one('#tv_transfer_money_postscript_count').label=buffer.length+'/20';
  };
  ui.shell=(...args)=>{assert.equal(args.join(' '),'settings get secure default_input_method');return 'com.baidu.input_vivo/.Mock';};
  ui.input=(op,v)=>{
    assert.ok(ui.has('#et_transfer_money_postscript'));
    if(op==='keyevent'&&v==='KEYCODE_MOVE_END')return update('');
    if(op==='keyevent'&&v==='KEYCODE_SHIFT_LEFT')return;
    if(op==='keyevent'&&v==='KEYCODE_SPACE')return update('测试');
    assert.equal(op,'text');update(buffer+v);
  };
  ui.openBack=async()=>showBill('card');
  ui.front=async()=>showBill('home');
  ui.touch=n=>{
    if(n.id==='record_account')return draftPage('TransferEnterAmountActivity');
    if(n.id==='tv_postscript_tag')return update(n.label);
    assert.ok(n.label.startsWith('转钱包-'));receipts++;showBill('detail');
  };
  ui.tap=async key=>{
    if(key==='#ll_transfer')return draftPage('TransferMoneyActivity');
    if(key==='交易记录')return showBill('list');
    if(key==='添加附言'){
      formBefore=ui.nodes;
      ui.nodes=[uiLabel('添加附言'),idLabel('tv_postscript_tag','70'.repeat(10)),idLabel('tv_transfer_money_postscript_count','0/20'),
        {...idLabel('et_transfer_money_postscript',''),attrs:{focused:'true'}}];
      return;
    }
    assert.equal(key,'#tv_transfer_money_add_postscript_confirm');
    memoResult=buffer;ui.nodes=[...formBefore,idLabel('transfer_item_enter_postscript_hint',buffer)];
  };
  ui.back=async key=>{
    assert.ok(ui.has(key));
    const action={'收款钱包':'home','当前状态':'list','流水打印':'card'}[key];
    assert.ok(action);showBill(action);
  };
  const j=new RestoreJournal(pendingRestore());
  const session={id:'CASE-136',runId:'run-postscript',target:from,origin:from,targetBalance:10,ui,journal:j,stage:async(key,fn)=>fn()};
  await draftRun(session);
  assert.equal(memoResult,memo[1]);
  assert.equal(receipts,2);
  assert.equal(session.target,peer);
  // 业务流程完成后，登录恢复步骤清理标记前不得视为解锁。
  assert.equal(j.started,true);
  j.clear();
  assert.equal(localFunds().remaining,0);
}
const altered=[...payment.history];
[altered[3],altered[4]]=[altered[4],altered[3]];
const alteredFiles=new Map(ledger);
alteredFiles.set('day/round13-phone-funds.jsonl',altered);
assert.equal(reconcileFunds(alteredFiles).remaining,null);
assert.ok(pairBlock('phone'));
zero[1].originalBalance=false;
assert.equal(reconcileFunds(ledger).remaining,null);
assert.equal(reconcileFunds(new Map()).remaining,null);
console.log('selftest-sit OK：专用流程、设备环境、钱包身份、回滚标记、篡改拦截和面板确认');
