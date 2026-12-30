import {guard,check,masked,SitDevice} from './sitDevice.ts';
import {visualMatch} from './sitVisual.ts';
import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';
import {listData} from './data.ts';
import {sitApp} from './sitPlan.ts';
import {quickListEmpty} from './walletLifecycle.ts';
import {installMerchantCode,scanWeifutong} from './merchantScan.ts';
import {returnFromScenario} from './independentRun.ts';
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
const quickDoc='钱包快付服务协议';
const bankAgreement='浙商银行数字钱包授权钱包快付服务协议';

// 082 的前提是本行钱包已签约。推荐区、搜索历史与可开通商户均不能证明已签约。
export function signedAgreementRow(u:SitDevice,quickMerchant:string){
  guard(/^[\u4e00-\u9fffA-Za-z0-9（）()·]{2,48}$/.test(quickMerchant)&&
    !/开通|确认|同意|取消|解绑|关闭|授权|注册|签约|银行|查看全部/.test(quickMerchant),
    '未登记有效的本行快付签约商户');
  guard(u.focus.endsWith(isQuick)&&u.all('已开通').length===1&&!u.has('暂无'),
    '未能核实已开通商户区，不点击推荐或可开通商户');
  const top=u.one('已开通').bounds[3];
  const bottom=Math.min(u.view.height,...u.all('可开通').filter(n=>n.bounds[1]>=top).map(n=>n.bounds[1]));
  const hits=u.all(quickMerchant);
  guard(hits.length===1&&hits[0].bounds[1]>=top&&hits[0].bounds[3]<=bottom&&
    hits[0].attrs.clickable==='true'&&!u.has('立即开通')&&!u.has('同意并开通'),
    '未在已开通栏核实唯一的登记商户，未尝试签约');
  return hits[0];
}
function virtualMerchant(s:Session){
  const u=s.ui;
  if(!u.calibration.signedVirtual||s.target.fields.quickPayMerchant!=='虚拟推送'||
     s.target.fields.quickPayCount!=='1'||!visualMatch(u,'signedVirtual'))return false;
  return true;
}
function signedDetail(s:Session){
  const u=s.ui,f=s.target.fields;
  return u.focus.endsWith('SubwalletManageActivity')&&u.has('交易记录','取消钱包快付',quickDoc)&&
    u.one('#subwallet_manage_tv_subname').label===f.quickPayMerchant&&
    u.one('#subwallet_manage_tv_name').label==='浙商银行钱包 · '+masked(f.phone)&&
    u.all('#subwallet_manage_tv_info').some(n=>n.label===masked(f.phone))&&
    u.one(quickDoc).id==='subwallet_manage_tv_service';
}
export async function inspectSignedWallet(s:Session){
  const u=s.ui,f=s.target.fields;
  await s.stage('choose-signed',async()=>{
    const calibration=u.calibration.signedVirtual;
    if(calibration&&virtualMerchant(s)){
      const [x,y,r,b]=calibration.row;
      u.tapPoint([Math.round((x+r)/2),Math.round((y+b)/2)]);
    }else u.touch(signedAgreementRow(u,f.quickPayMerchant));
    await u.refresh(1500);
    await u.wait('管理','开通更多','#subwallet_choose_tv_name');
    guard(u.focus.endsWith('ChooseManagementWalletActivity')&&
      u.one('#subwallet_choose_tv_name').label===f.quickPayMerchant&&
      u.one('#subwallet_choose_tv_detail').label==='浙商银行钱包 · '+masked(f.phone)&&
      u.one('#subwallet_choose_tv_account').label===masked(f.phone),'签约商户、平台账号或浙商银行钱包不匹配');
  });
  await s.stage('manage-signed',async()=>{
    await u.tap('#subwallet_choose_tv_detail','管理',1500);
    await u.wait('交易记录',quickDoc);
    guard(signedDetail(s),'无法核对快付管理详情的商户、账号和钱包');
  });
  await s.stage('documents',async()=>{
    await u.tap(quickDoc,'交易记录',1350);
    await u.wait('服务协议','取消');
    const titles=u.all('#bottom_list_item_tv_content').map(n=>n.label);
    guard(u.focus.endsWith('SubwalletManageActivity')&&titles.length===2&&
      titles.includes(bankAgreement)&&titles.includes(f.quickPayMerchant+'钱包快付用户协议'),
      '未能区分本行快付授权协议和商户用户协议');
  });
}
export async function returnToSignedWallet(s:Session){
  await s.ui.back('#title_left_ly');
  await s.ui.wait('交易记录',quickDoc);
  check(signedDetail(s),'未返回原签约商户与浙商银行钱包');
}

// 导航栏标题与 WebView 内容来自不同位置，必须独立核对。
export function quickAgreementStatus(header:string,content:string[]){
  const lines=content.map(v=>v.replace(/\s/g,'')).filter(Boolean);
  const clearError=lines.some(v=>/网页无法打开|无法访问此网站|ERR_[A-Z_]+/.test(v));
  const mismatch=lines.some(v=>v.startsWith('浙商银行浙银普惠用户隐私政策'))&&
    !lines.some(v=>v.includes(bankAgreement));
  const ok=header===bankAgreement&&!clearError&&!mismatch&&documentStatus(lines,bankAgreement).ok&&
    lines.join('').replaceAll(bankAgreement,'').includes('快付');
  return {ok,detail:ok?'协议标题和快付正文匹配':mismatch?'标题为浙商银行快付授权协议，正文却为《浙商银行浙银普惠用户隐私政策》':
    clearError?'网页无法打开':'未读到匹配的浙商银行钱包快付授权协议标题和正文'};
}
const quickAgreement:Scenario={
  async inspect(s){
    const u=s.ui;
    await u.openBack(s.target);await u.tap(pay,'浙商银行',1600);
    if(u.has('一键开通钱包快付','不同意'))await u.tap('不同意','一键开通钱包快付',1400);
    guard(u.focus.endsWith(isQuick),'未确认本行钱包快付管理页');
    guard(!u.has('暂无')&&!quickListEmpty(u),'已开通暂无。请使用已开通快付的浙商银行钱包，未检查协议正文');
    guard(/^[1-9]\d*$/.test(s.target.fields.quickPayCount??''),'未登记已签约钱包，未选择推荐商户');
    if(!virtualMerchant(s))signedAgreementRow(u,s.target.fields.quickPayMerchant??'');
    s.evidence='已在已开通栏核实'+s.target.fields.quickPayMerchant+'，未选择可开通商户。';
  },
  async exercise(s){
    const u=s.ui;
    guard(u.one(bankAgreement).id==='bottom_list_item_tv_content','本行快付协议入口已变化');
    await u.tap(bankAgreement,'服务协议',1550);
    await u.wait('#web_view','#title_left_ly');
    const doc=()=>u.focus.endsWith('DcepWebActivity')&&u.has('#web_view','#title_left_ly');
    const deadline=Date.now()+12000;
    for(;;){
      guard(doc(),'快付协议页面已变化');
      const result=quickAgreementStatus(u.all('#tv_title_center')[0]?.label??'',
        u.nodes.filter(n=>n.id!=='tv_title_center'&&n.id!=='title_left_ly').map(n=>n.label));
      if(result.ok){s.evidence=result.detail;return;}
      check(Date.now()<deadline,'快付协议正文检查失败，'+result.detail);
      await u.refresh(1000);
    }
  }
};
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
    guard(s.target===s.origin&&s.target.fields.walletId.endsWith('6848'),'需要登记的 6848 本行钱包');
    installMerchantCode(u);
    await fromServices(s,red);
    await u.wait(red,'更多','返回');
    s.evidence=u.has('~暂无已领取红包')?'消费红包显示暂无已领取红包，继续核对记录入口。':'已进入消费红包页面，继续检查记录。';
  },
  async exercise(s){
    const u=s.ui;
    const empty=u.has('暂无已领取红包');
    await u.tap('更多',red,1300);await u.wait(record,'红包规则','使用说明','取消');
    await u.tap(record,'红包规则',1800);
    await u.until(()=>u.has(record,'返回')&&(u.has('~浙商银行')||u.has('没有红包历史记录')),'未确认消费红包记录状态',6);
    s.captureCheckpoint('支付后消费红包历史记录');
    guard(!empty,'暂无已领取的消费红包。已核实记录页，现金红包或余额支付不计作核销，不再付款');
    await u.tap('返回',record,1300);await u.wait(red,'更多');
    guard(!u.has('暂无已领取红包')&&u.has('~有效期','~可使用'),'未核实可用红包及有效期');
    await returnFromScenario(s);u.expectHome(s.target,s.targetBalance);
    await scanWeifutong(u);
    guard(u.focus.endsWith('ScanPayMoneyActivity')&&u.one('#tv_scan_pay_business').label==='付款给 数币商户'&&
      !u.one('#et_scan_input_edit').label,'未确认威富通商户与空金额页');
    s.captureCheckpoint('相册商户码与数币商户金额页');
    await u.back('付款给 数币商户');
    if(u.focus.endsWith('DcepScanActivity')&&u.has('#scan_iv_album'))await u.back('#scan_iv_album');
    guard(false,'已核实主扫码。本次只复核，需在适用红包的收银台核对抵扣及四处优惠金额，未再次支付');
  }
};
export const serviceScenarios:Record<string,Scenario>={
  'CASE-082':quickAgreement,
  'CASE-182':redRecords,'CASE-222':quick,'CASE-223':quick,
  ...Object.fromEntries(Object.keys(pages).map(id=>[id,cards]))
};
