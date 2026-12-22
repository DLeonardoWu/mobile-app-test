import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';
import {check,guard} from './sitDevice.ts';
import {listData,type DataItem} from './data.ts';
import {sitApp} from './sitPlan.ts';
import {quickTransaction,signingProof,signingRules} from './signingProof.ts';
import {quickListEmpty} from './walletLifecycle.ts';
import {openRecords} from './fundsRun.ts';
import {receiptPage} from './scenarioPurchase.ts';

const manager='SubWalletManagerHomeActivity',title='钱包快付管理';
const proofs=new WeakMap<Session,DataItem['fields']>();
export function prepareSigning(s:Session){
  const result=signingProof(s.id,listData({app:sitApp,env:'sit'}),s.target.id);
  guard(result.proof,result.message);
  proofs.set(s,result.proof);
  s.evidence='快付双方凭证及在用本行钱包相符，待检查设备当前状态。';
}
async function openManager(s:Session){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);
  await u.openBack(s.target);await u.tap(title,'浙商银行',1650);
  if(u.has('一键开通钱包快付','不同意'))await u.tap('不同意','一键开通钱包快付',1300);
  guard(u.focus.endsWith(manager),'未进入本行快付管理');
}
async function closeManager(s:Session){
  const u=s.ui;
  guard(u.focus.endsWith(manager),'快付页面已变化，保留现场');
  u.input('keyevent','KEYCODE_BACK');await u.refresh(1350);
  await u.wait('浙商银行','更多功能');
  await u.front();await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
}
export function signedName(s:Session,name:string){
  const u=s.ui;
  guard(u.focus.endsWith(manager)&&u.has('已开通')&&!u.has('暂无'),'没有已签约商户列表，未选择可开通商户');
  const start=u.one('已开通').bounds[3];
  const end=Math.min(u.view.height,...u.all('可开通').filter(n=>n.bounds[1]>=start).map(n=>n.bounds[1]));
  const hits=u.all(name);
  guard(hits.length===1&&hits[0].label===name&&hits[0].bounds[1]>=start&&hits[0].bounds[3]<=end&&
    hits[0].attrs.clickable==='true','已签约商户行无法唯一确认，未使用推荐列表');
}
async function verifyList(s:Session){
  const u=s.ui,w=proofs.get(s);
  guard(w&&u.focus.endsWith(manager),'未核实本条快付商户和快付管理页');
  if(s.id==='CASE-220'||s.id==='CASE-197'){
    guard(quickListEmpty(u),'解绑后非空列表无法排除分页遗漏，需可确认已清空的专用钱包');
    check(!u.has(w.merchant),'快付解绑后仍有同名商户，请核实签约状态');
    return;
  }
  await u.until(()=>u.has('已开通'),'未读到已签约商户列表，未选择推荐项');
  signedName(s,w.merchant);
  if(s.id==='CASE-218')signedName(s,w.secondMerchant);
}
const signing:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    await openManager(s);await verifyList(s);
    s.evidence=(s.id==='CASE-220'||s.id==='CASE-197')?'双方解绑凭证对应本行钱包，已开通列表为空。':'已按本条快付业务凭证核实签约商户。';
  },
  async exercise(s){
    const w=proofs.get(s);guard(w,'缺少快付凭证');
    await closeManager(s);
    if(quickTransaction(s.id)){
      await openRecords(s.ui,s.target);await receiptPage(s,w,s.id==='CASE-224');
      s.evidence='已核实同笔快付流水的凭证号、方向、金额和交易状态。';
    }else{
      await openManager(s);await verifyList(s);
      s.evidence='重新进入管理页，签约状态与双方凭证相符。限额和权限只核对已登记的双方字段。';
    }
  }
};
export const signingScenarios:Record<string,Scenario>=Object.fromEntries(Object.keys(signingRules).map(id=>[id,signing]));
