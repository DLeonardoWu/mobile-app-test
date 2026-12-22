import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {check,guard} from './sitDevice.ts';
import {amountOne,enterMoney,verifiedCard} from './fundsRun.ts';
import {fundScenarios} from './scenarioDraft.ts';
import {amountLayout,anonymous,draftCheck,recent} from './transferDraft.ts';
import {openCards,readOrder} from './cardOrder.ts';
import {toTopup} from './scenarioCards.ts';
import {openPassword} from './scenarioPassword.ts';
import {biometric} from './scenarioBank.ts';
import {openQuotaTab,quotas} from './walletQuota.ts';
import {gradeChoice} from './scenarioAccess.ts';

async function front(s:Session){
  const u=s.ui;
  await u.wait('更多功能','浙商银行');
  await u.front();await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
}
async function leaveCards(s:Session){
  const u=s.ui;
  await u.back('随用随充设置');await u.wait('银行卡扣款管理','银行卡管理','返回');
  if(u.has('取消','随用随充设置'))await u.tap('取消','银行卡扣款管理');
  await u.tap('返回','银行卡管理',1400);await front(s);
}
const password:Scenario={
  sensitive:['exercise'],
  async inspect(s){
    await openCards(s);
    guard(await toTopup(s)&&s.ui.has('已开启随用随充'),'未确认指定本行卡已有随用随充授权');
  },
  async exercise(s){
    await leaveCards(s);await openPassword(s);
    const u=s.ui;
    check(u.nodes.filter(n=>/^(忘记(支付)?密码|重置支付密码)[?？]?$/.test(n.label)).length===1,
      '同一钱包未确认唯一忘记或重置密码入口');
    s.evidence='本行卡随用随充已开，核实同钱包原支付密码验证和忘记密码入口。未点击找回或提交凭据。';
  }
};
const transfer=fundScenarios['CASE-121-C2C'];
const insufficient:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    if(s.id==='CASE-033'){
      await openCards(s);
      const {order}=await readOrder(s);
      guard(new Set(order.split(',')).size===2,'两张本行卡顺位不明确');
      await leaveCards(s);
    }else{
      const apps=s.ui.shell('pm','list','packages','com.czbank.mbank').trim().split(/\r?\n/);
      guard(apps.includes('package:com.czbank.mbank'),'未确认本行掌银安装包');
    }
    amountLayout(s.ui);await transfer.inspect(s);
  },
  exercise:s=>transfer.exercise(s)
};
const deposit:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    guard(s.targetBalance>=1,'缺少本行可用余额');amountLayout(s.ui);await enterMoney(s.ui,false,s.target);
  },
  async exercise(s){
    const u=s.ui,card='#deposit_ll_card_name_group';
    await u.tap(card,'转银行卡',1250);await u.wait('请选择银行卡','添加新卡');
    await u.back('请选择银行卡');await u.wait('转银行卡',card);
    check(u.focus.endsWith('DepositActivity')&&verifiedCard(u.one(card).label,s.target.fields.cardNo)&&
      u.one('#deposit_et_amount').label==='0.01'&&!u.has('请输入钱包支付密码'),'取消选卡后收款卡或草稿金额变化');
    s.evidence='存银行收款卡和一分钱草稿在取消选卡后保持不变。未提交转出或触发短信、人脸加验。';
  }
};
const bioDraft:Scenario={
  sensitive:['exercise'],
  inspect:biometric,
  async exercise(s){
    const u=s.ui;
    guard(s.targetBalance>=1,'转账余额不足一分');amountLayout(s.ui);
    await u.tap(u.has('#title_left_ly')?'#title_left_ly':'返回','生物支付',1200);
    await front(s);
    const peer=anonymous(u);
    await recent(u,peer);draftCheck(u,s.target,peer,false,s.targetBalance,'');
    await amountOne(u);draftCheck(u,s.target,peer,false,s.targetBalance,'0.01');
    s.evidence='已核实本行收款人和一分钱转钱草稿，未提交或进行生物验证。';
  }
};
const original=new WeakMap<Session,number[]>();
const upgrade:Scenario={
  async inspect(s){
    await openQuotaTab(s,'消费',false);
    const q=quotas(s.ui,'消费','info');
    guard(q.every(x=>x>0)&&q[0]<=q[1]&&q[1]<=q[2],'未能读取四类钱包限额基线');
    original.set(s,q);
    s.evidence='本行四类消费限额依次为 '+q.join(' / ')+' 元。未保存变更。';
  },
  async exercise(s){
    const u=s.ui,baseline=original.get(s);guard(baseline,'缺少升级前限额');
    await u.tap('返回','钱包限额',1300);await u.wait('更多功能','钱包升级');
    await u.tap('钱包升级','更多功能',1650);await u.wait('选择升级实名钱包类型','浙商银行');
    // 等待 WebView 的按钮和流程项全部出现，再刷新一次核对选中状态。只读，不点升级。
    await u.until(()=>u.has('升级到二类钱包','实名认证','绑定银行卡')||u.has('升级到三类钱包'),
      '升级类型的流程项未载入',5);
    await u.refresh(900);
    gradeChoice(u,false);
    await u.tap('返回','选择升级实名钱包类型',1350);await u.wait('更多功能','浙商银行');
    await openQuotaTab(s,'消费',false);
    check(quotas(u,'消费','info').every((v,i)=>v===baseline[i]),'取消升级后原额度改变');
    s.evidence='升级到二类需实名和绑卡。取消后消费单笔、日累计和年累计设置不变。未核实升级后默认值。';
  }
};
export const prepayScenarios:Record<string,Scenario>={
  'CASE-029':password,'CASE-033':insufficient,'CASE-045':upgrade,'CASE-113':deposit,'CASE-118':insufficient,'CASE-139':bioDraft
};
