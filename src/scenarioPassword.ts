import {identityForm} from './sitIdentityInput.ts';
import {sleep} from './executor.ts';
import {check,guard,masked} from './sitDevice.ts';
import {loadConventions} from './data.ts';
import {nameAccount} from './sitPlan.ts';
import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';

export function originalPinScreen(s:Session) {
  const u=s.ui,f=s.target.fields;
  guard(u.has('修改支付密码','请输入原支付密码')&&!u.has('立即转钱')&&!u.has('确认付款'),
    '没有确认原支付密码验证业务');
  const numbers=u.nodes.filter(n=>n.label.includes('支付密码')&&n.label.includes('('));
  guard(numbers.length===1&&numbers[0].label.replace(/\s/g,'').includes('('+f.phone.slice(-4)+')'),
    '钱包支付密码修改对象不匹配');
  return numbers[0];
}
export async function openPassword(s:Session){
  const u=s.ui;
  const f=s.target.fields;
  guard(u.uniqueWallet().id===s.target.id,'首页不是本次付款钱包');
  // 专用号只有一张卡。按首页向左划过最右一张卡，禁止降级到卡背入口。
  const {width,height}=u.view;
  u.input('swipe',...[width*.8,height*.34,width*.18,height*.34,415].map(n=>String(Math.round(n))));
  await u.refresh(1250);
  await u.wait('软钱包','已在首页展示','#tv_overall_nick','#tv_overall_content');
  const row=u.one('#tv_overall_content').label.replace(/\s/g,'');
  guard(u.focus.endsWith('WalletOverallActivity')&&row==='浙商银行'+f.walletId.slice(0,4)+'****'+f.walletId.slice(-4)
    &&!u.has('已挂失'),'最右侧软钱包列表未唯一匹配本次浙商钱包');
  s.captureCheckpoint('首页划过最右卡进入软钱包，核实机构和编号');
  await u.tap('#tv_overall_nick','已在首页展示',1600);
  await u.wait('钱包管理','钱包名称','关闭');
  const number=f.walletId.slice(0,4)+'4个星号'+f.walletId.slice(-4);
  guard(u.focus.endsWith('H5Activity')&&u.nodes.filter(n=>n.label.replace(/[,，\s]/g,'').endsWith('浙商银行'+number)).length===1,
    '钱包管理页未匹配本次钱包编号');
  s.captureCheckpoint('钱包管理页已匹配本次浙商钱包');
  if(!u.has('支付密码'))await u.swipe(true,'钱包管理');
  await u.wait('支付密码','钱包管理','钱包名称');
  s.captureCheckpoint('钱包管理中的支付密码入口');
  await u.tap('支付密码','钱包管理',1400);await u.wait('修改支付密码','请输入原支付密码');
  originalPinScreen(s);
  s.captureCheckpoint('原支付密码验证页');
}
export function newPaymentPinPage(labels:string[],focus:string){
  // 开户也会显示“请设置6位支付密码”。只接受从原密码验证进入的设置页。
  if(!focus.endsWith('.setting.activity.SetPwdActivity'))return false;
  const text=labels.map(v=>v.replace(/\s/g,''));
  if(text.some(v=>/原支付密码|旧支付密码|登录密码|重新输入|再次输入|确认(?:6位|新)?支付密码|重试|有误|不正确|错误|失败|已锁|剩余.*次|当前输入[1-6]位/.test(v)))return false;
  return text.some(v=>v==='请设置6位支付密码'||/^(?:请)?(?:设置|输入)?新(?:的)?(?:6位|六位)?(?:钱包)?支付密码[：:]?$/.test(v));
}
export async function openRecovery(s:Session){
  const u=s.ui;
  await u.my(s.target);
  await u.swipe(true,'软钱包');
  await u.tap('更多设置','软钱包',1400);await u.wait('账号与安全','退出登录');
  await u.tap('账号与安全','退出登录',1400);await u.wait('账号与安全','~登录密码','~登录账号');
  guard(u.one('~登录账号').label.replace(/\s/g,'').includes(masked(s.target.fields.phone)),
    '登录账号与当前钱包不匹配');
  await u.tap('~登录密码','账号与安全',1400);
  await u.wait('修改登录密码','请输入旧登录密码','忘记密码');
  guard(u.focus.endsWith('VerifyUserPwdActivity')&&
    u.one('#verification_activity_user_pwd_tv_hint').label.includes(masked(s.target.fields.phone))&&
    u.one('#verification_activity_user_pwd_et_pwd').label==='请输入登录密码'&&
    u.one('#verification_activity_user_pwd_reset_pwd').label==='忘记密码','旧密码框或找回对象不符');
  await u.tap('#verification_activity_user_pwd_reset_pwd','请输入旧登录密码',1500);
  await u.wait('找回登录密码','请输入验证码');
  await u.waitSmsReady(s.target.fields.phone);
}
export async function recoverCode(s:Session){
  const u=s.ui,code=loadConventions().smsCode;
  guard(u.focus.endsWith('VerifyCodeActivity')&&u.has('找回登录密码','请输入验证码')&&
    u.one('#tv_send_vcode').label.endsWith(masked(s.target.fields.phone))&&!u.one('#verify_input').label&&
    /^[1-9]\d*秒后重发验证码$/.test(u.one('#tv_notice').label.replace(/\s/g,''))&&/^\d{6}$/.test(code),
    '未确认同号找回登录密码、空验证码框和有效倒计时，禁止输入');
  u.touch(u.one('#verify_input'));await sleep(450);
  for(const digit of code){u.input('text',digit);await sleep(145);}
  await u.refresh(2100);
}
export function realRecoveryPage(u:Session['ui']){
  const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
  guard(u.focus.endsWith('H5Activity')&&u.has('验证实名信息','输入本人身份证信息','身份证号码','姓名','继续','返回')
    &&fields.length===2&&fields.every(n=>!n.label),'未确认本人证件空表单，未继续');
}
const realReset:Scenario={
  sensitive:['inspect','exercise'],inspect:openRecovery,
  async exercise(s){
    await recoverCode(s);
    await s.ui.until(()=>s.ui.has('验证实名信息','输入本人身份证信息'),'短信验证后未进入实名核身页，未重复提交',5);
    realRecoveryPage(s.ui);
    await identityForm(s,'验证实名信息');
  }
};
export function recoveryWallet(s:Session){
  const u=s.ui,phone=s.target.fields.phone;
  guard(s.target.id===nameAccount&&s.targetBalance===0&&s.target.fields.walletLevel==='四类'&&
    u.focus.endsWith('VerifyWalletActivity')&&u.has('找回登录密码','选择可验证的钱包')&&
    u.all('#user_item_verify_wallet_cl').length===1&&u.one('#user_item_verify_wallet_iv_select').label==='已选中',
    '找回登录密码的专用匿名钱包不唯一或未选中');
  const row=u.one('#user_item_verify_wallet_tv_wallet_inst').label;
  const name=u.one('#user_item_verify_wallet_tv_wallet_name').label;
  guard(row.startsWith('浙商银行')&&row.replace(/\D/g,'')===phone.slice(0,3)+phone.slice(-4)&&
    /^SIT[A-Z0-9]{1,7}$/.test(name)&&u.one('#common_view_layout_action_btn_tv').label==='验证“'+name+'”',
    '找回密码的钱包名、银行或手机号不符');
  return name;
}
export function recoveryPin(s:Session,name:string){
  const u=s.ui;
  guard(u.focus.endsWith('VerifyPwdActivity')&&u.has('找回登录密码','输入钱包支付密码')&&
    u.one('#tv_secondary').label===name+'('+s.target.fields.phone.slice(-4)+')支付密码'&&
    !u.has('确认付款')&&!u.has('立即转钱'),'找回登录密码的验证对象或页面不符');
  const box=u.one('#payPwdView');
  check(box.attrs.enabled==='true'&&box.attrs.text===''&&box.label==='密码输入栏','验证框不是可用的空支付密码框');
}
const anonymousReset:Scenario={
  sensitive:['inspect','exercise'],inspect:openRecovery,
  async exercise(s){
    const u=s.ui;
    await recoverCode(s);
    await u.until(()=>u.has('选择可验证的钱包'),'未到匿名钱包选择页，不重复提交验证码',5);
    const name=recoveryWallet(s);
    s.captureCheckpoint('选择可验证的钱包');
    await u.tap('#user_activity_verify_wallet_btn','选择可验证的钱包',1400);
    await u.wait('选择验证方式','实名认证','支付密码','取消');
    guard(u.focus.endsWith('VerifyWalletActivity')&&u.all('#common_view_dialog_fragment_bottom_list_item_tv').length===2,
      '验证方式不是预期的两项');
    s.captureCheckpoint('选择验证方式');
    if(s.id==='CASE-001'){
      await u.tap('实名认证','选择验证方式',1350);
      await u.wait('验证并升级钱包','同意并升级','取消');
      check(u.one('#common_view_layout_dialog_default_dialog_content').label.includes('验证成功后，钱包将升级为二类钱包'),
        '未展示二类钱包升级影响');
      s.captureCheckpoint('验证并升级钱包');
      await u.tap('取消','验证并升级钱包',1250);
      s.evidence='已核实实名认证需要升级为二类钱包，未同意升级、绑卡或改密。';
    }else{
      await u.tap('支付密码','选择验证方式',1500);await u.wait('找回登录密码','输入钱包支付密码');
      recoveryPin(s,name);
      s.captureCheckpoint('输入钱包支付密码');
      guard(s.id==='CASE-002'&&s.target.fields.payPwd===loadConventions().payPwd&&/^\d{6}$/.test(s.target.fields.payPwd),
        '找回专用号的支付密码未核实');
      await u.keys('pwd',s.target.fields.payPwd);await u.refresh(1850);
      return;
    }
    await u.wait('选择可验证的钱包');
    check(recoveryWallet(s)===name,'退出找回验证方式后钱包选择改变');
  }
};
export const passwordScenarios:Record<string,Scenario>={
  'CASE-001':anonymousReset,'CASE-002':anonymousReset,
  'CASE-003':realReset,
};
