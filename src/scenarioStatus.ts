import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {guard,check,SitDevice} from './sitDevice.ts';
import {bioGuide,digitalLink} from './scenarioAccess.ts';
import {payEntry,leavePay,picker} from './paySettings.ts';
import {listData} from './data.ts';
import {sitApp} from './sitPlan.ts';

function inactive(u:SitDevice){
  bioGuide(u);
  check(!u.has('~关闭指纹支付')&&u.all('开启').length===1,'指纹支付状态与可操作按钮矛盾');
  return u.one('#verification_guide_details_tv').label;
}
async function viaCard(s:Session){
  const u=s.ui;
  await u.openBack(s.target);await u.tap('生物支付','更多功能',1450);
  await u.wait('生物支付','指纹支付');
}
const guidance=new WeakMap<Session,string>();
const closed:Scenario={
  async inspect(s){
    if(s.id==='CASE-038')await payEntry(s,'生物支付');
    else await viaCard(s);
    await s.ui.wait('指纹支付','生物支付');
    guidance.set(s,inactive(s.ui));
    s.evidence='当前显示开启引导，没有关闭按钮。未改变已有指纹支付设置。';
  },
  async exercise(s){
    const u=s.ui;
    await u.tap('#title_left_ly','指纹支付',1250);
    if(s.id==='CASE-038'){await u.wait(picker,'~浙商银行,');await leavePay(s);}
    else{await u.wait('更多功能','浙商银行');await u.front();}
    await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
    await viaCard(s);
    check(inactive(u)===guidance.get(s),'两次核对的指纹支付状态或用途说明不同');
    s.evidence='同一浙商银行钱包两次读取均未开启，开启引导内容一致。未执行开关切换或支付。';
  }
};
const create='创建我的数字身份',manage='数字身份管理',recent='最近使用';
async function identityEntry(u:SitDevice){
  await u.until(()=>u.has(create)||u.has(manage),'未加载数字身份入口',5);
}
async function notCreated(u:SitDevice){
  await identityEntry(u);
  guard(u.has('软钱包',create,'#tv_me_phone')&&u.all(create).length===1&&!u.has(manage),'当前账号不是未开通数字身份的样本');
}
export async function identityInactive(s:Session){
  const u=s.ui;
  await notCreated(u);
  await u.tap(create,'软钱包',1500);await u.wait('创建数字身份','立即创建');
  digitalLink(u);check(!u.has('关闭数字身份')&&!u.has(recent),'数字身份未开通状态与管理操作矛盾');
  await u.tap('返回','创建数字身份',1400);await u.wait('软钱包',create);
  await u.fromMy();u.expectHome(s.target,s.targetBalance);
  await u.my(s.target);await notCreated(u);
  s.evidence='创建前告知和协议入口可读，未点击创建。重进仍为未开通，不能证明是本次关闭导致。';
}
const notActive:Scenario={
  async inspect(s){await s.ui.my(s.target);await notCreated(s.ui);},
  exercise:identityInactive
};
export function sameUse(labels:string[],service:string,at:string){
  guard(!!service?.trim()&&service.length<=64&&!/[\r\n]/.test(service)&&/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(at),
    '缺少登记机构或使用时间');
  const rows=labels.filter(t=>t.split(/[，,\n]/).map(v=>v.trim()).includes(service));
  check(rows.length===1&&rows[0].split(/[，,\n]/).map(v=>v.trim()).includes(at),'数字身份的机构与时间未匹配同一条使用记录');
}
const usage:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    const u=s.ui;await u.my(s.target);
    await identityEntry(u);
    guard(!u.has(create)&&u.has(manage),'本机数字身份尚未开通，不能核对最近使用记录');
    await u.tap(manage,'软钱包',1500);await u.wait(manage,recent,'返回');
  },
  async exercise(s){
    const u=s.ui;
    const entries=listData({env:'sit',kind:'assertion',app:sitApp}).filter(a=>a.app===sitApp&&a.verified&&!a.skip&&
      a.fields.caseId===s.id&&a.fields.ownerRef===s.target.id&&a.fields.bank==='浙商银行'&&a.fields.business==='数字身份');
    guard(entries.length===1,'缺少已核实的唯一数字身份使用记录');
    const f=entries[0].fields;
    sameUse(u.nodes.filter(n=>n.bounds[1]>u.one(recent).bounds[3]).map(n=>n.label),f.service,f.usedAt);
  }
};
async function services(s:Session){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);await u.tap('#nav_service_item','#ll_pay_and_collect',1580);
  await u.until(()=>u.focus.endsWith('MainActivity')&&u.has('#nav_home_item','生活缴费','元管家','消费红包','最近消息')&&
    !u.has('#introdutionview'),'服务入口未稳定',5);
}
export function newsPreview(u:SitDevice){
  guard(u.focus.endsWith('NewsCenterActivity')&&u.has('消息中心','#iv_news_back','系统通知','交易助手'),'未确认消息中心或系统通知');
  const heads=u.all('#tv_news_item_maintitle').sort((a,b)=>a.bounds[1]-b.bounds[1]);
  const head=u.one('系统通知'),i=heads.indexOf(head);
  const rows=u.all('#tv_news_item_subtitle').filter(n=>n.bounds[1]>=head.bounds[3]&&n.bounds[3]<=(heads[i+1]?.bounds[1]??u.view.height));
  guard(i>=0&&rows.length===1,'系统通知摘要不唯一');
  return rows[0].label;
}
const news:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    const u=s.ui;await services(s);
    guard(u.one('#iv_service_news').label==='消息','无法确认消息入口');
    await u.tap('#iv_service_news','最近消息',1600);
    await u.wait('消息中心','系统通知');newsPreview(u);
  },
  async exercise(s){
    const text=newsPreview(s.ui);
    guard(/钱包/.test(text)&&/风险管控|限制使用|冻结|解除限制|解除冻结/.test(text),
      '系统通知摘要中没有可核实的钱包风控变更，未以红包或交易通知替代');
    check(/变更|已限制|已冻结|已解除|已恢复/.test(text),'风控通知未说明状态变化');
  }
};
const union='工会会费';
const terms:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    const u=s.ui;await services(s);
    if(!u.has(union))await u.swipe(true,'生活缴费');
    guard(u.has('#nav_home_item')&&u.all(union).length===1&&u.one(union).id==='tv_title','当前服务目录未找到工会会费入口，未打开其他缴费项目');
  },
  async exercise(s){
    const u=s.ui;
    await u.tap(union,'#nav_home_item',1700);await u.wait('~工会会费','~协议','返回');
    const agree=u.all('同意'),deny=u.all('不同意');
    guard(agree.length===1&&deny.length===1,'未确认工会会费首次协议和独立的同意、不同意选项');
    check(u.nodes.filter(n=>n.attrs.checkable==='true').every(n=>n.attrs.checked==='false'),'协议存在默认勾选项');
  }
};
export async function leaveStatus(s:Session){
  const u=s.ui;
  if(s.id==='CASE-335'&&u.focus.endsWith('NewsCenterActivity')&&u.has('#iv_news_back','消息中心')){
    await u.tap('#iv_news_back','消息中心',1250);await u.wait('#nav_home_item','元管家');
  }
  if(u.focus.endsWith('H5Activity')&&u.has('返回')&&
    (s.id==='CASE-194'&&u.has(manage)||s.id==='CASE-339'&&u.has('~工会会费','~协议'))){
    await u.tap('返回','返回',1250);await u.wait('#nav_home_item');
  }
}
export const statusScenarios:Record<string,Scenario>={
  'CASE-038':closed,'CASE-076':closed,'CASE-191':notActive,'CASE-194':usage,'CASE-335':news,'CASE-339':terms
};
