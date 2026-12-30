// 这些机型和键位只用于模拟，不写入项目的机型注册表和资产目录。
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=mkdtempSync(join(tmpdir(),'mtest-device-matrix-'));
process.on('exit',()=>rmSync(root,{recursive:true,force:true}));
const serial='fixture-matrix',state=join(root,'state.json');
Object.assign(process.env,{MTEST_MOCK_SERIAL:serial,MTEST_ADB:resolve('scripts/mock-adb.cmd'),
  MTEST_MOCK_STATE:state,MTEST_ASSETS_DIR:join(root,'assets'),MTEST_DATA_FILE:join(root,'db.yaml'),
  MTEST_REPORTS_DIR:join(root,'reports')});
const {primaryCalibration:base,calibrationIssues,calibrationFor,selectCalibration}=await import('../src/deviceProfile.ts');
const {displaySize}=await import('../src/deviceIdentity.ts');
const {calendarChoice,navigate}=await import('../src/navigation.ts');
const {saveKb,blindTap}=await import('../src/kb.ts');
const {amountKeysReady,sitKeyboard}=await import('../src/sitKeyboard.ts');
const {probeDevices}=await import('../src/deviceProbe.ts');
const {SitDevice}=await import('../src/sitDevice.ts');
const {viewport}=await import('../src/screenLayout.ts');
const {quotas}=await import('../src/walletQuota.ts');
const {orderState}=await import('../src/cardOrder.ts');
const reset=extra=>writeFileSync(state,JSON.stringify({studio:true,screen:'home',clicks:0,...extra}));
const read=()=>JSON.parse(readFileSync(state,'utf8'));
const register=(model,screen)=>writeFileSync(process.env.MTEST_DATA_FILE,JSON.stringify({items:[{
  id:'phone',kind:'device',app:'*',env:'sit',verified:true,fields:{serial,model,screen}
}]}));
const {app,version}=base;
const label=(text,x,y)=>({node:{attrs:{class:'android.widget.Button',text}},bounds:[x,y,x+60,y+40]});
const day='结束时间 2026年12月19日';
function picker(x,y,current=21){
  return [label('交易时间',10,80),label('选择年月',100,80),label('自定义',200,80),
    label('结束时间 2026年12月'+current+'日',20,200),label('19',x,y),label('21',x,y+120),
    label('19',x-340,y),label('21',x-340,y+120)];
}
// 使用正式业务解析逻辑读取合成控件树，读数阶段不允许输入。
function checkRows(p){
  class Sample extends SitDevice{
    get calibration(){return p;}
    get view(){return viewport(p.screen);}
    input(){assert.fail('读取布局时不应发送操作');}
  }
  const ui=new Sample(serial);
  const row=(label,y=60,id='',x=10,attrs={})=>({id,label,bounds:[x,y,x+24,y+24],attrs});
  const gap=p.quota.minGap+10;
  ui.focus=app+'/.H5Activity';
  ui.nodes=[row('调整消费限额'),...['单笔','日累计','年累计'].map((t,i)=>
    row('消费'+t+'限额 '+[500,2000,50000][i]+'元,',p.quota.fieldTop+i*gap))];
  assert.deepEqual(quotas(ui,'消费','info'),[500,2000,50000]);
  ui.nodes[2].bounds[1]-=10;
  assert.throws(()=>quotas(ui,'消费','info'),/位置/);
  const grip=ui.view.width-60,first=Math.floor(ui.view.height/3),second=first+p.cards.minGap+10;
  ui.focus=app+'/.BankCardChargebackActivity';
  ui.nodes=[row('随用随充设置'),row('已开启随用随充'),row('拖动银行卡可调整银行卡扣款顺序'),
    ...[first,second].flatMap((y,i)=>[row('浙商银行储蓄卡',y,'tv_card_name'),row(i?'2222':'1111',y,'tv_card_tail'),
      row('',y,'bankcard_sw_open',grip-80,{checked:'true'}),row('',y,'bankcard_iv_drag',grip)])];
  assert.deepEqual(orderState(ui,'1111,2222'),{order:'1111,2222',x:grip+12,y:[first+12,second+12]});
  ui.nodes.at(-2).bounds[2]=grip+12;
  assert.throws(()=>orderState(ui,'1111,2222'),/手柄/);
}
// 三张模拟布局单独指定确认键、日期列和键盘，不从真实屏幕按比例换算。
function fixture(model,screen,x,y){
  const p=structuredClone(base);
  p.id=p.model=model;p.screen=screen;
  p.keyboards=Object.fromEntries(Object.keys(p.keyboards).map(k=>[k,model+'-'+k]));
  p.calendar={column:[x-30,y-30,x+90,y+190],maxJump:150};
  delete p.funds;
  delete p.signedVirtual;
  if(screen==='720x1600'){
    p.cards={offset:14,minGap:50,rowTolerance:75,dragMs:850};
    p.amount={left:16,draftLeft:1,right:480,top:1060,bottom:1540};
    p.points={quickBrowse:[550,320],collectConfirm:[620,1430],quotaCollapse:[420,1450],quotaDelete:[620,1190]};
    p.openingToast=[10,380,690,1540];
    p.recipientDigits=[[175,1460],[85,1120],[250,1120],[415,1120],[85,1230],[250,1230],[415,1230],[85,1340],[250,1340],[415,1340]];
    p.smallPay={left:50,right:670,labelTop:1280,trackTop:1210,lowerTo:463,restoreTo:677,dragMs:490};
    p.quota={fieldTop:276,editTop:294,rowTolerance:30,minGap:60,lastBottom:1300,
      digits:[[180,1450],[95,1090],[260,1090],[420,1090],[95,1210],[260,1210],[420,1210],[95,1330],[260,1330],[420,1330]],
      left:45,right:670,labelTop:460,rowStep:300,trackTop:400,dragMs:520,lowerFrom:625,lowerTo:[440,490,540],
      restoreTo:680,restoreFirst:{spend:450,transfer:456},restoreDaily:520,restoreAnnual:{lower:534,upper:554}};
    Object.assign(p.areas,{cityIndex:620,cityTop:380,cityBottom:1400,noticeRight:665,transactionBottom:1480});
    const rects={quotaNumbers:[10,1030,495,1520],quotaDelete:[560,1080,700,1280],keypad:[10,1060,500,1540],
      heading:[210,80,500,120],available:[60,300,245,420],browse:[490,290,680,370],enable:[275,765,450,820],empty:[50,960,220,1080]};
    for(const [k,box] of Object.entries(rects))p.marks[k]=[...box,'0'.repeat(64)];
  }
  return p;
}
const samples=[
  [fixture('MockCompact','720x1600',500,910),500,910,[135,1220]],
  [fixture('MockSameSize','1080x2376',520,1010),520,1010,[320,1780]],
  [fixture('MockLarge','1260x2844',1090,2020),1090,2020,[440,2120]]
];
const catalog=[base,...samples.map(([p])=>p)];
for(const [p,x,y,key] of samples){
  assert.deepEqual(calibrationIssues(p),[]);
  checkRows(p);
  assert.equal(selectCalibration(catalog,p.model,p.screen,version),p);
  assert.equal(calibrationFor(p.model,p.screen,version),undefined);
  assert.equal(selectCalibration(catalog,p.model,p.screen,'wrong'),undefined);
  const nodes=picker(x,y);
  assert.deepEqual(calendarChoice(nodes,day,undefined,p.calendar),{day:21,x:x+30,y:y+20});
  assert.equal(calendarChoice(nodes,day,undefined,base.calendar),undefined);
  assert.equal(calendarChoice(nodes,day,21,p.calendar),undefined);
  assert.equal(calendarChoice(nodes,day,undefined,{...p.calendar,maxJump:80}),undefined);
  saveKb({app,screen:p.screen,name:p.keyboards.amount,keys:{1:key,0:[75,key[1]],'.':[50,key[1]]}});
  assert.ok(amountKeysReady(p,'0.01'));
  reset({physicalSize:p.screen,model:p.model});
  const kb=sitKeyboard(p,'amount',['1']);
  assert.equal((await blindTap(serial,kb,'1',0)).tapped,1);
  assert.deepEqual(read().lastTap,key);
  // 独立模拟能计算出坐标也不能开通正式专用驱动。
  register(p.model,p.screen);reset({physicalSize:p.screen,model:p.model});
  const u=new SitDevice(serial);
  assert.throws(()=>u.verify(),/校准/);
  assert.throws(()=>u.tapPoint(key),/校准/);
  assert.equal(read().clicks,0);
}
const twin=structuredClone(samples[1][0]);
twin.keyboards.amount=base.keyboards.amount;
assert.equal(selectCalibration([base,twin],twin.model,twin.screen,version),undefined);
assert.equal(selectCalibration([base,base],base.model,base.screen,version),undefined);
for(const change of [p=>p.calendar.column[2]=1081,p=>p.calendar.maxJump=0,p=>p.funds.confirm=[40,1800],
  p=>p.funds.buttonTop=2300,p=>p.areas.passwordPadding=-1,p=>p.memoIme='']){
  const bad=structuredClone(base);change(bad);
  assert.ok(calibrationIssues(bad).length);
}
assert.deepEqual(displaySize('Physical size: 1080x2376\r\n'),{physical:base.screen,screen:base.screen,native:true});
for(const raw of ['', 'Override size: 1080x2376','Physical size: 1080x2376\nOverride size: ?',
  'Physical size: 1080x2376\nOverride size: 720x1600\nOverride size: 1080x2376']){
  assert.equal(displaySize(raw).native,false);
}
register(base.model,base.screen);
const ctx={serial,activity:()=>app+'/.H5Activity',invalidate(){},nodes:()=>picker(750,1350,read().clicks?19:21)};
const choose=()=>navigate(ctx,app,{type:'calendarDay',guard:{text:'交易时间'},target:{text:day}},8000);
reset({});
const ui=new SitDevice(serial);ui.verify();
assert.ok((await choose()).ok);
assert.equal(read().clicks,1);
assert.deepEqual(read().lastTap,[780,1370]);
for(const change of [{physicalSize:'1260x2844',overrideSize:base.screen},{model:'MockSameSize'},{appVersion:'0.0'}]){
  reset(change);
  const d=probeDevices().devices[0];
  assert.equal(d.profile,undefined);
  assert.ok(d.keyboards.every(k=>k.missing.length===k.required));
  if(change.overrideSize){assert.equal(d.physical,'1260x2844');assert.equal(d.screen,base.screen);assert.equal(d.native,false);}
  assert.throws(()=>ui.verify(),/设备|分辨率/);
  assert.throws(()=>ui.tapPoint([780,1370]),/校准/);
  assert.equal((await choose()).blocked,true);
  assert.equal(read().clicks,0);
}
console.log('三种分辨率的独立键位、限额行、卡序手柄、日期轮、同屏换机、分辨率覆盖与不匹配时零点击通过');
