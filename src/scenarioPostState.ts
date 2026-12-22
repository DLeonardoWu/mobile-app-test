import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {guard,check,cents} from './sitDevice.ts';
import {openCards} from './cardOrder.ts';
import {openQuotaTab} from './walletQuota.ts';
import {registeredCard} from './scenarioCards.ts';
import {validateUpgrade} from './scenarioLimits.ts';
import {fundScenarios} from './scenarioDraft.ts';
import {verifiedCard} from './fundsRun.ts';

const walletName=new WeakMap<Session,string>();
const shown:Scenario={
  sensitive:['inspect'],
  async inspect(s){
    const u=s.ui,id=s.target.fields.walletId;
    await u.my(s.target);
    guard(u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1','需要原账号唯一软钱包');
    await u.tap('#cl_me_wallet_manager','软钱包',1450);
    await u.wait('已在首页展示','#tv_overall_content','#tv_overall_nick');
    const row=u.one('#tv_overall_content'),name=u.one('#tv_overall_nick').label;
    guard(u.focus.endsWith('WalletOverallActivity')&&!u.has('已挂失')&&row.label.startsWith('浙商银行')&&
      row.label.replace(/\D/g,'')===id.slice(0,4)+id.slice(-4)&&row.bounds[1]>=u.one('已在首页展示').bounds[1]&&name,
      '未核实原钱包位于已展示分组及其编号和名称');
    walletName.set(s,name);
  },
  async exercise(s){
    const u=s.ui,name=walletName.get(s);guard(name,'缺少列表钱包名称');
    await u.tap('#iv_overall_back','已在首页展示',1200);await u.wait('软钱包','#tv_me_phone');
    await u.fromMy();u.expectHome(s.target,s.targetBalance);
    check(u.nodes.some(n=>n.label===name)&&u.balance()===cents(s.target.fields.balance),'列表钱包名称或登记余额与首页不一致');
    s.evidence='本行软钱包已在首页展示，列表和首页的名称与编号匹配，余额与登记相符。未核实柜面开户记录。';
  }
};
async function bound(s:Session){
  const u=s.ui;await openCards(s);registeredCard(s);
  guard(!u.has('~登记卡'),'不能将登记卡当作已绑定银行卡');
}
async function leaveList(s:Session){
  const u=s.ui;await u.tap('返回','银行卡管理',1350);await u.wait('更多功能','浙商银行');
}
const grade:Scenario={
  sensitive:['inspect'],
  inspect:bound,
  async exercise(s){
    const u=s.ui;await leaveList(s);await openQuotaTab(s,'消费',false);
    await u.wait('~当前钱包为二类钱包','提升限额','钱包限额');
    await u.tap('提升限额','钱包限额',1500);await u.wait('当前等级：二类钱包','服务提示');
    validateUpgrade(u);
    s.evidence='本行卡已绑定。钱包限额与升级说明均明确为当前二类，未进行三升二或验证异号场景。';
  }
};
const card:Scenario={
  sensitive:['inspect','exercise'],
  inspect:bound,
  async exercise(s){
    const u=s.ui;await leaveList(s);
    await u.front();await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
    await fundScenarios['CASE-111'].inspect(s);
    await u.back('请选择银行卡');await u.wait('转银行卡','#deposit_ll_card_name_group');
    check(verifiedCard(u.one('#deposit_ll_card_name_group').label,s.target.fields.cardNo)&&!u.one('#deposit_et_amount').label,
      '打开并取消收款卡选择后卡片或初始金额变化');
    s.evidence='已核对本行储蓄卡及收款卡选择器返回状态。未操作绑卡，未提交转出。';
  }
};
export const postStateScenarios:Record<string,Scenario>={'CASE-014':shown,'CASE-043':grade,'CASE-055':card};
