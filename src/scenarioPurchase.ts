import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';
import {guard,check,SitDevice} from './sitDevice.ts';
import {purchaseRules,purchaseProof,minor,validMerchant,type OrderProof} from './commerceProof.ts';
import {listData,type DataItem} from './data.ts';
import {sitApp} from './sitPlan.ts';
import {openRecords} from './fundsRun.ts';

const compact=(x:string)=>x.replace(/\s/g,'').replaceAll('，',',');
const amountText=(x:string)=>compact(x).replaceAll('点','.');
type Fields=DataItem['fields'];
const list=(u:SitDevice)=>u.focus.endsWith('H5Activity')&&u.has('交易记录','流水打印','返回')&&!u.has('快捷筛选');
const detail=(u:SitDevice)=>u.focus.endsWith('H5Activity')&&u.has('交易详情','当前状态','返回');
const orders=new WeakMap<Session,OrderProof>();

export function preparePurchase(s:Session){
  const r=purchaseRules[s.id];
  const result=purchaseProof(s.id,listData({app:sitApp,env:'sit'}),s.target.id);
  guard(result.proof,result.message);
  guard(s.origin===s.target&&s.target.fields.bank==='浙商银行'&&
    (r.tags.region?s.target.fields.walletRegion===r.tags.region:s.target.fields.walletLevel==='二类'||s.id==='CASE-119'&&s.target.fields.walletLevel==='一类'),
    '当前钱包不满足消费凭证的本行等级或地区条件，未切换登录');
  orders.set(s,result.proof);
  s.evidence='已核实本行钱包归属与'+r.name+'历史凭证，待核实设备流水。';
}
function expected(f:Fields,incoming:boolean){
  guard(validMerchant(f.merchant)&&minor(f.amount)>0&&/^\d{16,48}$/.test(f.voucher),'未确认商户凭证信息');
  return {title:(incoming?'退款-':'消费-')+compact(f.merchant),amount:(incoming?'收入':'支出')+f.amount+'元'};
}
export function matchesPurchase(label:string,f:Fields,incoming=false){
  expected(f,incoming);
  return purchaseLine(label,f.merchant,f.amount,incoming);
}
export function purchaseLine(label:string,merchant:string,value:string,incoming:boolean){
  guard(validMerchant(merchant)&&minor(value)>0,'未确认商户和实付金额');
  // 列表在不同版本的读屏文本以逗号或空格分隔。先识别边界再去空白，避免吞掉商户后缀。
  const row=/^(.+?)(?:\s*[,，]\s*|\s+)(收入|支出)\s*(\d+[.点]\d{2})\s*元(?:[,，\s]|$)/u.exec(label.trim());
  return !!row&&compact(row[1])===(incoming?'退款-':'消费-')+compact(merchant)&&
    row[2]===(incoming?'收入':'支出')&&amountText(row[3])===value;
}
export function verifyPurchase(labels:string[],f:Fields,incoming=false){
  const {title,amount}=expected(f,incoming),text=labels.map(compact);
  const refs=text.flatMap((v,i)=>v==='凭证号'?[text[i+1]]:v.startsWith('凭证号')?[v.slice(3)]:[]);
  guard(refs.length===1&&refs[0]===f.voucher,'凭证号不唯一或与登记商户原单不符，未使用相近流水');
  check(text.includes(title)&&text.map(amountText).includes(amount)&&
    (text.includes('交易成功')||incoming&&text.includes('退款成功')),'同凭证的交易状态、商户、方向或金额不一致');
}
export async function receiptPage(s:Session,f:Fields,incoming=false){
  const u=s.ui;
  guard(list(u),'未确认本行交易记录入口');
  for(let i=0;i<4;i++){
    guard(list(u),'交易记录已离开，停止查找');
    const candidates=u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&matchesPurchase(n.label,f,incoming));
    guard(candidates.length<=1,'当前页面有多条同名同额交易，未选择');
    if(candidates.length){
      const row=candidates[0];
      guard(row.bounds[1]>u.calibration.areas.transactionTop&&row.bounds[3]<u.calibration.areas.transactionBottom,'目标交易被标题或底部遮挡，未选择');
      u.touch(row);await u.refresh(1600);
      await u.until(()=>detail(u),'未进入本行交易详情');
      verifyPurchase(u.nodes.map(n=>n.label),f,incoming);
      return;
    }
    if(i===3||u.has('~没有找到近一年')||u.has('~没有更多'))break;
    await u.swipe(true,'流水打印');
  }
  guard(false,'前四屏未找到唯一的同商户同金额'+(incoming?'退款':'消费')+'流水，未选择其他交易');
}
async function backToList(u:SitDevice){
  guard(detail(u),'未确认本行交易详情');
  await u.tap('返回','当前状态',1200);await u.until(()=>list(u),'未返回交易记录');
}
export async function leavePurchase(u:SitDevice){
  if(detail(u))await backToList(u);
  if(list(u)){
    await u.tap('返回','流水打印',1250);await u.wait('浙商银行','更多功能');
  }
}
const purchase:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    const proof=orders.get(s);guard(proof,'未确认本条订单');
    await openRecords(s.ui,s.target);
    await receiptPage(s,proof.payment);
    s.evidence='已在本行设备流水找到唯一候选，实付金额、商户、支出方向和凭证号一致。';
  },
  async exercise(s){
    const u=s.ui,proof=orders.get(s);
    guard(proof&&detail(u),'未确认原交易与当前明细');
    if(proof.refund){
      await backToList(u);
      await leavePurchase(u);await u.front();await u.waitFront(s.target);
      u.expectHome(s.target,s.targetBalance);
      await openRecords(u,s.target);await receiptPage(s,proof.refund,true);
      s.evidence='关联退款凭证号、收入方向和金额匹配，符合原单退款比例及入账差额。';
    }else{
      await u.refresh(750);
      guard(detail(u),'交易详情刷新后页面变化');
      verifyPurchase(u.nodes.map(n=>n.label),proof.payment);
      await backToList(u);
      check(u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&matchesPurchase(n.label,proof.payment)).length===1,
        '返回交易记录后同单金额或商户不一致');
      s.evidence='详情刷新及返回列表后，商户、实付金额和交易方向一致。未发起新支付。';
    }
  }
};
export const purchaseScenarios:Record<string,Scenario>=Object.fromEntries(Object.keys(purchaseRules).map(id=>[id,purchase]));
