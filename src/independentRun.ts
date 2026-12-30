import {resetLogin} from './loginReset.ts';
import {guard,check,SitDevice,masked,cents,SitStop} from './sitDevice.ts';
import type {Session} from './sitRun.ts';
import {billingItems,independentCase} from './independentPlan.ts';
import {nameAccount} from './sitPlan.ts';
import {notificationOwner} from './notifications.ts';
import {orderOwner} from './cardOrder.ts';
import {accountScenarios} from './scenarioAccount.ts';
import {limitScenarios,leaveLimit} from './scenarioLimits.ts';
import {bankScenarios} from './scenarioBank.ts';
import {cardScenarios} from './scenarioCards.ts';
import {passwordScenarios} from './scenarioPassword.ts';
import {quickScenarios,leaveQuick} from './scenarioQuick.ts';
import {trialAccount,trialSwitch} from './b12Live.ts';
import {redScenarios,leaveRed} from './scenarioRed.ts';
import {accessScenarios,queryIdentityMarker,nfcQueryGuide} from './scenarioAccess.ts';
import {billingScenarios,leaveBilling} from './scenarioBilling.ts';
import {prepareSigning,signingScenarios} from './scenarioSigning.ts';
import {prepayScenarios} from './scenarioPrepay.ts';
import {purchaseScenarios,preparePurchase,leavePurchase} from './scenarioPurchase.ts';
import {statusScenarios,leaveStatus} from './scenarioStatus.ts';
import {postStateScenarios} from './scenarioPostState.ts';
import {eventScenarios,prepareEvent,leaveEvent} from './scenarioEvent.ts';
import {movementScenarios,prepareMovement} from './scenarioMovement.ts';
import {serviceScenarios,inspectSignedWallet,returnToSignedWallet} from './scenarioServices.ts';
import {mobileQuery} from './phoneReceipt.ts';
import {fundScenarios} from './scenarioDraft.ts';
import {recipientUnavailable,recordsWithoutToolbar} from './fundsRun.ts';

export type Scenario={
  inspect:(s:Session)=>Promise<void>;
  exercise:(s:Session)=>Promise<void>;
  submit?:(s:Session)=>Promise<void>;
  sensitive?:('inspect'|'exercise')[];
};
// 分组同时用于执行分派和面板源码定位，避免另维护一份用例编号表。
export const scenarioModules:Record<string,Record<string,Scenario>>={
  scenarioEvent:eventScenarios,scenarioMovement:movementScenarios,scenarioPostState:postStateScenarios,scenarioStatus:statusScenarios,
  scenarioPrepay:prepayScenarios,scenarioSigning:signingScenarios,scenarioPurchase:purchaseScenarios,scenarioAccount:accountScenarios,
  scenarioLimits:limitScenarios,scenarioBank:bankScenarios,scenarioCards:cardScenarios,scenarioPassword:passwordScenarios,
  scenarioServices:serviceScenarios,scenarioBilling:billingScenarios,scenarioQuick:quickScenarios,scenarioRed:redScenarios,
  scenarioAccess:accessScenarios,scenarioDraft:fundScenarios
};
export const scenarios:Record<string,Scenario>=Object.assign({},...Object.values(scenarioModules));
function owner(s:Session) {
  const actor=independentCase(s.id)?.actor;
  if(actor==='current')return s.origin;
  if(actor==='real')return s.origin.fields.walletLevel==='二类'?s.origin:notificationOwner(s.ui);
  if(actor==='single')return notificationOwner(s.ui);
  if(actor==='double')return orderOwner(s.ui);
  const list=s.ui.accounts.filter(a=>actor==='anonymous'?a.id===nameAccount&&a.fields.walletLevel==='四类'&&
    a.fields.walletState==='正常':actor==='foreign'&&a.fields.walletRegion==='境外');
  guard(list.length===1,actor==='foreign'?'未登记唯一可核实的浙商银行境外钱包，未使用境内钱包替代':'缺少已核实的专用匿名钱包');
  return list[0];
}
async function prepare(s:Session) {
  const u=s.ui;
  if(['CASE-141','CASE-150','CASE-151'].includes(s.id)){
    guard(s.origin===trialAccount(u,'6848'),'请从本轮实名钱包 6848 开始');
    if(s.id==='CASE-151')await trialSwitch(s,trialAccount(u,'5486'));
    s.evidence='已核实浙商银行'+s.target.fields.walletLevel+'钱包 '+s.target.fields.walletId.slice(-4)+'，余额 '+(s.targetBalance/100).toFixed(2)+' 元。';
    return;
  }
  if(s.id==='CASE-195')guard(s.origin===trialAccount(u,'6848')&&s.origin.fields.walletLevel==='二类','仅允许当前已登录的专用实名钱包 6848 查询，未切换其他账号');
  const target=owner(s);
  if(Object.hasOwn(billingItems,s.id))guard(s.origin===target,'请从已登录的浙商银行二类钱包开始缴费检查');
  const balance=independentCase(s.id)?.actor==='current'?s.originBalance:
    target.fields.walletLevel==='四类'&&target.id===nameAccount?0:cents(target.fields.balance);
  if(s.origin!==target){
    u.loginReady(s.origin);u.loginReady(target);
    s.journal.begin(s.runId,s.id,'SWITCH');
    s.target=target;s.targetBalance=balance;
    await u.logout(s.origin);await u.login(target);
  }
  u.expectHome(target,balance);
  guard(target.fields.bank==='浙商银行'&&u.accounts.filter(a=>a.fields.phone===target.fields.phone).length===1,
    '本行钱包或所属账号不唯一');
  if(Object.hasOwn(eventScenarios,s.id))return prepareEvent(s);
  if(Object.hasOwn(movementScenarios,s.id))return prepareMovement(s);
  if(Object.hasOwn(signingScenarios,s.id))return prepareSigning(s);
  if(Object.hasOwn(purchaseScenarios,s.id))return preparePurchase(s);
  s.evidence='已核对本行'+target.fields.walletLevel+'钱包、编号及余额。';
}
const safeBack=[
  '查询须知','创建数字身份','调整免密限额','小额免密服务协议','选择钱包进行设置','默认收款钱包设置','手机号收款设置','允许手机号收款','支付设置',
  '消费红包记录','消费红包','我的卡片','元管家','查询权益','卡片详情','退卡申请','快付交易记录','钱包快付服务协议','钱包快付管理',
  '找回登录密码','修改登录密码','设置登录密码','重置登录密码','更多设置','退出登录','账号与安全','修改手机号','登录账号','用户保护中心','账号/钱包挂失','选择挂失方式','钱包挂失',
  '钱包管理','注销钱包','修改支付密码','支付密码管理','忘记支付密码','验证实名信息','重置支付密码','请输入原支付密码',
  '银行卡管理','银行卡扣款管理','随用随充设置','绑定银行卡','移除银行卡','免输卡号，快捷绑卡','交易详情','流水打印','问题反馈',
  '转银行卡','请选择银行卡','选择银行卡','~选择扣款卡','#recharge_confirm_amount','#recharge_input_edit','充钱包','手机号转钱','收款钱包','添加新卡','绑定本人银行卡','钱包升级','升级钱包',
  '~新支付密码','~设置支付密码','~验证码','请输入钱包支付密码','输入钱包支付密码','请输入验证码','短信验证','验证身份','验证并升级钱包','身份验证',
];
export async function returnFromScenario(s:Session) {
  const u=s.ui;
  for(let i=0;i<10;i++){
    if((s.id==='CASE-043'||Object.hasOwn(limitScenarios,s.id))&&await leaveLimit(s))continue;
    if(Object.hasOwn(quickScenarios,s.id)&&await leaveQuick(u))continue;
    if(Object.hasOwn(redScenarios,s.id)&&await leaveRed(u))continue;
    if(u.has('更多功能','#main_back_bottom_tv_return_front')){await u.front();continue;}
    if(u.has('#ll_pay_and_collect','#main_front_ll_org_info')&&u.focus.endsWith('MainActivity')){
      await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);return;
    }
    if(u.focus.endsWith('MainActivity')&&u.has('#nav_home_item','#nav_service_item','消费红包','元管家')){
      await u.tap('#nav_home_item','#nav_service_item',1450);continue;
    }
    if(s.id==='CASE-045'&&u.focus.endsWith('H5Activity')&&u.has('钱包限额','调整消费限额','返回')){
      await u.tap('返回','钱包限额',1350);continue;
    }
    if((s.id==='CASE-042'||s.id==='CASE-044'||s.id==='CASE-045')&&u.focus.endsWith('H5Activity')){
      if(u.has('当前为四类匿名钱包','完成','关闭')){
        await u.tap('完成','当前为四类匿名钱包',1200);continue;
      }
      if(u.has('选择升级实名钱包类型','浙商银行','返回')){
        if(s.id==='CASE-042'&&u.has('升级到三类钱包','二类钱包')){
          await u.tap('二类钱包','选择升级实名钱包类型',1200);
          await u.wait('升级到二类钱包','实名认证','绑定银行卡');
        }
        await u.tap('返回','选择升级实名钱包类型',1350);
        await u.wait('更多功能','浙商银行');continue;
      }
    }
    if(u.focus.endsWith('VerificationBioGuideActivity')&&u.has('#title_left_ly','指纹支付','生物支付')){
      await u.tap('#title_left_ly','生物支付',1200);continue;
    }
    if(u.has('#title_left_ly','返回')&&(
      s.id==='CASE-334'&&u.focus.endsWith('RiskLimitAppealMainActivity')&&u.has('风险管控申诉')||
      u.focus.endsWith('UserProtectCenterActivity')&&u.has('用户保护中心','账号/钱包挂失'))){
      await u.tap('#title_left_ly','返回',1250);continue;
    }
    if((s.id==='CASE-082'||s.id==='CASE-190'||s.id==='CASE-222')&&u.focus.endsWith('DcepWebActivity')&&u.has('#title_left_ly','#web_view')){
      await u.back('#title_left_ly');continue;
    }
    if(s.id==='CASE-082'&&u.focus.endsWith('SubwalletManageActivity')&&u.has('服务协议','取消','#bottom_list_item_tv_content')){
      await u.tap('取消','服务协议');continue;
    }
    if(s.id==='CASE-082'&&s.target.fields.quickPayMerchant&&u.has(s.target.fields.quickPayMerchant,'#title_left_ly')&&
      (u.focus.endsWith('SubwalletManageActivity')&&u.has('钱包快付服务协议')||
       u.focus.endsWith('ChooseManagementWalletActivity')&&u.has('开通更多'))){
      await u.back('#title_left_ly');continue;
    }
    if(s.id==='CASE-321'&&u.focus.endsWith('H5Activity')&&u.has('交易记录','返回')&&u.all('返回').length===1){
      await u.tap('返回','交易记录',1300);continue;
    }
    if(u.focus.endsWith('SubWalletManagerHomeActivity')){
      u.input('keyevent','KEYCODE_BACK');await u.refresh(1550);await u.wait('更多功能','浙商银行');continue;
    }
    if(u.has('软钱包','#nav_home_item')){
      if(!u.has('#tv_me_phone'))await u.swipe(false,'软钱包');
      guard(u.one('#tv_me_phone').label===masked(s.target.fields.phone),'离开我的页面前手机号不符');
      await u.fromMy();continue;
    }
    if(u.focus.endsWith('H5Activity')&&u.has('钱包管理','关闭','钱包名称')){
      await u.tap('关闭','钱包管理');continue;
    }
    if(u.focus.endsWith('WalletOverallActivity')&&u.has('#iv_overall_back','软钱包')){
      await u.tap('#iv_overall_back','软钱包');continue;
    }
    if(u.focus.endsWith('RechargeWalletActivity')&&u.has('绑卡升级为二类钱包','取消')){
      await u.tap('取消','绑卡升级为二类钱包',1200);continue;
    }
    if(u.focus.endsWith('DepositActivity')&&u.has('~需要升级钱包并绑定银行卡','取消','去升级')){
      await u.tap('取消','去升级',1250);continue;
    }
    if(u.has('取消')&&['继续修改','取消绑定','确认移除','同意并继续','选择绑卡方式','仍要注销'].some(k=>u.has(k))){
      await u.tap('取消','取消');continue;
    }
    if(s.id==='CASE-073'&&u.focus.endsWith('H5Activity')&&
      u.has('验证并升级钱包','同意并升级','~钱包将升级为二类钱包','关闭')){
      await u.tap('关闭','验证并升级钱包',1800);
      guard(!u.has('同意并升级'),'升级提示仍在，停止退出，不同意升级');continue;
    }
    if(u.focus.endsWith('VerifyWalletActivity')&&u.has('取消')&&
      (u.has('验证并升级钱包','同意并升级')||u.has('选择验证方式','实名认证','支付密码'))){
      await u.tap('取消','取消',1300);continue;
    }
    if((u.focus.endsWith('VerifyWalletActivity')||u.focus.endsWith('VerifyPwdActivity'))&&
      u.has('找回登录密码','#title_left_ly')&&(u.has('选择可验证的钱包')||u.has('输入钱包支付密码'))){
      await u.tap('#title_left_ly','找回登录密码',1300);continue;
    }
    if((s.id==='CASE-002'||s.id==='CASE-003')&&!s.changed&&u.focus.endsWith('SetPwdActivity')&&
      u.has('设置新登录密码','#user_activity_set_pwd_iv_back','确认密码')&&!u.has('注册须知')){
      await u.tap('#user_activity_set_pwd_iv_back','设置新登录密码',1200);continue;
    }
    if(u.focus.endsWith('VerifyCodeActivity')&&u.has('找回登录密码','#title_left_ly')){
      await u.tap('#title_left_ly','找回登录密码',1200);continue;
    }
    if(u.focus.endsWith('VerifyUserPwdActivity')&&u.has('修改登录密码','#title_left_ly')){
      await u.tap('#title_left_ly','修改登录密码',1350);continue;
    }
    if(u.has('添加附言','#tv_transfer_money_add_postscript_confirm','#et_transfer_money_postscript')){
      await u.back('添加附言');continue;
    }
    if(u.focus.endsWith('TransferEnterAmountActivity')&&u.has('收款钱包','立即转钱','#title_left_ly')){
      await u.tap('#title_left_ly','收款钱包',1350);continue;
    }
    if(['CASE-035','CASE-036','CASE-123','CASE-133'].includes(s.id)&&recipientUnavailable(u)){
      await u.tap('#commonview_notice_cancel_no_title','#commonview_notice_content_no_title',1200);
      await u.wait('手机号转钱','钱包编号转钱','#iv_transfer_money_account_back');continue;
    }
    if(u.focus.endsWith('TransferMoneyActivity')&&u.has('手机号转钱','钱包编号转钱','#iv_transfer_money_account_back')){
      await u.tap('#iv_transfer_money_account_back','手机号转钱',1400);continue;
    }
    if(u.focus.endsWith('TransferMoneyActivity')&&!u.nodes.length&&i<3){await u.refresh(1000);continue;}
    if(s.id==='CASE-093'&&u.focus.endsWith('H5Activity')&&u.has('~您的反馈已提交成功','~头像活动中心','我知道了','去查看')){
      await u.tap('我知道了','~您的反馈已提交成功',1350);
      await u.until(()=>!u.has('~您的反馈已提交成功'),'反馈已提交，回执弹窗未关闭');
      continue;
    }
    if(s.id==='CASE-093'&&u.focus.endsWith('H5Activity')&&u.has('帮助与反馈','使用教程','常见问题','返回')){
      s.captureCheckpoint('提交反馈后查看帮助与常见问题');
      await u.tap('返回','帮助与反馈',1350);continue;
    }
    if(s.id==='CASE-093'&&recordsWithoutToolbar(u)){await u.back('交易记录');continue;}
    if(s.id==='CASE-195'&&nfcQueryGuide(u)){
      await u.tap('#nfc_display_back','验证身份证',1350);continue;
    }
    if(s.id==='CASE-195'&&u.has('返回')&&u.all('返回').length===1){
      const verify=queryIdentityMarker(u)??(u.has('停用钱包')?'停用钱包':undefined);
      if(verify&&!u.has('查询须知')&&u.focus.endsWith('H5Activity')){await u.tap('返回',verify,1250);continue;}
    }
    const marker=safeBack.find(key=>u.has(key));
    guard(marker,'没有确认已知退出路径，已保留现场');
    if(u.has('调整免密限额','关闭'))await u.tap('关闭','调整免密限额');
    else if(u.has('返回')&&u.focus.endsWith('H5Activity')&&u.all('返回').length===1)await u.tap('返回',marker,1100);
    else await u.back(marker);
  }
  throw new SitStop('未能验证退出后的原钱包',false);
}
export async function runIndependent(s:Session) {
  const task=scenarios[s.id];
  guard(task,'未登记场景动作');
  if(s.id==='CASE-123'){
    await mobileQuery(s,owner(s),()=>exercise(s,task),()=>returnFromScenario(s));return;
  }
  await s.stage('owner',()=>prepare(s));
  if(s.id==='CASE-002'||s.id==='CASE-003'){
    try{await resetLogin(s,task);}
    finally{
      if(!s.changed)await s.stage('leave',async()=>{
        await returnFromScenario(s);s.ui.expectHome(s.target,s.targetBalance);
      });
    }
    return;
  }
  await exercise(s,task);
}
async function exercise(s:Session,task:Scenario) {
  try{
    await s.stage('inspect',()=>task.inspect(s),task.sensitive?.includes('inspect'));
    if(s.id==='CASE-082')await inspectSignedWallet(s);
    try{
      await s.stage('exercise',async()=>{
        await task.exercise(s);
      },task.sensitive?.includes('exercise'));
      if(task.submit)await s.stage('submit',()=>task.submit!(s));
    }finally{
      if(s.id==='CASE-082'&&s.ui.focus.endsWith('DcepWebActivity')&&s.ui.has('#title_left_ly','#web_view'))
        await s.stage('detail-return',()=>returnToSignedWallet(s));
    }
  }finally{
    await s.stage('leave',async()=>{
      await s.ui.refresh(0);
      if(Object.hasOwn(movementScenarios,s.id)||Object.hasOwn(purchaseScenarios,s.id)||Object.hasOwn(signingScenarios,s.id))await leavePurchase(s.ui);
      if(Object.hasOwn(eventScenarios,s.id))await leaveEvent(s);
      if(Object.hasOwn(statusScenarios,s.id))await leaveStatus(s);
      if(Object.hasOwn(billingScenarios,s.id))await leaveBilling(s);
      await returnFromScenario(s);
      check(s.ui.balance()===s.targetBalance,'业务检查后钱包余额不一致');
      s.evidence='本次钱包身份及余额未变，未提交资金、凭据变更或挂失注销。';
    });
  }
}
