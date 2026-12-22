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
  await u.openBack(s.target);
  await u.tap('支付密码','更多功能',1400);await u.wait('修改支付密码','请输入原支付密码');
  originalPinScreen(s);
}
const modify:Scenario={
  sensitive:['inspect','exercise'],
  inspect:openPassword,
  async exercise(s){
    const u=s.ui,f=s.target.fields;
    guard(s.target.id===nameAccount&&s.targetBalance===0&&f.walletLevel==='四类'&&
      f.payPwd===loadConventions().payPwd&&/^\d{6}$/.test(f.payPwd),'只允许登记的零余额专用匿名钱包');
    for(let i=0;i<6;i++){
      const current=originalPinScreen(s);
      const box=u.one('#payPwdView');
      guard(current.label.startsWith('SIT')&&u.focus.endsWith('VerifyPwdActivity')&&
        box.attrs.text===''&&box.attrs.enabled==='true'&&
        (i===0?box.label==='密码输入栏'||box.label.endsWith('当前输入0位'):box.label.endsWith('当前输入'+i+'位')),
        '本机专用支付密码框对象或位数不一致，立即停止，不重复验密');
      await u.keys('pwd',f.payPwd.slice(i,i+1));await u.refresh(i===5?1800:350);
    }
    await u.until(()=>!u.has('请输入原支付密码')&&u.nodes.some(n=>/新.{0,3}支付密码|设置.{0,5}支付密码/.test(n.label)),
      '未确认设置新支付密码页，禁止重复输入',4);
    check(!u.has('~再次输入'),'不应进入第二次输入页');
    s.evidence='已通过一次原支付密码验证并进入设置页，未设置新口令。';
  }
};
const forgotten:Scenario={
  sensitive:['inspect','exercise'],
  inspect:openPassword,
  async exercise(s){
    const u=s.ui;
    const options=u.nodes.filter(n=>/^(忘记(支付)?密码|重置支付密码)[?？]?$/.test(n.label));
    guard(options.length===1,'未找到唯一忘记或重置密码入口');
    u.touch(options[0]);await u.refresh(1750);
    await u.until(()=>u.has('~验证码')||u.has('~身份')||u.has('~升级钱包')||u.has('~重置支付密码'),'未确认本钱包重置要求');
    if(u.has('~验证码')){
      const p=s.target.fields.phone;
      const matches=u.nodes.some(n=>n.label.replace(/\s/g,'').includes(masked(p))||
        n.label.replace(/\D/g,'')===p||n.label.replace(/\D/g,'')===p.slice(0,3)+p.slice(-4));
      guard(matches,'验证手机号无法与本次样本匹配，不输入验证码');
      s.evidence='已进入'+s.target.fields.walletLevel+'钱包同号短信验证。未提交验证码、身份证件或新密码。';
    }else{
      guard(u.has('~身份')||u.has('~升级钱包'),'尚未读到身份验证或匿名钱包升级要求');
      s.evidence='已核对身份验证或升级要求，未提交身份资料或密码。';
    }
  }
};
// 只核对登录密码找回分支。验证码只能用于已经核对的找回登录密码页。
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
    s.evidence='已进入本人身份核验，两个输入框均为空。未扫描、未填写证件或设置新密码。';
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
      await u.tap('#title_left_ly','输入钱包支付密码',1200);
      s.evidence='已核实找回登录密码使用本行专用钱包的支付密码，支付密码框为空，未输入或修改密码。';
    }
    await u.wait('选择可验证的钱包');
    check(recoveryWallet(s)===name,'退出找回验证方式后钱包选择改变');
  }
};
export const passwordScenarios:Record<string,Scenario>={
  'CASE-001':anonymousReset,'CASE-002':anonymousReset,
  'CASE-003':realReset,
  'CASE-072-PAY':modify,'CASE-073':forgotten,'CASE-074':forgotten
};
