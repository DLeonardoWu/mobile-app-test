import type { Session } from './sitRun.ts';
import { SitDevice, guard, check, masked } from './sitDevice.ts';
import { loadConventions } from './data.ts';
import { nameAccount } from './sitPlan.ts';
import { sleep } from './executor.ts';

const joint='挂失账号和钱包';
export function jointSelection(u:SitDevice,phone:string) {
  guard(u.focus.endsWith('H5Activity')&&u.has('选择挂失方式','仅挂失账号')&&
    u.one('~正在挂失').label.includes(masked(phone))&&u.all('~'+joint).length===2&&
    u.all('~'+joint).some(n=>n.label==='\ue051 '+joint)&&u.one(joint).attrs.enabled==='true',
    '无法确认专用号码或账号和钱包联合挂失范围');
}
// 同一个选项可能同时暴露单选框和只读文字。只接受一个可点击的目标。
export function accountLossOption(u:SitDevice,phone:string) {
  guard(u.focus.endsWith('H5Activity')&&u.has('账号/钱包挂失','挂失钱包')&&
    u.one('~当前账号').label==='当前账号：'+masked(phone)&&u.one('挂失').attrs.enabled==='false',
    '当前账号或初始范围不符');
  const labels=u.all('挂失账号');
  const controls=labels.filter(n=>n.attrs.clickable==='true');
  guard(controls.length===1&&controls[0].attrs.enabled==='true'&&
    (labels.length===1||controls[0].attrs.class==='android.widget.RadioButton'&&
      labels.every(n=>n===controls[0]||n.attrs.class==='android.widget.TextView'&&n.attrs.clickable==='false')),
    '无法确认唯一可操作的挂失账号选项');
  return controls[0];
}
async function scope(s:Session) {
  const {ui:u,target:t}=s;
  u.expectHome(t,0);
  await u.my(t);
  guard(u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1','仅允许该号码持有一个软钱包');
  if(!u.has('用户保护中心'))await u.swipe(true,'软钱包');
  await u.tap('用户保护中心','软钱包',1450);await u.wait('用户保护中心','账号/钱包挂失');
  const rows=u.all('账号/钱包挂失').filter(n=>n.id==='ll_root');
  guard(u.focus.endsWith('UserProtectCenterActivity')&&rows.length===1,'无法确认保护中心唯一入口');
  u.touch(rows[0]);await u.refresh(1550);await u.wait('账号/钱包挂失','挂失账号','挂失钱包');
  u.touch(accountLossOption(u,t.fields.phone));await u.refresh(1000);
  guard(u.one('~当前账号').label==='当前账号：'+masked(t.fields.phone)&&u.has('挂失钱包','\ue051 挂失账号')&&
    !u.has('\ue051 挂失钱包')&&u.one('挂失').attrs.enabled==='true','账号挂失入口选择失败');
  await u.tap('挂失','账号/钱包挂失',1400);await u.wait('选择挂失方式');
  jointSelection(u,t.fields.phone);
}

function passwordField(u:SitDevice) {
  const fields=u.nodes.filter(e=>e.attrs.class==='android.widget.EditText'&&e.attrs.password==='true');
  guard(fields.length===1,'登录验密控件未确认');
  return fields[0];
}
export function checkIdentity(u:SitDevice,phone:string,business:string) {
  guard(u.focus.endsWith('H5Activity')&&u.has(business,'请输入登录密码','当前密码已隐藏','确定')&&
    u.one('~的登录密码').label===masked(phone)+'的登录密码','账号业务、手机号或验密方式不符');
}
async function verifyPassword(s:Session,business:string) {
  const {ui:u,target:t}=s;
  const key=t.fields.loginPwd;
  u.loginReady(t);
  checkIdentity(u,t.fields.phone,business);
  const field=passwordField(u);
  guard(!field.label&&u.one('确定').attrs.enabled==='false','入口不是空白登录密码页');
  const [l,top,r,b]=field.bounds;
  const padding=u.calibration.areas.passwordPadding;
  const area=u.nodes.filter(n=>n.attrs.class==='android.view.View'&&n.bounds[0]===l&&n.bounds[1]<top&&
    n.bounds[1]>=top-padding&&n.bounds[2]>=r&&n.bounds[3]>=b&&n.bounds[3]<=b+padding);
  guard(area.length===1,'账号验密输入区域不唯一');
  u.touch(area[0]);await u.refresh(1050);
  checkIdentity(u,t.fields.phone,business);
  guard(!passwordField(u).label&&!u.shell('dumpsys','input_method').includes('mInputShown=true'),'登录安全键盘状态异常');
  await u.keys('login',key.replace(/\d/g,''));
  u.loginNumbers();await sleep(500);
  await u.keys('login-num',key.replace(/[a-z]/g,''));await u.refresh(700);
  checkIdentity(u,t.fields.phone,business);
  guard(passwordField(u).label.length===key.length&&u.one('确定').attrs.enabled==='true','登录密码长度或确认状态不符，未提交');
}

// 对同一测试号，刚解挂就重登有时会停在短信页。等待页面倒计时及实测可恢复的间隔。
// 仅改变下一次登录的开始时间，不重试已提交的验证码。
export function nextLoginAt(labels:string[],now:number) {
  const times=labels.map(x=>x.replace(/\s/g,'').match(/^(\d{1,3})秒后重发验证码$/)).filter(x=>x!==null);
  // 页面加载时偶尔没有倒计时文案。保留足够间隔并继续恢复，不能因缺文案把钱包留在挂失状态。
  const seconds=times.length===1?Number(times[0][1]):120;
  return now+(seconds+2)*1000;
}

export function placeholderRow(u:SitDevice,wallet:string) {
  if(!u.focus.endsWith('WalletOverallActivity')||!u.has('软钱包','已在首页展示','#iv_overall_back')||
      u.has('已挂失')||u.has('未在首页展示')||u.has('#tv_overall_nick'))return false;
  const entries=u.all('#tv_overall_content'), amounts=u.all('#tv_overall_money');
  return entries.length===1&&amounts.length===1&&amounts[0].label==='--.--'&&
    entries[0].label.startsWith('浙商银行')&&entries[0].label.replace(/\D/g,'')===wallet.slice(0,4)+wallet.slice(-4);
}

export async function lostGroup(s:Session) {
  const {ui:u,target:t}=s;
  const wallet=t.fields.walletId;
  const required=['已挂失','未在首页展示','#tv_overall_content','#tv_overall_nick'];
  // 页面显示占位卡时，应用可能要等下一轮同步才加载真实分组。只重进列表，不再次提交业务。
  const backoff=[1300,4000,9000,18000];
  for(let n=0;n<=backoff.length;n++){
    guard(u.one('#tv_me_phone').label===masked(t.fields.phone),'打开软钱包前的登录号码不符');
    await u.tap('#cl_me_wallet_manager','软钱包',1500);
    await u.until(()=>u.has(...required)||placeholderRow(u,wallet),'未读到专用账号的挂失钱包分组');
    if(u.has(...required)){
      const row=u.one('#tv_overall_content').label;
      check(u.focus.endsWith('WalletOverallActivity')&&!u.has('已在首页展示')&&
        u.one('#tv_overall_nick').label===s.originalName&&row.startsWith('浙商银行')&&
        row.replace(/\D/g,'')===wallet.slice(0,4)+wallet.slice(-4),'不能核实解挂账号后的钱包归属');
      return n;
    }
    if(n===backoff.length)break;
    await u.tap('#iv_overall_back','已在首页展示');
    await u.wait('软钱包','#tv_me_phone');
    guard(u.one('#tv_me_phone').label===masked(t.fields.phone),'占位卡返回后登录号码不符');
    await u.refresh(backoff[n]);
  }
  guard(false,'同一钱包多次只显示占位数据，无法核对挂失状态');
}

function newLoss(s:Session){
  const a=s.target;
  return s.id==='CASE-005'&&a.id.startsWith('sit-fresh-')&&a.fields.freshRun===s.runId&&a.skip&&a.verified&&
    a.fields.bank==='浙商银行'&&a.fields.walletLevel==='四类'&&a.fields.balance==='0.00'&&a.fields.walletState==='正常';
}
export async function jointLoss(s:Session) {
  const {ui:u,target:t}=s;
  const {phone}=t.fields;
  guard((t.id===nameAccount||newLoss(s))&&t.fields.bank==='浙商银行'&&t.fields.walletLevel==='四类'&&
    u.accounts.filter(x=>x.fields.phone===phone).length===1,'只能使用唯一的专用四类账号');
  await s.stage('account',async()=>{
    if(!newLoss(s))return s.switchToTarget();
    u.allowNewLoss(t,s.runId);
    guard(u.has('浙商银行钱包','匿名钱包'),'新号初始名称或钱包等级不符');
    s.originalName='浙商银行钱包';
  });
  await s.stage('scope',()=>scope(s),true);
  await s.stage('proof',async()=>{
    jointSelection(u,phone);
    s.captureCheckpoint('提交验密前核实本人号码及联合挂失范围');
    await u.tap(joint,'选择挂失方式',1350);await u.wait('挂失账号','请输入登录密码');
    if(s.id==='CASE-006')check(u.has('换个方式验证')&&!u.has('输入钱包支付密码'),'本次应通过可切换的登录密码分支挂失');
    await verifyPassword(s,'挂失账号');
    s.captureCheckpoint('挂失账号登录密码已录入，尚未提交');
  },true);
  await s.stage('loss',async()=>{
    checkIdentity(u,phone,'挂失账号');
    if(!s.journal.started)s.journal.begin(s.runId,s.id,'ACTIVE');
    s.changed=true;
    await u.tap('确定','挂失账号',1750);
    await u.wait('账号已挂失','解除挂失','我知道了');
    guard(u.focus.endsWith('PreLoginActivity')&&u.one('#commonview_notice_content_desc').label.includes(masked(phone)),
      '未核实自动退出或挂失号码，请保留现场核查');
  },true);
  await s.stage('intercept',async()=>{
    await u.tap('我知道了','账号已挂失');await u.wait('手机号登录');
    await u.login(t,'blocked');
  },true);
  await releaseAccount(s);
}

export async function releaseAccount(s:Session) {
  const {ui:u,target:t}=s;
  const {phone}=t.fields;
  let loginAfter=0;
  guard((t.id===nameAccount||newLoss(s))&&t.fields.walletLevel==='四类'&&u.focus.endsWith('PreLoginActivity')&&
    u.has('当前账号已挂失','解除挂失','取消'),'无法核实账号解挂入口');
  await s.stage('unlock',async()=>{
    await u.tap('解除挂失','当前账号已挂失',1450);await u.wait('解除挂失','输入手机号码','请输入要解除挂失的手机号');
    const inputs=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
    guard(u.focus.endsWith('H5Activity')&&inputs.length===1&&inputs[0].label===phone,'账号解挂预填号码与专用号不符');
    await u.tap('确定','输入手机号码',1700);
    await u.wait('解除挂失','请输入验证码','~验证码已发送至');
    loginAfter=nextLoginAt(u.nodes.map(n=>n.label),Date.now());
    const code=loadConventions().smsCode;
    const msg=u.one('~验证码已发送至').label.replace(/\d+个星号/g,'').replace(/\D/g,'');
    const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText'&&n.bounds[1]>u.calibration.areas.inputTop&&n.id!=='common_hidden_edit_text');
    guard(u.focus.endsWith('H5Activity')&&msg===phone.slice(0,3)+phone.slice(-2)&&/^\d{6}$/.test(code)
      &&fields.length===1&&!fields[0].label,'同号短信验证页面或数据不符');
    s.captureCheckpoint('账号解挂短信接收对象与专用号相符');
    u.touch(fields[0]);await sleep(600);
    for(const digit of code){u.input('text',digit);await sleep(145);}
    await u.refresh(2100);
    await u.wait('解除挂失','请输入登录密码');checkIdentity(u,phone,'解除挂失');
    s.captureCheckpoint('短信通过后的账号解挂登录密码页');
  },true);
  await s.stage('resume',async()=>{
    await verifyPassword(s,'解除挂失');
    await u.tap('确定','解除挂失',1950);
    await u.until(()=>u.has('手机号登录','#common_view_decp_account_et'),
      '账号解挂已提交，未返回同号登录入口。请核对账号真实状态，禁止重复提交',7);
    guard(u.focus.endsWith('PreLoginActivity')&&u.one('#common_view_decp_account_et').label===phone&&
      !u.has('当前账号已挂失'),'未确认解挂后的同号登录入口');
  },true);
  await s.stage('cooldown',async()=>{
    const delay=Math.max(75000,loginAfter-Date.now());
    await sleep(delay);
    u.read();
    guard(u.focus.endsWith('PreLoginActivity')&&u.has('手机号登录')&&u.one('#common_view_decp_account_et').label===phone&&
      Date.now()>=loginAfter,'等待后同号登录页发生变化，未提交');
    s.evidence='解挂后已等待 '+Math.ceil(delay/1000)+' 秒，重登前再次核对同一号码。';
  },true);
  await s.stage('hidden',async()=>{
    const home=await u.login(t,'wallet-lost');
    const repeats=await lostGroup(s);
    s.evidence=(home==='placeholder'?'首页残留同一钱包的 ¥--.-- 占位卡。':'首页无钱包。')+
      (repeats?'占位金额触发列表重进 '+repeats+' 次。':'')+
      '手机号、浙商银行、原钱包编号和名称均匹配，列表为未在首页展示、已挂失。';
  });
}
