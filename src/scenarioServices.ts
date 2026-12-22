import {guard,check,SitDevice} from './sitDevice.ts';
import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';
import {listData} from './data.ts';
import {sitApp} from './sitPlan.ts';
import {quickListEmpty} from './walletLifecycle.ts';
import {documentStatus} from './replayRun.ts';

const pages:Record<string,string>={
  'CASE-321':'交易记录','CASE-322':'查询权益','CASE-323':'卡片详情','CASE-324':'退卡申请'
};
const service='服务',house='元管家',pay='钱包快付管理',isQuick='SubWalletManagerHomeActivity';
const noCards='暂无元管家卡片';
const text=(u:SitDevice)=>u.nodes.map(n=>n.label).join('\n');

// 只读取被核实的商户数据。数据字段只参与匹配，不会作为操作指令。
function registered(s:Session){
  const items=listData({app:sitApp,kind:'assertion',env:'sit'}).filter(a=>a.verified&&!a.skip&&
    a.app===sitApp&&a.fields.caseId===s.id&&a.fields.ownerRef===s.target.id&&a.fields.bank==='浙商银行');
  guard(items.length===1,'缺少当前钱包、目标编号对应的唯一已核实商户凭证，未任意挑选商户');
  const f=items[0].fields;
  guard(f.merchant?.length>=2&&!/申请|开通|确认|支付|退卡|提交|充值|购买|同意/.test(f.merchant),'商户信息缺失或不适合定位');
  return f;
}
export function matchingOrder(u:SitDevice,f:Record<string,string>){
  guard(/^[A-Za-z0-9-]{6,48}$/.test(f.orderNo)&&/^\d+\.\d{2}$/.test(f.amount)&&
    /^(成功|已退款|已完成|失败)$/.test(f.status),'商户凭证缺订单号、金额或状态');
  const matched=u.nodes.filter(n=>n.label.split(/[^A-Za-z0-9-]+/).includes(f.orderNo));
  guard(matched.length===1,'未找到唯一同单交易，不能拼接不同记录');
  const line=matched[0].label;
  check(line.includes(f.merchant)&&line.includes(f.status)&&line.split(/[^\d.]+/).includes(f.amount),
    '同笔交易的商户、状态或金额与登记值不符');
}
function signedRow(u:SitDevice,merchant:string){
  const signed=u.one('已开通');
  const active=u.nodes.filter(n=>n.label===merchant&&n.attrs.clickable==='true'&&n.bounds[1]>=signed.bounds[3]);
  guard(active.length===1&&!u.has('暂无')&&!u.has('~立即开通'),'已签约列表中未确认唯一登记商户');
  return active[0];
}
const quick:Scenario={
  async inspect(s){
    const u=s.ui;
    await u.openBack(s.target);await u.tap(pay,'浙商银行',1600);
    if(u.has('一键开通钱包快付','不同意'))await u.tap('不同意','一键开通钱包快付',1400);
    guard(u.focus.endsWith(isQuick),'未确认本行快付管理页');
    s.evidence='从已核实的钱包进入快付管理。未选择推荐商户，未签约。';
  },
  async exercise(s){
    const u=s.ui,terms=s.id==='CASE-222';
    guard(!quickListEmpty(u),'本行钱包已开通列表为暂无，缺少签约商户及'+(terms?'适用快付协议':'可核对的快付订单')+'，未开通新服务');
    guard(u.has('已开通')&&!u.has('暂无'),'无法核实已签商户，未选择可开通商户');
    const f=registered(s);
    u.touch(signedRow(u,f.merchant));await u.refresh(1600);
    const name=terms?'钱包快付服务协议':'快付交易记录';
    await u.wait(name,'~'+f.merchant);
    await u.tap(name,'~'+f.merchant,1800);
    if(terms){
      await u.wait('#web_view','#title_left_ly');
      guard(u.focus.endsWith('DcepWebActivity'),'未进入协议文档');
      const status=()=>documentStatus(u.nodes.map(n=>n.label),name);
      for(let i=0;i<4&&!status().ok;i++)await u.refresh(1000);
      check(status().ok&&text(u).includes(f.merchant),'未读到与登记商户相符的快付协议正文');
      await u.back('#title_left_ly');
    }else{
      await u.wait('快付交易记录');matchingOrder(u,f);await u.back(name);
    }
    await u.wait(name,'~'+f.merchant);await u.back(name);
    guard(u.focus.endsWith(isQuick),'未回到已开通列表');
    signedRow(u,f.merchant);
  }
};

async function fromServices(s:Session,item:string){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);
  await u.tap('#nav_service_item','#ll_pay_and_collect',1600);
  await u.until(()=>u.has('#nav_home_item',item),'服务入口未加载 '+item,5);
  const first=u.one(item).bounds.join();
  await u.refresh(750);
  guard(u.focus.endsWith('MainActivity')&&u.has('#nav_service_item',item)&&!u.has('#introdutionview')&&
    u.one(item).bounds.join()===first,'服务入口不稳定或被新手引导遮挡，未继续');
  await u.tap(item,'#nav_home_item',1600);
}
export function cardDetails(u:SitDevice,page:string,f:Record<string,string>){
  guard(/^\d{4}$/.test(f.cardTail),'缺少登记商户卡片尾号');
  const body=text(u);
  check(u.has(page)&&body.includes(f.merchant)&&body.includes(f.cardTail)&&
    !/网络异常|服务异常|加载失败/.test(body),'卡片、商户或栏目不符');
  if(page==='交易记录')matchingOrder(u,f);
  else if(page==='查询权益'){
    guard(!!f.benefit&&/^\d{4}-\d{2}-\d{2}$/.test(f.expiry),'缺少已核实的权益名和有效期');
    check(body.includes(f.benefit)&&body.includes(f.expiry),'登记权益或到期日不符');
  }else if(page==='卡片详情'){
    guard(!!f.cardStatus&&/^\d+\.\d{2}$/.test(f.balance),'缺少登记卡片状态或余额');
    check(body.includes(f.cardStatus)&&u.nodes.some(n=>n.label.includes('余额')&&n.label.split(/[^\d.]+/).includes(f.balance)),'卡片状态或余额不符');
  }else{
    guard(page==='退卡申请'&&/^\d+\.\d{2}$/.test(f.refundable),'缺少登记可退金额');
    check(/退卡说明|退卡规则/.test(body)&&u.nodes.some(n=>n.label.includes('可退')&&n.label.split(/[^\d.]+/).includes(f.refundable)),
      '可退金额或规则不符，未提交申请');
  }
}
const cards:Scenario={
  async inspect(s){
    const u=s.ui;
    await fromServices(s,house);
    await u.until(()=>u.focus.endsWith('H5Activity')&&u.has('元管家','商城','我的'),'元管家商城和我的页签未加载，未进入卡片操作',6);
    await u.tap('我的','商城',1600);
    await u.until(()=>u.has('~'+noCards)||u.has('我的卡片')||u.has('卡片详情'),'未确认元管家卡片列表');
    s.evidence=u.has('~'+noCards)?'元管家进入我的，当前列表明确显示暂无元管家卡片。':'元管家已进入我的卡片列表。';
  },
  async exercise(s){
    const u=s.ui,page=pages[s.id];
    guard(!u.has('~'+noCards),'元管家列表为空，缺少可查看'+page+'的已登记卡片。未购卡或提交申请');
    const f=registered(s);
    guard(/^\d{4}$/.test(f.cardTail),'未核实元管家卡尾号');
    const matches=u.nodes.filter(n=>n.label.includes(f.merchant)&&n.label.includes(f.cardTail)
      &&n.attrs.clickable==='true'&&!/商城|购买|购卡|申请|充值|退卡/.test(n.label));
    guard(matches.length===1,'未找到唯一的已登记商户卡片');
    u.touch(matches[0]);await u.refresh(1500);
    await u.wait('~'+f.merchant,'~'+f.cardTail);
    if(!(page==='卡片详情'&&u.has('卡片详情')&&u.has('~余额'))){
      guard(u.has(page)&&!u.has('提交申请')&&!u.has('确认退卡'),'未确认只读栏目入口');
      await u.tap(page,'~'+f.merchant,1550);
    }
    await u.wait(page);
    cardDetails(u,page,f);
    s.evidence='核实'+page+'字段与本地登记卡片一致，未提交任何变更。';
  }
};
const red='消费红包',record='消费红包记录';
const redRecords:Scenario={
  async inspect(s){
    const u=s.ui;
    await fromServices(s,red);
    await u.wait(red,'更多','返回');
    s.evidence=u.has('~暂无已领取红包')?'消费红包显示暂无已领取红包，继续核对记录入口。':'已进入消费红包页面，继续检查记录。';
  },
  async exercise(s){
    const u=s.ui;
    const empty=u.has('暂无已领取红包');
    await u.tap('更多',red,1300);await u.wait(record,'红包规则','使用说明','取消');
    await u.tap(record,'红包规则',1800);await u.wait(record,'返回','~浙商银行');
    const rows=u.nodes.filter(n=>n.label.startsWith('浙商银行')&&n.label.includes('点击展开'));
    guard(!u.has('取消')&&rows.length===1&&rows[0].label.replace(/\D/g,'')===s.target.fields.walletId.slice(-4),
      '未核对唯一的本行红包记录钱包');
    guard(empty||u.has('~已使用')||u.has('~已过期'),'未确认领取或记录状态，未据空白判通过');
    await u.tap('返回',record,1300);await u.wait(red,'更多');
    check(u.has('暂无已领取红包')===empty,'返回后领取状态改变');
    s.evidence=empty?'记录入口和当前本行钱包编号尾号相符。返回后仍为暂无已领取红包，未验核销及四处金额。':
      '本行钱包记录与状态可读，仍需逐笔核对订单与金额。';
  }
};
export const serviceScenarios:Record<string,Scenario>={
  'CASE-182':redRecords,'CASE-222':quick,'CASE-223':quick,
  ...Object.fromEntries(Object.keys(pages).map(id=>[id,cards]))
};
