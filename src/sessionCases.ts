import type {Session} from './sitRun.ts';
import {guard,masked} from './sitDevice.ts';

// 每次从已核实的原登录启动。短信和登录密码仅沿本次会话前进，不重发。
export async function runSessionCase(s:Session){
  const {ui:u,origin:a,id}=s;
  u.expectHome(a,s.originBalance);u.loginReady(a);
  s.journal.begin(s.runId,id,'LOGIN');
  const logout=id==='DCEP-LOGOUT-001';
  if(logout){
    await s.stage('my',()=>u.my(a));
    await s.stage('settings',async()=>{
      await u.swipe(true,'软钱包');
      guard(u.one('更多设置').bounds[3]<u.one('#nav_home_item').bounds[1],'更多设置被底栏遮挡');
      await u.tap('更多设置','#nav_my_item',1400);await u.wait('退出登录','账号与安全');
    });
    await s.stage('prompt',async()=>{await u.tap('退出登录','账号与安全');await u.wait('取消','退出登录');});
  }
  await s.stage('exit',async()=>{
    if(logout)await u.tap('退出登录','取消',1500);
    else await u.logout(a);
    await u.wait('手机号登录','验证并登录');
    guard(u.focus.endsWith('PreLoginActivity'),'未到达本次手机号登录页');
  });
  if(logout)return;
  await s.stage('phone',()=>u.fillLoginPhone(a),true);
  await s.stage('agree',()=>u.agreeLogin(a),true);
  await s.stage('sms',async()=>{
    await u.requestLogin(a);await u.waitSmsReady(a.fields.phone);
  },true);
  if(id==='DCEP-LOGIN-001')return;
  await s.stage('code',async()=>{
    await u.submitLoginSms(a);
    await u.wait('验证登录密码','#verifyLoginAccount','#verifyLoginPwd');
    guard(u.focus.endsWith('VerifyLoginPwdActivity')&&u.one('#verifyLoginAccount').label===masked(a.fields.phone)&&
      u.one('#verifyLoginPwd').label==='请输入登录密码','未到达本次同号登录密码页');
  },true);
  await s.stage('password',async()=>{
    await u.submitLoginPassword(a);await u.finishLogin(a);u.expectHome(a,s.originBalance);
  },true);
  await s.stage('me',()=>u.my(a));
}
export async function restoreSessionCase(s:Session){
  const {ui:u,origin:a,id}=s;
  await u.refresh(0);
  const passed=(key:string)=>s.result.steps.some(t=>t.ok&&t.intent===s.steps.find(v=>v[0]===key)?.[1]);
  if(id==='DCEP-LOGOUT-001'&&passed('exit')&&u.focus.endsWith('PreLoginActivity'))await u.login(a);
  if(id==='DCEP-LOGIN-001'&&passed('sms')&&u.focus.endsWith('VerifyCodeActivity')){
    await u.submitLoginSms(a);
    if(u.focus.endsWith('VerifyLoginPwdActivity'))await u.submitLoginPassword(a);
    await u.finishLogin(a);
  }
  if(u.has('软钱包','#tv_me_phone')&&u.one('#tv_me_phone').label===masked(a.fields.phone))await u.fromMy();
  u.expectHome(a,s.originBalance);
  s.journal.clear();
}
