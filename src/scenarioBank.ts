import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {guard,check,walletMatches} from './sitDevice.ts';
import {openCards,readOrder,repeatOrder} from './cardOrder.ts';
import {bioGuide} from './scenarioAccess.ts';
import {registeredCard} from './scenarioCards.ts';
import {fundScenarios} from './scenarioDraft.ts';
import {enterMoney} from './fundsRun.ts';
import {amountLayout} from './transferDraft.ts';

const ranking=new WeakMap<Session,{pair:string;order:string}>();
const polling:Scenario={
  async inspect(s){
    await openCards(s);
    const first=await readOrder(s);
    ranking.set(s,first);
    s.evidence='两张本行已绑卡均已开启随用随充，测试库记录的卡排在第'+
      (first.order.split(',')[0]===s.target.fields.cardNo.slice(-4)?'一':'二')+'位。';
  },
  async exercise(s){
    const first=ranking.get(s);
    guard(first,'原始卡序未确认');
    const again=await repeatOrder(s,first.pair);
    check(again===first.order&&again.split(',')[1]!==again.split(',')[0],'重进后扣款顺序或第二顺位不一致');
    s.evidence='重进后两卡顺序与两项授权未变，已核实第二顺位。未验证第一张卡余额不足后是否轮询扣款。';
  }
};
export async function biometric(s:Session){
  const u=s.ui;
  guard(s.id!=='CASE-107'||s.targetBalance>=1,'当前本行转出钱包余额不足一分');
  await u.openBack(s.target);
  await u.tap('生物支付','更多功能',1440);
  await u.until(()=>u.has('生物支付','指纹支付')||u.has('~关闭指纹支付'),'未加载生物支付状态');
  const active=u.has('~关闭指纹支付');
  if(active)guard(u.has('生物支付','返回')&&u.all('~关闭指纹支付').length===1,'未确认指纹支付已开启');
  else bioGuide(u);
  s.evidence='从本行卡背进入生物支付，当前指纹支付'+(active?'已开启':'未开通')+'。未改变授权。';
}
const money:Scenario={
  inspect:biometric,
  async exercise(s){
    const u=s.ui,charge=s.id==='CASE-096';
    if(u.has('#title_left_ly'))await u.tap('#title_left_ly','生物支付',1250);
    else await u.tap('返回','生物支付',1250);
    await u.wait('更多功能','浙商银行');
    guard(u.one('#main_back_iv_top_logo').label==='浙商银行'&&u.all('~钱包编号').some(n=>walletMatches(s.target.fields.walletId,n.label)),
      '离开生物支付页后本行钱包不一致');
    await u.front();await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
    amountLayout(u);
    await enterMoney(u,charge,s.target);
    if(charge){
      await u.tap('#recharge_confirm_iv_close','#recharge_confirm_amount',1290);
      await u.wait('充钱包','#recharge_input_edit');
      check(u.one('#recharge_input_edit').label==='0.01'&&u.one('#recharge_footer').label==='浙商银行','取消后充值草稿变化');
      s.evidence='充值确认页金额与本行储蓄卡尾号正确，取消后仍是 0.01 元，未确认支付。';
    }else{
      guard(!u.has('#deposit_pwd_view_input')&&!u.has('请输入钱包支付密码'),'不应进入转出验证页');
      s.evidence='转银行卡草稿为 0.01 元，收款机构和储蓄卡尾号与登记一致，未确认转出。';
    }
  }
};
const shortage:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    const u=s.ui;
    await openCards(s);registeredCard(s);
    guard(!u.has('~登记卡'),'当前存在登记卡，不能用作唯一已绑卡测试');
    await u.tap('返回','银行卡扣款管理',1400);await u.front();
    await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
    await fundScenarios['CASE-121-C2C'].inspect(s);
  },
  async exercise(s){await fundScenarios['CASE-121-C2C'].exercise(s);}
};
export const bankScenarios:Record<string,Scenario>={
  'CASE-032':polling,'CASE-096':money,'CASE-107':money,'CASE-117':shortage
};
