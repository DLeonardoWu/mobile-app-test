import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';
import {billingItems} from './independentPlan.ts';
import {guard,check,SitDevice} from './sitDevice.ts';

const life='生活缴费', mobile='手机充值', current='咸阳市', sample='北京市';
const dialog='申请获取您的手机号', purpose='提供给缴费单位或缴费单位授权的第三方，用于查询您的账单信息';
const web=(u:SitDevice)=>u.focus.endsWith('H5Activity');
const services=(u:SitDevice)=>u.focus.endsWith('MainActivity')&&u.has('#nav_home_item','#nav_service_item',life,mobile,'元管家');
const menu=(u:SitDevice)=>web(u)&&u.has(life,'新增缴费','切换地区','缴费记录','返回');
const picker=(u:SitDevice)=>web(u)&&u.has('选择城市','当前所在:','返回');
const asks=(u:SitDevice)=>web(u)&&u.has(dialog,'允许','拒绝','~提供给缴费单位');
const at=(u:SitDevice,city:string)=>menu(u)&&u.all(city).length===1&&u.one(city).bounds[1]<u.one('切换地区').bounds[3];

export function billEntry(u:SitDevice,item:string){
  guard(at(u,sample)&&Object.values(billingItems).includes(item),'未确认支持该项目的缴费地区');
  const rows=u.all(item),entry=rows.find(n=>n.attrs.class==='android.widget.TextView');
  // H5 同一个项目由外层容器和内层标题各标一次，二者必须嵌套。
  guard(rows.length===2&&entry&&rows.some(n=>n.attrs.class==='android.view.View'&&
    n.bounds.every((v,i)=>i<2?v<=entry.bounds[i]:v>=entry.bounds[i]))&&
    entry.bounds[1]>u.one('切换地区').bounds[3]&&entry.bounds[3]<Math.min(...u.all('缴费记录').map(n=>n.bounds[1])),
    '缴费项目未加载、位置异常或不唯一，未选择');
  return entry;
}
export function billNotice(u:SitDevice,phone:string){
  guard(asks(u)&&/^1\d{10}$/.test(phone)&&u.one('拒绝').attrs.clickable==='true'&&
    u.one('拒绝').bounds[2]<=u.one('允许').bounds[0],'未核实独立的拒绝按钮');
  const expected='申请将您的手机号'+phone.slice(0,3)+'****'+phone.slice(-4)+purpose;
  check(u.one('~提供给缴费单位').label===expected&&
    ['云缴费用户协议','隐私保护协议','未成年人个人信息保护规则'].every(k=>u.one(k).attrs.clickable==='true'),
    '手机号掩码、查询用途或协议入口不符');
}
async function enter(s:Session){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);
  await u.tap('#nav_service_item','#ll_pay_and_collect',1500);
  await u.until(()=>services(u),'服务页未找到独立的缴费和手机充值入口',5);
  const entry=s.id==='CASE-189'?mobile:life;
  const pos=u.one(entry).bounds.join();
  await u.refresh(700);
  guard(services(u)&&!u.has('#introdutionview')&&u.one(entry).bounds.join()===pos,'服务页仍在变化或被遮挡');
  await u.tap(entry,'#nav_home_item',1900);
}
async function selectCity(s:Session,to:typeof current|typeof sample){
  const u=s.ui,changing=to===sample;
  guard(at(u,changing?current:sample),'缴费原地区不在已核实范围，未操作');
  await u.tap('切换地区',life,1000);
  await u.until(()=>picker(u),'未进入缴费城市列表');
  const key=changing?'B':'X';
  guard(u.one(key).bounds[0]>u.calibration.areas.cityIndex,'未确认城市索引');
  await u.tap(key,'选择城市',1100);
  const matches=()=>u.all(to).filter(n=>n.attrs.clickable==='true'&&n.bounds[1]>u.calibration.areas.cityTop&&n.bounds[3]<u.calibration.areas.cityBottom);
  for(let i=0;i<4&&picker(u)&&!matches().length;i++)await u.swipe(true,'选择城市');
  guard(picker(u)&&matches().length===1,'未找到可唯一定位的缴费城市');
  if(changing){
    guard(s.origin===s.target,'切换缴费地区时必须为原登录实名钱包');
    s.journal.begin(s.runId,s.id,'XIANYANG');
    s.changed=true;
  }
  u.touch(matches()[0]);await u.refresh(1550);
  await u.until(()=>at(u,to),'未确认目标缴费城市',6);
}
async function reject(u:SitDevice){
  guard(asks(u)&&u.one('拒绝').attrs.clickable==='true'&&u.one('拒绝').bounds[2]<=u.one('允许').bounds[0],
    '未找到安全的拒绝按钮');
  await u.tap('拒绝',dialog,1400);
  await u.until(()=>menu(u)||services(u),'未确认拒绝后的去向');
}
async function reopen(u:SitDevice){
  guard(menu(u),'未确认生活缴费页');
  await u.tap('返回',life,1500);
  await u.until(()=>services(u),'未回到原服务页');
  guard(!u.has('#introdutionview'),'服务页被遮挡');
  await u.tap(life,'#nav_home_item',2200);
  await u.until(()=>menu(u),'重新打开生活缴费未成功',5);
}
async function restoreCity(s:Session){
  const u=s.ui;
  if(!s.changed)return;
  if(at(u,sample))await selectCity(s,current);
  // 空目录也可能显示已保存的城市。恢复以重进后的城市为准，服务可用性由项目断言单独负责。
  await u.until(()=>at(u,current),'原缴费地区未恢复，保留恢复记录',5);
  await reopen(u);
  check(at(u,current),'重新打开生活缴费后原地区不一致');
  s.changed=false;
}
const utilities:Scenario={
  sensitive:['exercise'],
  async inspect(s){
    const u=s.ui,item=billingItems[s.id];
    await enter(s);await u.until(()=>menu(u),'生活缴费页未加载',6);
    if(at(u,current))await selectCity(s,sample);
    if(at(u,sample)&&u.has('当前城市无支持缴费类型')){
      await u.refresh(1800);
      if(at(u,sample)&&u.has('当前城市无支持缴费类型'))await reopen(u);
    }
    await u.until(()=>at(u,sample)&&u.has(item),'北京地区未加载指定缴费项目，未查询账单或授权',5);
    billEntry(u,item);
    s.evidence='生活缴费显示北京市，核对到唯一的'+item+'入口。';
  },
  async exercise(s){
    const u=s.ui,item=billingItems[s.id],changed=s.changed;
    u.touch(billEntry(u,item));await u.refresh(1700);
    await u.until(()=>asks(u),'未进入预期手机号授权页，未查询或支付',6);
    billNotice(u,s.target.fields.phone);
    await reject(u);await u.until(()=>at(u,sample)&&u.has(item),'拒绝后没有返回同一缴费项目');
    billEntry(u,item);await restoreCity(s);
    s.evidence=item+'手机号掩码、查询账单用途和三份协议入口符合预期。已拒绝并返回。'+
      (changed?'重进已核对原缴费地区。':'原缴费地区未更改。')+'未查询账单或缴费。';
  }
};
const recharge:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    await enter(s);await s.ui.until(()=>asks(s.ui),'手机充值未进入手机号授权页',6);
    billNotice(s.ui,s.target.fields.phone);
  },
  async exercise(s){
    const u=s.ui;
    billNotice(u,s.target.fields.phone);await reject(u);
    check(services(u),'拒绝手机号授权后未回到服务页');
    s.evidence='已核实三份协议入口，拒绝后回到独立的手机充值入口，未输入号码或充值。';
  }
};
export const billingScenarios:Record<string,Scenario>={
  ...Object.fromEntries(Object.keys(billingItems).map(id=>[id,utilities])),'CASE-189':recharge
};
export async function leaveBilling(s:Session){
  const u=s.ui;
  if(asks(u))await reject(u);
  if(picker(u)){
    await u.tap('返回','选择城市',1200);
    await u.until(()=>menu(u),'未回到生活缴费');
  }
  await restoreCity(s);
  if(menu(u)){
    await u.tap('返回',life,1500);await u.until(()=>services(u),'未回到服务页');
  }
}
