import {randomInt} from 'node:crypto';
import {dirname,join} from 'node:path';
import {readFileSync,writeFileSync,unlinkSync,existsSync,renameSync} from 'node:fs';
import {dataFilePath} from './data.ts';
import {sleep} from './executor.ts';
import {guard,masked,type SitDevice} from './sitDevice.ts';
import {sitKeyboard} from './sitKeyboard.ts';
import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';

export const loginRecoveryFile=()=>join(dirname(dataFilePath()),'sit-login-recovery.json');
const first='#user_activity_set_pwd_et_pwd',second=first+'_confirm',finish='#user_activity_set_pwd_btn_finish';
export function freshLoginPassword(old:string){
  guard(/^[a-z]+\d+$/.test(old),'原登录密码不适配本机键盘');
  let value='';
  do{
    value=Array.from({length:5},()=>String.fromCharCode(97+randomInt(26))).join('')+
      Array.from({length:5},()=>String(randomInt(10))).join('');
  }while(old===value||new Set(value).size<8);
  return value;
}
function resetScreen(u:SitDevice){
  guard(u.focus.endsWith('SetPwdActivity')&&u.has(first,second,finish,'确认密码')&&
    (u.has('找回登录密码')||u.has('设置新登录密码')||u.has('设置登录密码')||u.has('重置登录密码'))&&!u.has('~支付密码')&&!u.has('注册须知'),
    '未核实登录密码双输入页');
}
function entered(u:SitDevice,key:string,value:string){
  const text=u.one(key).label;
  return text===value||(/^[●•*]+$/.test(text)&&text.length===value.length);
}
async function setLogin(s:Session,value:string,begin:()=>void){
  const u=s.ui;
  resetScreen(u);
  for(const key of [first,second]){
    const label=u.one(key).label;
    guard((key===first?/^请输入(新)?登录密码$/:/^(请)?再次输入(新|登录|新登录)密码$/).test(label),'登录密码框非空或缺少提示');
    u.touch(u.one(key));await sleep(1250);
    await u.keys('login',value.replace(/\d/g,''));
    u.loginNumbers();await sleep(600);
    await u.keys('login-num',value.replace(/[a-z]/g,''));await u.refresh(800);
    resetScreen(u);
    guard(entered(u,key,value),'新登录密码录入回读不符，未提交');
  }
  guard([first,second].every(k=>entered(u,k,value))&&u.one(finish).attrs.enabled==='true','两次新登录密码回读不一致');
  begin();
  await u.tap(finish,'确认密码',3500);
  await reachLoginAfterReset(s);
}
export async function reachLoginAfterReset(s:Session){
  const u=s.ui,a=s.target;
  guard(s.changed&&['CASE-002','CASE-003'].includes(s.id),'没有本次登录密码恢复记录');
  const menu=()=>u.focus.endsWith('H5Activity')&&u.has('账号与安全','~登录账号','~登录密码','返回');
  await u.until(()=>menu()||u.has('手机号登录','#common_view_decp_account_et'),'重置后未确认登录入口或同号账号与安全页');
  if(menu()){
    guard(u.one('~登录账号').label.replace(/\s/g,'').includes(masked(a.fields.phone)),'重置结果的登录对象不符');
    s.captureCheckpoint('提交后仍为同号账号与安全页');
    await u.tap('返回','账号与安全',1400);await u.wait('账号与安全','退出登录');
    await u.back('退出登录');await u.wait('软钱包','#nav_my_item');
    if(!u.has('#tv_me_phone'))await u.swipe(false,'软钱包');
    guard(u.one('#tv_me_phone').label===masked(a.fields.phone),'退出前账号不匹配');
    await u.logoutFromMy(a);
    s.evidence='提交后回到同号账号与安全页，未自动跳转登录页。已主动退出，核对同号登录入口。';
  }
  await u.wait('手机号登录','#common_view_decp_account_et');
  const number=u.one('#common_view_decp_account_et').label.replace(/\D/g,'');
  guard(u.focus.endsWith('PreLoginActivity')&&(!number||number===s.target.fields.phone),'重置提交后未回到同号登录页');
}
async function verifyLogin(s:Session,temporary?:string){
  const {ui:u,target:a}=s;
  await u.fillLoginPhone(a);await u.agreeLogin(a);await u.requestLogin(a);
  await u.until(()=>u.focus.endsWith('VerifyCodeActivity')||u.focus.endsWith('VerifyLoginPwdActivity'),
    '重新登录未到同号短信或密码验证页，未重复申请');
  if(u.focus.endsWith('VerifyCodeActivity'))await u.submitLoginSms(a);
  guard(u.focus.endsWith('VerifyLoginPwdActivity')&&u.one('#verifyLoginAccount').label===masked(a.fields.phone),
    '重新登录未进入同号登录密码验证，不能认定新密码可用');
  await u.submitLoginPassword(a,temporary);
  await u.finishLogin(a);u.expectHome(a,s.targetBalance);
}
function reserve(s:Session,value:string){
  const file=s.journal.path;
  if(!s.journal.started)s.journal.begin(s.runId,s.id,'LOGINRESET');
  const raw=readFileSync(file,'utf8'),pending=JSON.parse(raw);
  guard(pending.runId===s.runId&&pending.id===s.id&&pending.originRef===s.origin.id&&
    ['SWITCH','LOGINRESET'].includes(pending.baseline),'登录密码恢复记录已变更');
  if(pending.baseline==='SWITCH'){
    const tmp=file+'.login.tmp';
    writeFileSync(tmp,JSON.stringify({...pending,baseline:'LOGINRESET'}),{flag:'wx',mode:0o600,flush:true});
    guard(readFileSync(file,'utf8')===raw,'恢复目标已变化，未提交');
    renameSync(tmp,file);
  }
  const entry=JSON.stringify({runId:s.runId,target:s.target.id,value});
  writeFileSync(loginRecoveryFile(),entry,{flag:'wx',mode:0o600,flush:true});
  s.changed=true;
  return entry;
}
export async function resetLogin(s:Session,task:Scenario){
  const {ui:u,target:a}=s;
  u.loginReady(a);
  guard((s.id==='CASE-002'&&a.id==='sit-round6-01'&&s.targetBalance===0||
      s.id==='CASE-003'&&a.id==='sit-yujianping'&&a.fields.walletId.endsWith('6848'))&&
    !existsSync(loginRecoveryFile()),'需要本次专用测试钱包且无待恢复的登录密码');
  const old=a.fields.loginPwd,next=freshLoginPassword(old);
  guard(sitKeyboard(u.calibration,'login',[...next.slice(0,5),'switch'])&&
    sitKeyboard(u.calibration,'login-num',[...next.slice(5)]),'新登录密码未匹配本机键位');
  let entry='';
  const verify=async()=>{await task.exercise(s);resetScreen(u);};
  await s.stage('inspect',()=>task.inspect(s),true);
  await s.stage('exercise',verify,true);
  await s.stage('set',()=>setLogin(s,next,()=>{entry=reserve(s,next);}),true);
  await verifyAndRestoreLogin(s,task,entry);
}
export async function verifyAndRestoreLogin(s:Session,task:Scenario,entry:string){
  const {ui:u,target:a}=s,old=a.fields.loginPwd;
  const {runId,target,value:next}=JSON.parse(entry);
  const own=()=>{
    const pending=JSON.parse(readFileSync(s.journal.path,'utf8'));
    guard(s.changed&&s.journal.started&&pending.runId===s.runId&&pending.id===s.id&&
      pending.baseline==='LOGINRESET'&&pending.originRef===s.origin.id&&
      runId===s.runId&&target===a.id&&next!==old&&/^[a-z]{5}\d{5}$/.test(next)&&
      readFileSync(loginRecoveryFile(),'utf8')===entry,'恢复资料不属于本次登录');
  };
  const verify=async()=>{await task.exercise(s);resetScreen(u);};
  await s.stage('login',async()=>{own();await verifyLogin(s,next);},true);
  await s.stage('restore-login',async()=>{
    own();u.expectHome(a,s.targetBalance);
    await task.inspect(s);await verify();
    await setLogin(s,old,own);
  },true);
  await s.stage('verify-login',async()=>{
    own();await verifyLogin(s);own();
    unlinkSync(loginRecoveryFile());s.changed=false;
  },true);
}
