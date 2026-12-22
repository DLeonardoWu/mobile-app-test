// 只使用隔离的模拟 ADB 和临时数据。每个异常分支同时核对实际发送的操作。
import assert from 'node:assert/strict';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';

const root=mkdtempSync(join(tmpdir(),'mtest-adapt-'));
process.on('exit',()=>rmSync(root,{recursive:true,force:true}));
const state=join(root,'state.json');
Object.assign(process.env,{MTEST_ADB:resolve('scripts/mock-adb.cmd'),MTEST_MOCK_STATE:state,
  MTEST_DATA_FILE:join(root,'db.yaml'),MTEST_ASSETS_DIR:join(root,'assets'),MTEST_REPORTS_DIR:join(root,'reports')});
const {viewport,scrollGesture,controlCenter}=await import('../src/screenLayout.ts');
const {navigate}=await import('../src/navigation.ts');
const {followPath}=await import('../src/routes.ts');
const {createCtx,runReplay}=await import('../src/replayRun.ts');
const {loadRun}=await import('../src/record.ts');
const {SitDevice}=await import('../src/sitDevice.ts');
const {invalidKeys,blindTap}=await import('../src/kb.ts');
const {checkReplay}=await import('../src/preflight.ts');
const app='com.example', serial='mock-1';
const reset=extra=>writeFileSync(state,JSON.stringify({clicks:0,screen:'home',...extra}));
const read=()=>JSON.parse(readFileSync(state,'utf8'));
const view=viewport('1080x2376');
assert.deepEqual(scrollGesture(view,'up',[],'sit'),[520,1730,520,710]);
assert.deepEqual(scrollGesture(view,'down',[],'sit'),[520,710,520,1730]);
assert.deepEqual(scrollGesture(view,'up'),[540,1806,540,689]);
assert.deepEqual(scrollGesture(view,'left'),[864,1188,216,1188]);
assert.equal(viewport('1080x0'),undefined);
assert.equal(viewport('1080x2376x2'),undefined);
assert.equal(controlCenter(view,[0,0,0,70]),undefined);
assert.equal(controlCenter(view,[0,0,1081,70]),undefined);
const area=[0,640,1080,1550];
const [,start,,end]=scrollGesture(view,'up',[area],'sit');
assert.ok(start<1550&&end>640&&start>end);
const tap={type:'tap',target:{id:'btn_go'}};
for(const [screen,x,y] of [['720x1600',460,1040],['1080x2376',200,250],['1260x2844',1060,2010]]){
  const size=viewport(screen);
  reset({overrideSize:screen,goBounds:`[${x-40},${y-30}][${x+40},${y+30}]`});
  assert.ok((await navigate(createCtx(serial),app,tap,5000)).ok);
  assert.deepEqual(read().lastTap,[x,y]);
  assert.equal(read().clicks,1);
  reset({overrideSize:screen});
  assert.ok((await navigate(createCtx(serial),app,{type:'swipe',direction:'up'},5000)).ok);
  assert.equal(read().lastSwipe,`input swipe ${Math.round(size.width/2)} ${Math.round(size.height*.76)} ${Math.round(size.width/2)} ${Math.round(size.height*.29)} 350`);
}
reset({overrideSize:'720x1600',goBounds:'[690,500][790,560]'});
assert.ok((await navigate(createCtx(serial),app,tap,5000)).blocked);
assert.equal(read().clicks,0);
const testPlan={ok:true,flow:{app,id:'mock-adapt',preconditions:{app:{state:'keep'}},intent_steps:[{}]},
  steps:[{index:0,action:{type:'tap',x:725,y:120},assertions:[{fact:'text_visible',value:'ok'}]}],finalAssertions:[]};
assert.ok(checkReplay(testPlan,{screen:'720x1600'}).errors.some(e=>e.includes('超出')));
const kb={app,name:'pwd',screen:'720x1600',keys:{a:[10,20],b:[10,20],c:[730,90]}};
assert.deepEqual(invalidKeys(kb,app,kb.name,kb.screen,[...'aabc']),['b','c']);
assert.equal((await blindTap(serial,kb,'ac',0)).tapped,0);
assert.equal(read().clicks,0);

const button=(id,text)=>({node:{attrs:{'resource-id':id,text}},bounds:[100,200,300,300]});
let calls=0;
const changed={serial,nodes:()=>[button('btn_go','去详情')],invalidate(){},
  activity:()=>++calls===1?app+'/.Main':app+'/.Other'};
assert.match((await navigate(changed,app,tap,5000)).message,/窗口已变化/);
assert.equal(read().clicks,0);
let frame=0;
const loading={serial,invalidate(){frame++;},activity:()=>app+'/.Main',
  nodes:()=>[button('tv_home','首页'),...(frame===2?[button('progress','加载')]:[])]};
const gone=await navigate(loading,app,{type:'wait',target:{id:'progress'},absent:true},3000);
assert.ok(gone.ok);assert.equal(gone.frames,4);
reset({partialHome:1});
const link={from:'home',to:'detail',actions:[tap]};
const book={pages:{home:[{id:'tv_home'},{text:'首页'}],detail:[{id:'tv_detail'}]},links:[link]};
const ops=await followPath(createCtx(serial),app,book,[link],5000);
assert.ok(ops.every(op=>op.ok));assert.equal(ops[0].frames,2);
assert.equal(read().clicks,1);

const u=new SitDevice(serial);
const control=(label,enabled='true')=>({label,attrs:{enabled},id:'',bounds:[20,100,60,130]});
const page=control('列表');
u.nodes=[page];u.focus='cn.gov.pbc.dcep/.MainActivity';
let reads=0,clicks=0;
u.input=(...args)=>{assert.deepEqual(args,['tap','40','115']);clicks++;};
u.refresh=async()=>{u.nodes=[page,control('详情',++reads===1?'false':'true')];};
await u.tap('详情','列表');
assert.equal(clicks,1);
u.nodes=[page,control('详情'),control('详情')];
await assert.rejects(u.tap('详情','列表'),/不唯一/);
u.nodes=[page];u.refresh=async()=>{u.focus='cn.gov.pbc.dcep/.Changed';u.nodes=[page,control('详情')];};
await assert.rejects(u.tap('详情','列表'),/窗口/);
assert.equal(clicks,1);
const wallet='cn.gov.pbc.dcep',assets=join('apps',wallet);
mkdirSync(join(process.env.MTEST_ASSETS_DIR,assets,'flows'),{recursive:true});
for(const file of ['routes.yaml','flows/SMOKE-SETTINGS.yaml']){
  copyFileSync(resolve('assets',assets,file),join(process.env.MTEST_ASSETS_DIR,assets,file));
}
for(const overrideSize of ['720x1600','1080x2376','1260x2844']){
  reset({overrideSize,adaptSettings:true});
  const result=await runReplay(wallet,'SMOKE-SETTINGS',serial,{sediment:false,noInput:true});
  assert.ok(result.ok,overrideSize+' '+result.message);
  assert.equal(read().screen,'home');
  assert.equal(read().clicks,3);
  const {steps}=loadRun(result.runId);
  assert.equal(steps.length,3);
  assert.ok(steps.every(s=>s.shot&&s.status==='pass'));
  const scroll=steps[1].operations.find(op=>op.type==='scrollUntil');
  assert.equal(scroll.swipes,1);
  assert.equal(scroll.frames,2);
}
console.log('三种屏幕完整 SMOKE-SETTINGS 模拟回放、滚动容器、延迟控件、键位越界与窗口切换保护通过');
