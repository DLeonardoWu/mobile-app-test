import {openingEventSignal,smsRejection} from './openingEvent.ts';
import {visualMatch} from './sitVisual.ts';
import { deviceScreenshot } from './device.ts';
import { checkCapture } from './shotEvidence.ts';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import type { Session } from './sitRun.ts';
import { SitDevice, SitStop, guard, check, masked, walletMatches } from './sitDevice.ts';
import { sleep } from './executor.ts';
import { loadConventions, type DataItem } from './data.ts';
import { sitApp,invalidOpeningFixture } from './sitPlan.ts';
import { reserveFresh,updateFresh } from './freshData.ts';

const bank='浙商银行';
const noWallet='#cl_main_no_wallet';
const agreement='浙商银行数字人民币钱包用户服务协议';
const policy='浙商银行数字人民币钱包个人信息保护政策';
function empty(u:SitDevice) {
  guard(u.focus.endsWith('MainActivity')&&u.has(noWallet,'#nav_my_item')&&!u.has('#ll_pay_and_collect')&&
    !u.has('~钱包编号'),'无法核实无钱包首页');
}

const pwdA='#user_activity_set_pwd_et_pwd',pwdB=pwdA+'_confirm',finish='#user_activity_set_pwd_btn_finish';
function passwordReady(u:SitDevice,k:string,value:string) {
  const text=u.one(k).label;
  return text===value||(/^[●•*]+$/.test(text)&&text.length===value.length);
}
async function newPassword(u:SitDevice,a:DataItem,k:string) {
  const value=a.fields.loginPwd;
  u.loginReady(a);
  guard(u.focus.endsWith('SetPwdActivity')&&u.has('设置登录密码','确认密码')&&
    u.one(k).label===(k===pwdA?'请输入登录密码':'再次输入新密码'),'注册密码页状态不符');
  u.touch(u.one(k));await sleep(1250);
  await u.keys('login',value.replace(/\d/g,''));
  u.loginNumbers();await sleep(600);
  await u.keys('login-num',value.replace(/[a-z]/g,''));await u.refresh(800);
  guard(passwordReady(u,k,value),'新号密码录入回读不符，未继续');
}
export async function waitRegistrationPage(u:SitDevice,pause=sleep) {
  for(let i=0;i<16;i++){
    await pause(i===0?1700:650);
    const focus=u.ctx.activity(true);
    if(focus.startsWith(sitApp+'/')&&focus.endsWith('SetPwdActivity')){
      await u.refresh(300);
      guard(u.focus===focus,'注册设置页面已变化，未输入新号密码');
      return;
    }
  }
  // 仍可能停在本应用的定位失败提示。保留正常的前台与提示检查。
  await u.refresh(0);
}
async function consentToRegister(u:SitDevice,a:DataItem,run:string) {
  guard(u.has('注册账号','注册须知','同意并注册')&&u.one('#ivPhoneNumText').label.replace(/\D/g,'')===a.fields.phone&&
    a.fields.walletState==='待注册','专用号注册信息不符');
  updateFresh(a,run,'准备注册');
  u.touch(u.one('同意并注册'));
  // 注册后定位和窗口切换可能比一次读屏更慢。只轮询前台组件，不再次点击、不向过渡窗口输入。
  await waitRegistrationPage(u);
  await u.until(()=>u.has('设置登录密码','确认密码')||u.has('~获取位置失败，无法判断您是否位于试点区域','取消'),
    '注册后未能确认密码设置页面，未重复提交',5);
  if(u.has('~获取位置失败，无法判断您是否位于试点区域','取消')){
    updateFresh(a,run,'定位失败，未完成注册');
    throw new SitStop('SIT 无法获取位置，尚未完成注册，未开立钱包');
  }
  guard(u.focus.endsWith('SetPwdActivity')&&u.has(pwdA,pwdB),'注册表单未就绪');
}
async function finishRegistration(u:SitDevice,a:DataItem,run:string) {
  await newPassword(u,a,pwdA);await newPassword(u,a,pwdB);
  guard(u.one(finish).attrs.enabled==='true'&&[pwdA,pwdB].every(k=>passwordReady(u,k,a.fields.loginPwd)),'两次设置登录密码不符');
  await u.tap(finish,'设置登录密码',3700);
  if(u.focus.endsWith('AgreementDialogActivity')&&u.has('~个人信息保护政策更新提示','同意')&&
      u.one('#user_dialog_fragment_agreement_btn_agree').label==='同意')
    await u.tap('#user_dialog_fragment_agreement_btn_agree','~个人信息保护政策更新提示',2250);
  if(u.has('跳过引导'))await u.tap('跳过引导','跳过引导');
  if(u.has('#iv_guide_close'))await u.tap('#iv_guide_close','#iv_guide_close');
  await enterEmptyProfile(u,a);
  updateFresh(a,run,'无钱包');
}
export async function enterEmptyProfile(u:SitDevice,a:DataItem) {
  // 新号欢迎页和头像奖励弹窗可能在首页已经显示后才出现。
  let seenEmpty=false;
  for(let i=0;i<10;i++){
    if(u.has('软钱包','#tv_me_phone','#tv_me_wallet_num')){
      guard(seenEmpty,'新号空首页未核对');
      // 我的页面可能先显示占位信息，只在原页重读，不重发注册或切换账号。
      for(let n=0;n<4&&!matchesProfile(u,a,0);n++){
        await u.refresh(850);
        guard(u.focus.endsWith('MainActivity')&&u.has('软钱包','#tv_me_phone','#tv_me_wallet_num'),'新号信息加载期间页面已变化');
      }
      verifyMe(u,a,0);return;
    }
    if(u.has('#iv_welcome_page_cancel','欢迎体验数字人民币'))await u.tap('#iv_welcome_page_cancel','欢迎体验数字人民币',1300);
    else if(u.has('专属头像','稍后领取'))await u.tap('稍后领取','专属头像',1350);
    else if(u.has('跳过引导'))await u.tap('跳过引导','跳过引导');
    else if(u.has('#iv_guide_close'))await u.tap('#iv_guide_close','#iv_guide_close');
    else if(u.has(noWallet,'#nav_my_item')){
      empty(u);
      if(!seenEmpty){seenEmpty=true;await u.refresh(1600);}
      else await u.tap('#nav_my_item',noWallet,1250);
    }else await u.refresh(750);
  }
  guard(false,'注册后未核实空钱包及手机号，未开立钱包');
}
function matchesProfile(u:SitDevice,a:DataItem,count:number){
  return u.one('#tv_me_phone').label===masked(a.fields.phone)&&u.one('#tv_me_wallet_num').label.replace(/\D/g,'')===String(count);
}
function verifyMe(u:SitDevice,a:DataItem,count:number){
  guard(matchesProfile(u,a,count),
    '专用账号的登录号码或软钱包总数不符');
}
// 直接展示全部银行时行尾带逗号。弹层打开后底层列表仍在节点树里，不能混用两层的行。
export async function selectOpeningBank(u:SitDevice) {
  let popup=false;
  for(let i=0;i<=5;i++){
    guard(u.focus.endsWith('H5Activity')&&u.has('返回')&&(popup?
      u.has('选择运营机构')&&(u.all('选择运营机构').length===2||!u.has('软钱包')):
      u.has('软钱包','硬钱包')&&u.all('返回').length===1),'开通机构列表层次不明');
    const rows=popup?u.all(bank):u.nodes.filter(n=>n.label===bank+','||n.label===bank+'，');
    guard(rows.length<=1,'浙商银行选项不唯一');
    const row=rows[0];
    const top=popup?u.calibration.areas.popupTop:u.one('软钱包').bounds[3];
    if(row&&row.bounds[1]>=top&&row.bounds[3]<u.view.height&&row.bounds[3]-row.bounds[1]>=u.view.height*0.04){
      guard(row.attrs.clickable==='true','浙商银行行不可点击');
      u.touch(row);await u.refresh(1500);return;
    }
    if(!popup&&u.has('~全部运营机构')){
      await u.tap('~全部运营机构','软钱包');
      await u.until(()=>u.has('选择运营机构')&&(u.all('选择运营机构').length===2||!u.has('软钱包')),'全部机构弹层未展开');
      popup=true;i=-1;continue;
    }
    if(i<5)await u.swipe(!row||row.bounds[1]>=top,popup?'选择运营机构':'软钱包');
  }
  guard(false,'未找到完整可见的浙商银行开户选项');
}
async function chooseBank(u:SitDevice,a:DataItem) {
  verifyMe(u,a,0);
  await u.tap('开通/添加钱包','#nav_my_item',1450);await u.wait('软钱包','开通钱包');
  await selectOpeningBank(u);
}
const checkMask=(value:string,phone:string)=>value.replace(/\d+个星号/g,'').replace(/\D/g,'')===phone.slice(0,3)+phone.slice(-2);
export function agreementReady(u:SitDevice,a:DataItem){
  guard(u.focus.endsWith('H5Activity')&&u.has(agreement,policy,'同意并开通','取消')&&
    u.nodes.filter(n=>n.label.includes('开通钱包')&&checkMask(n.label,a.fields.phone)).length===1&&
    a.fields.walletState==='无钱包','非浙商银行、两份协议不全或开通号码不一致');
}

async function activate(s:Session,a:DataItem,run:string){
  const u=s.ui;
  agreementReady(u,a);
  updateFresh(a,run,'开通中');
  await u.tap('同意并开通',agreement,1850);await u.wait('请输入验证码','~验证码已发送至','~秒后重发验证码');
  const msg=u.one('~验证码已发送至').label;
  const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText'&&n.id!=='common_hidden_edit_text'&&n.bounds[1]>u.calibration.areas.inputTop);
  const code=loadConventions().smsCode;
  guard(u.focus.endsWith('H5Activity')&&checkMask(msg,a.fields.phone)&&fields.length===1&&!fields[0].label&&/^\d{6}$/.test(code),
    '专用号开通短信未核实');
  s.captureCheckpoint('浙商银行开通短信接收对象');
  u.touch(fields[0]);await sleep(600);
  for(const c of code){u.input('text',c);await sleep(145);}
  await u.refresh(1850);await u.wait('请设置6位支付密码','不能是重复或连续的数字','~当前输入0位');
  s.captureCheckpoint('同号短信通过后的首次设置支付密码页');
}

async function openingResult(u:SitDevice,a:DataItem,run:string){
  guard(u.focus.endsWith('H5Activity')&&a.fields.walletState==='开通中'&&u.has('请设置6位支付密码','不能是重复或连续的数字',
    '~当前输入0位')&&a.fields.payPwd===loadConventions().payPwd,'非本次新开支付密码设置页');
  await enterFocusedPin(u,a,'请设置6位支付密码');
  await confirmOpening(u,a,run);
}

// 真机从同号短信切换后可能只显示空框。先聚焦并回读首位，再完成本次录入。
export async function enterFocusedPin(u:SitDevice,a:DataItem,title:string,verify=()=>true) {
  const pin=a.fields.payPwd;
  guard(/^\d{6}$/.test(pin)&&u.has(title,'~当前输入0位')&&u.focus.endsWith('H5Activity')&&verify(),'支付密码框不为空');
  u.touch(u.one('~当前输入0位'));await u.refresh(950);
  guard(u.has(title,'~当前输入0位')&&u.focus.endsWith('H5Activity')&&verify(),'支付密码页已变化');
  await u.keys('pwd',pin.slice(0,1));await u.refresh(450);
  guard(u.has(title,'~当前输入1位')&&u.focus.endsWith('H5Activity')&&verify(),'支付密码首位未确认，不继续');
  await u.keys('pwd',pin.slice(1));await u.refresh(1350);
}

async function confirmOpening(u:SitDevice,a:DataItem,run:string) {
  await u.wait('确认6位支付密码','请再次输入支付密码','~当前输入0位');
  guard(u.focus.endsWith('H5Activity')&&a.fields.freshRun===run&&a.skip&&!a.verified&&!a.fields.walletId&&
    a.fields.walletState==='开通中'&&a.fields.bank===bank&&a.fields.payPwd===loadConventions().payPwd,'非本次专用开通确认页');
  await enterFocusedPin(u,a,'确认6位支付密码');
  await u.until(()=>u.has('开通成功','完成','~浙商银行匿名钱包已开通成功'),'开通结果未核实，不得重复提交',7);
  updateFresh(a,run,'已开通待核号');
}

async function validateOpen(u:SitDevice,a:DataItem,run:string){
  guard(a.fields.walletState==='已开通待核号','样本状态异常');
  await u.tap('完成','开通成功',2100);
  if(u.has('跳过引导'))await u.tap('跳过引导','跳过引导');
  if(u.has('#iv_guide_close'))await u.tap('#iv_guide_close','#iv_guide_close');
  await u.waitFront();
  guard(u.has('浙商银行钱包','匿名钱包','~点击复制')&&u.one('#main_front_ll_org_info').label===bank,'新钱包机构或等级不符');
  check(u.balance()===0,'新开余额非零，禁止注销');
  const front=u.one('~钱包编号');
  u.touch(front);await u.refresh(950);await u.wait('钱包编号','取消','复制');
  const wallet=u.one('#commonview_notice_content_desc').label;
  guard(walletMatches(wallet,front.label),'完整编号与首页掩码不一致');
  await u.tap('取消','钱包编号');await u.waitFront();
  guard(walletMatches(wallet,u.one('~钱包编号').label)&&u.balance()===0&&u.has('匿名钱包'),'复查首页状态不符');
  updateFresh(a,run,'正常',wallet);
  u.expectHome(a,0);
}
export function checkList(u:SitDevice,a:DataItem) {
  const wallet=a.fields.walletId;
  const row=u.one('#tv_overall_content').label;
  guard(u.focus.endsWith('WalletOverallActivity')&&u.has('已在首页展示')&&!u.has('已挂失')&&
    row.startsWith(bank)&&row.replace(/\D/g,'')===wallet.slice(0,4)+wallet.slice(-4),'钱包列表的机构、编号或分组与新号不符');
}
async function verifyWallet(u:SitDevice,a:DataItem) {
  u.expectHome(a,0);
  await u.my(a);verifyMe(u,a,1);
  await u.tap('#cl_me_wallet_manager','软钱包',1500);await u.wait('已在首页展示','#tv_overall_content');
  checkList(u,a);
  await u.tap('#iv_overall_back','已在首页展示');await u.wait('软钱包','#nav_home_item');
  await u.fromMy();u.expectHome(a,0);
}

const noTxn='没有找到近一年的相关交易记录';
const pendingBank='您正在申请注销浙商银行的钱包';
// 该版本的快付页自动轮播，uiautomator 偶尔不能等待到空闲。
// 仅识别已校准屏幕上同时包含“已开通”和“暂无”的完整区域，无截图落盘。
export function quickListEmpty(u:SitDevice) {
  return visualMatch(u,'empty');
}
function quickEmpty(u:SitDevice) {
  guard(quickListEmpty(u),'未确认快付已开通列表为暂无，请核实签约状态，禁止注销');
}
export function checkFresh(u:SitDevice,a:DataItem,run:string) {
  guard(a.fields.freshRun===run&&a.id.startsWith('sit-fresh-')&&a.verified&&a.skip&&a.fields.walletState==='正常'&&
    a.app===sitApp&&a.env==='sit'&&a.fields.walletLevel==='四类'&&a.fields.bank===bank&&
    a.fields.payPwd===loadConventions().payPwd&&u.accounts.includes(a),'只允许核查本次全新四类钱包');
  u.expectHome(a,0);
  guard(/^消费红包[¥￥]?0\.00$/.test(u.one('#main_tv_red_packet').label.replace(/\s/g,'')),'消费红包未确认清零');
}
async function eligibility(u:SitDevice,a:DataItem,run:string) {
  checkFresh(u,a,run);
  await u.openBack(a);await u.tap('银行卡管理',bank,1450);
  await u.wait('银行卡管理','绑定银行卡','可以绑定您名下任一银行卡','返回');
  guard(!u.nodes.some(n=>/储蓄卡|借记卡|信用卡|银行卡扣款管理/.test(n.label)),'并非空卡列表，禁止注销');
  await u.tap('返回','绑定银行卡');await u.wait('更多功能',bank);
  await u.tap('钱包快付管理',bank,1400);
  if(u.has('一键开通钱包快付','不同意'))await u.tap('不同意','一键开通钱包快付',1100);
  quickEmpty(u);
  u.input('keyevent','KEYCODE_BACK');await u.refresh(1450);await u.wait('更多功能',bank);
  await u.tap('交易记录',bank,1650);await u.wait('流水打印',noTxn);
  guard(!u.nodes.some(n=>n.label.includes('余额')&&/收入|支出/.test(n.label)),'出现交易记录，不能注销');
  await u.back('流水打印');await u.wait('更多功能',bank);
  guard(walletMatches(a.fields.walletId,u.one('~钱包编号').label),'资格检查后钱包编号已变化');
}

function impact(u:SitDevice) {
  return u.focus.endsWith('H5Activity')&&u.has('注销钱包','~'+pendingBank,'~消费红包','~取消已经开通的钱包快付','返回')&&
    !u.has('注销账号');
}
export function checkCountdown(u:SitDevice) {
  const btn=u.one('~仍要注销');
  guard(impact(u)&&/^仍要注销\s*\([1-9]\d*s\)$/.test(btn.label),'未读到倒计时，不能判定条件控制');
  check(btn.attrs.enabled==='false','倒计时期间注销按钮可用');
}
async function warning(u:SitDevice){
  await u.tap('更多功能',bank,1250);await u.wait('钱包管理');
  for(let i=0;i<5&&!u.has('注销钱包');i++)await u.swipe(true,'钱包管理');
  guard(u.has('钱包管理','注销钱包')&&!u.has('注销账号'),'未定位到钱包注销入口');
  await u.tap('注销钱包','钱包管理',1200);
  await u.until(()=>impact(u)&&u.has('~仍要注销'),'注销影响说明或浙商银行信息不全',4);
  checkCountdown(u);
}
export function confirmation(u:SitDevice) {
  const options=u.all('仍要注销');
  const active=options.filter(n=>n.attrs.enabled==='true'&&n.attrs.class==='android.widget.Button');
  guard(impact(u)&&u.has('浙商银行服务提示','取消','~注销后24小时内无法用同一个手机号开立本机构钱包')&&
    active.length===1&&options.length===2&&options.some(n=>n.attrs.enabled==='false'),
    '本行二次确认弹窗、影响或唯一可用操作不符，已停止');
  return active[0];
}

async function submitClosure(u:SitDevice,a:DataItem,run:string) {
  guard(a.fields.freshRun===run&&a.fields.walletState==='正常'&&impact(u)&&u.one('仍要注销').attrs.enabled==='true',
    '注销提交前状态变化，已停止');
  const appResult=()=>u.has('注销失败')||u.has('~系统繁忙')||u.has('~钱包注销失败');
  updateFresh(a,run,'已申请注销');
  await u.tap('仍要注销','注销钱包',1750);
  await u.until(()=>appResult()||u.has('浙商银行服务提示')||u.has('输入钱包支付密码'),'未确认继续注销结果，禁止再次提交',6);
  if(u.has('浙商银行服务提示')){
    const btn=confirmation(u);
    updateFresh(a,run,'已确认注销');
    u.touch(btn);await u.refresh(2100);
    await u.until(()=>appResult()||u.has('请告诉我们您注销的原因')||u.has('输入钱包支付密码'),'未确认本行二次确认结果',5);
  }
  if(u.has('请告诉我们您注销的原因')){
    guard(u.has('注销钱包','继续注销')&&u.nodes.filter(n=>n.attrs.class==='android.widget.CheckBox').every(n=>n.attrs.checked==='false'),
      '注销调研页存在未确认的选择，停止');
    await u.tap('继续注销','请告诉我们您注销的原因',1750);
  }
  await u.until(()=>appResult()||u.has('输入钱包支付密码','~当前输入0位'),'未到达对应支付密码页',6);
  if(!appResult()){
    const fields=u.nodes.filter(n=>n.label.startsWith('浙商银行钱包')&&n.label.endsWith('支付密码'));
    guard(u.focus.endsWith('H5Activity')&&a.fields.freshRun===run&&a.fields.payPwd===loadConventions().payPwd&&
      fields.length===1&&fields[0].label.replace(/\D/g,'')===a.fields.phone.slice(-4),'验密机构或号码不匹配');
    updateFresh(a,run,'注销验密待核');
    await u.keys('pwd',a.fields.payPwd);await u.refresh(3000);
    await u.until(()=>appResult()||u.has('注销成功','返回','~可保存已注销的钱包基本信息'),'注销结果未知，禁止重试',7);
  }
  const success=!appResult()&&u.has('注销成功','返回','~可保存已注销的钱包基本信息');
  updateFresh(a,run,success?'注销成功待复核':'注销未成功');
  check(success,'浙商银行返回注销失败或系统繁忙，未重复提交');
}

async function emptyList(u:SitDevice,a:DataItem){
  await u.wait(noWallet,'#nav_my_item');empty(u);
  await u.tap('#nav_my_item',noWallet);await u.wait('软钱包','#tv_me_phone');
  verifyMe(u,a,0);
  await u.tap('#cl_me_wallet_manager','软钱包',1300);await u.wait('~您暂未开通钱包','前往开通');
  check(!u.has('#tv_overall_content')&&!u.has('#tv_overall_nick'),'软钱包列表还有账号原钱包');
}
async function exitEmptyList(u:SitDevice,a:DataItem) {
  guard(u.has('~您暂未开通钱包','前往开通'),'未核实空列表');
  await u.tap('#iv_overall_back','软钱包');await u.wait('软钱包','#tv_me_phone');
  verifyMe(u,a,0);
}
async function closeWallet(s:Session,a:DataItem) {
  const {ui:u,runId:run}=s;
  await s.stage('eligible',()=>eligibility(u,a,run));
  await s.stage('warning',()=>warning(u));
  await s.stage('gate',async()=>{
    await u.until(()=>impact(u)&&u.has('仍要注销')&&u.one('仍要注销').attrs.enabled==='true',
      '未观察到零余额钱包在倒计时后允许继续',6);
  });
  let rejected:SitStop|undefined;
  try{
    await s.stage('close',()=>submitClosure(u,a,run));
  } catch(e){
    if(!(e instanceof SitStop)||e.blocked||a.fields.walletState!=='注销未成功')throw e;
    rejected=e;
  }
  if(rejected){
    if(u.has('注销失败','返回'))await u.tap('返回','注销失败',1600);
    if(u.has('注销钱包','返回'))await u.tap('返回','注销钱包');
    if(u.has('关闭','钱包管理'))await u.tap('关闭','钱包管理');
    if(u.has('更多功能','#main_back_bottom_tv_return_front'))await u.front();
    await u.waitFront();u.expectHome(a,0);
    await verifyWallet(u,a);
    await u.logout(a);await u.login(a);u.expectHome(a,0);await verifyWallet(u,a);
    updateFresh(a,run,'注销失败，复查钱包仍在');
    throw new SitStop('注销未成功，重新登录和软钱包列表均确认原钱包仍在，未再次提交',false);
  }
  await s.stage('after',async()=>{
    await u.tap('返回','注销成功',1900);await emptyList(u,a);
  });
  await s.stage('again',async()=>{
    await exitEmptyList(u,a);await u.logoutFromMy(a);await u.login(a,'fresh-home');
    await emptyList(u,a);updateFresh(a,run,'已注销');
  });
}
export async function cancelEmptyRegistration(u:SitDevice,a:DataItem,run:string) {
  guard(a.skip&&!a.verified&&a.id.startsWith('sit-fresh-')&&a.fields.freshRun===run&&
    a.fields.bank===bank&&!a.fields.walletId&&a.fields.walletState==='准备注册'&&
    u.focus.endsWith('SetPwdActivity')&&u.has('设置登录密码','确认密码')&&
    u.one(pwdA).label==='请输入登录密码'&&u.one(pwdB).label==='再次输入新密码'&&
    u.one(finish).attrs.enabled==='false'&&u.one('#user_activity_set_pwd_iv_back').label==='返回',
    '无法确认未填写的注册页，保留现场');
  await u.tap('#user_activity_set_pwd_iv_back','设置登录密码',1600);
  guard(u.focus.endsWith('PreLoginActivity')&&u.has('注册账号','注册须知','同意并注册')&&
    u.one('#ivPhoneNumText').label.replace(/\D/g,'')===a.fields.phone&&u.one('#title_left_ly').label==='返回',
    '未确认本次注册号码，保留现场');
  await u.tap('#title_left_ly','注册须知',1600);
  guard(u.focus.endsWith('PreLoginActivity')&&u.has('手机号登录','验证并登录'),'未返回登录页，保留现场');
}
export async function leavePendingRegistration(u:SitDevice,a:DataItem,run:string) {
  guard(a.app===sitApp&&a.env==='sit'&&a.skip&&!a.verified&&a.id.startsWith('sit-fresh-')&&
    a.fields.freshRun===run&&a.fields.walletState==='准备注册'&&!a.fields.walletId&&a.fields.bank===bank&&
    u.focus.endsWith('PreLoginActivity')&&u.has('注册账号','注册须知','同意并注册','不同意')&&
    u.one('#ivPhoneNumText').label.replace(/\D/g,'')===a.fields.phone&&u.one('#title_left_ly').label==='返回',
    '无法核对本次新号的注册须知页，保留现场');
  await u.tap('#title_left_ly','注册须知',1600);
  await u.wait('手机号登录','验证并登录');
  guard(u.focus.endsWith('PreLoginActivity')&&!u.has('同意并注册'),'退出注册后未核实登录页');
}
export async function restoreFresh(s:Session) {
  const {ui:u,origin,target:a,originBalance}=s;
  await u.refresh(0);
  // 同意后仍在注册须知页时只退出。保留未确认的新号，不重复注册，也不认定开户成功。
  if(a!==origin&&a.fields.walletState==='准备注册'&&u.focus.endsWith('PreLoginActivity')&&u.has('注册须知')){
    await leavePendingRegistration(u,a,s.runId);
    updateFresh(a,s.runId,'已退出注册，结果待核实');
  }
  if(a!==origin&&a.fields.freshRun===s.runId&&a.fields.walletState==='准备注册'&&u.focus.endsWith('SetPwdActivity')){
    await cancelEmptyRegistration(u,a,s.runId);
    updateFresh(a,s.runId,'已退出注册，未设置密码');
  }
  if(a!==origin&&a.fields.freshRun===s.runId&&a.fields.walletState==='定位失败，未完成注册'&&u.focus.endsWith('PreLoginActivity')){
    if(u.has('~获取位置失败，无法判断您是否位于试点区域','取消'))await u.tap('取消','~获取位置失败，无法判断您是否位于试点区域');
    if(u.has('注册账号','注册须知')&&u.one('#ivPhoneNumText').label===a.fields.phone)await u.tap('#title_left_ly','注册须知');
    await u.wait('手机号登录');
  }
  if(a!==origin&&a.fields.freshRun===s.runId&&a.fields.walletState==='准备注册'&&
      !u.has('软钱包','#tv_me_phone')&&
      (u.has('专属头像','稍后领取')||u.has('#iv_welcome_page_cancel','欢迎体验数字人民币')||u.has(noWallet))){
    await enterEmptyProfile(u,a);updateFresh(a,s.runId,'无钱包');
  }
  if(u.focus.endsWith('WalletOverallActivity')&&u.has('~您暂未开通钱包','前往开通'))await exitEmptyList(u,a);
  if(u.has('#nav_my_item','#tv_me_phone','软钱包')){
    guard(a!==origin&&a.fields.freshRun===s.runId,'本次回归新号不符');
    await u.logoutFromMy(a);
  }else if(u.has('#ll_pay_and_collect','#main_front_ll_org_info')){
    await u.waitFront();
    if(u.uniqueWallet()===a&&a!==origin){
      guard(a.fields.freshRun===s.runId,'新号状态不符');
      u.expectHome(a,0);await u.logout(a);
    }
  }
  if(u.focus.endsWith('PreLoginActivity')&&u.has('手机号登录'))await u.login(origin);
  u.expectHome(origin,originBalance);s.journal.clear();
}

// 单次开立负例。只允许本次新号的机构短信页，登录验证码和支付密码页都不可使用。
export function rejectionVisible(u:SitDevice) {
  return u.nodes.some(n=>smsRejection.test(n.label.replace(/\s/g,'')));
}
function freshSms(u:SitDevice,a:DataItem,run:string) {
  guard(a.skip&&!a.verified&&a.fields.freshRun===run&&a.fields.walletState==='无钱包'&&
    a.fields.bank===bank&&!a.fields.walletId&&u.focus.endsWith('H5Activity')&&
    u.has('请输入验证码','~验证码已发送至','~秒后重发验证码')&&
    checkMask(u.one('~验证码已发送至').label,a.fields.phone)&&!u.has('~支付密码'),
    '未确认本次新号的本行开立短信页');
}
// 业务提示常在首次 UI 树读取前消失。仅对本次新号的无效开立样本做短暂内存检查。
// 系统不提供画面或中文识别不可用时不补录，仍以可读节点为准。
function toastImage(u:SitDevice){
  if(process.platform!=='win32'||u.ctx.activity(true)!==u.focus)return;
  const image=deviceScreenshot(u.serial);
  return image.ok&&u.ctx.activity(true)===u.focus?image.png:undefined;
}
function readRejection(u:SitDevice,png:Buffer|undefined){
  if(!png)return 'UNAVAILABLE';
  const script=fileURLToPath(new URL('../scripts/read-opening-toast.ps1',import.meta.url));
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script,
    String(u.view.width),String(u.view.height),...u.calibration.openingToast.map(String)],
    {input:png,encoding:'utf8',timeout:12000,maxBuffer:2048,windowsHide:true});
  const value=result.stdout?.trim();
  return result.status===0&&['REJECTED','UNKNOWN','BLANK'].includes(value)?value:'UNAVAILABLE';
}
async function negativeOpening(s:Session,a:DataItem,run:string) {
  const u=s.ui;
  agreementReady(u,a);
  guard(a.skip&&!a.verified&&a.id.startsWith('sit-fresh-')&&a.fields.freshRun===run&&!a.fields.walletId,
    '开立负例只允许本次新注册的空账号');
  await u.tap('同意并开通',agreement,1850);
  await u.wait('请输入验证码','~验证码已发送至','~秒后重发验证码');
  freshSms(u,a,run);
  const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText'&&n.id!=='common_hidden_edit_text'&&n.bounds[1]>u.calibration.areas.inputTop);
  const fixture=invalidOpeningFixture;
  const configured=loadConventions().smsCode;
  guard(fields.length===1&&!fields[0].label&&!rejectionVisible(u)&&/^\d{6}$/.test(configured)&&configured!==fixture,
    '无效短信样本与配置冲突或页面已输入，未提交');
  u.touch(fields[0]);await sleep(600);
  for(const c of fixture.slice(0,-1)){u.input('text',c);await sleep(145);}
  const frames:Array<Buffer|undefined>=[];
  const signal=openingEventSignal(u.serial);
  try{
    // 最后一位只输入一次。在 XML 读取前将瞬时提示和截图作为两路独立证据。
    await sleep(1350);
    u.input('text',fixture.slice(-1));
    for(const ms of [0,200,400,650]){
      if(ms)await sleep(ms);
      frames.push(toastImage(u));
    }
    const event=await signal;
    await u.refresh(160);
    for(let i=0;i<2&&!rejectionVisible(u)&&u.has('请输入验证码');i++)await u.refresh(450);
    check(!u.has('~支付密码')&&!u.has('~开通成功'),'错误验证码后进入下一步，未继续');
    freshSms(u,a,run);
    const evidence:string[]=[];
    for(const frame of frames){
      const signal=frame&&checkCapture(frame)==='valid'?readRejection(u,frame):'UNAVAILABLE';
      evidence.push(signal);
      if(frame&&signal==='REJECTED'){
        s.captureVerifiedFrame('开立短信页的验证码报错提示',frame);
        return '本机瞬时提示识别';
      }
    }
    if(rejectionVisible(u))return '页面节点';
    if(event)return '本行开立页的应用错误提示事件（截图仅证明页面停留）';
    const detail=evidence.every(v=>v==='BLANK')?'四帧均为空白':
      evidence.includes('UNAVAILABLE')?'部分画面或中文识别不可用':'事件和四帧均未读到明确验证码错误提示';
    guard(false,'仍在同一开立短信页，'+detail+'，未重试');
  }finally{for(const frame of frames)frame?.fill(0);await signal;}
}
export async function cancelNegative(u:SitDevice,a:DataItem,run:string) {
  guard(a.skip&&!a.verified&&a.fields.freshRun===run&&a.fields.walletState==='无钱包'&&!a.fields.walletId,
    '只允许本次新号退出开立');
  for(let i=0;i<8;i++){
    if(u.has('#nav_my_item','软钱包','#tv_me_phone','#tv_me_wallet_num')){
      verifyMe(u,a,0);
      await u.tap('#nav_home_item','软钱包',1350);await u.wait(noWallet);
      await enterEmptyProfile(u,a);return;
    }
    if(u.has(noWallet,'#nav_my_item')){await enterEmptyProfile(u,a);return;}
    guard(u.focus.endsWith('H5Activity')&&!u.has('~支付密码')&&!u.has('~开通成功'),'开立返回路径未知，保留现场');
    if(u.has('请输入验证码')){
      freshSms(u,a,run);
      if(rejectionVisible(u)&&u.has('知道了'))await u.tap('知道了','请输入验证码');
      else await u.back('请输入验证码');
    }else if(u.has(agreement,policy,'取消','同意并开通')){
      agreementReady(u,a);
      await u.tap('取消',agreement,1300);
    }else if(u.has('选择运营机构','软钱包','硬钱包','返回')){
      // 上层“全部运营机构”与底层列表同时暴露返回键，只点活动层左上角。
      const back=u.all('返回');
      const popup=back.filter(n=>n.bounds[0]===0&&n.bounds[1]<u.calibration.areas.popupTop&&n.bounds[2]<u.calibration.areas.popupRight);
      guard(back.length<=2&&back.every(n=>n.attrs.class==='android.widget.Button')&&
        (back.length===1||popup.length===1&&u.all('选择运营机构').length===2),'运营机构返回层次不明确');
      u.touch(back.length===1?back[0]:popup[0]);await u.refresh(1500);
      await u.until(()=>u.all('返回').length<back.length||u.has('#nav_my_item','软钱包'),'运营机构页未退出，不重复点击');
    }else if(u.has('软钱包','开通钱包','返回'))await u.tap('返回','软钱包',1300);
    else guard(false,'无法确认取消开立入口，未继续');
  }
  guard(false,'未确认无钱包状态');
}

export async function runFresh(s:Session){
  const {ui:u,origin,originBalance,runId}=s;
  let a!:DataItem;
  const separate=s.id==='DCEP-REGISTER-001'||s.id==='DCEP-OPEN-WALLET-001';
  await s.stage(separate?'exit':'fresh',async()=>{
    u.expectHome(origin,originBalance);u.loginReady(origin);
    a=reserveFresh(runId);
    u.accounts.push(a);u.loginReady(a);
    s.target=a;s.targetBalance=0;
    s.journal.begin(runId,s.id,'FRESH');
    await u.logout(origin);
    if(separate){
      guard(u.focus.endsWith('PreLoginActivity')&&u.has('手机号登录'),'未确认登录入口');
      s.evidence='已退出原账号。独占样本 '+a.id+'，仅限本次执行。';return;
    }
    await u.login(a,'register');
    s.evidence='独占样本 '+a.id+'，注册须知、完整号码和短信接收对象均匹配。';
  },true);
  if(separate){
    await s.stage('phone',async()=>{
      guard(a.skip&&!a.verified&&a.fields.freshRun===runId&&a.fields.walletState==='待注册'&&!a.fields.walletId,'未确认本次新号');
      await u.fillLoginPhone(a);await u.agreeLogin(a);
    },true);
    await s.stage('sms',async()=>{await u.requestLogin(a);await u.waitSmsReady(a.fields.phone);},true);
    await s.stage('fresh',async()=>{
      await u.submitLoginSms(a);await u.wait('注册账号','注册须知','同意并注册','#ivPhoneNumText');
      guard(u.focus.endsWith('PreLoginActivity')&&u.one('#ivPhoneNumText').label.replace(/\D/g,'')===a.fields.phone,
        '未确认新号及注册须知，停止操作');
    },true);
    await s.stage('consent',()=>consentToRegister(u,a,runId),true);
  }
  await s.stage('register',async()=>{
    if(!separate)await consentToRegister(u,a,runId);
    await finishRegistration(u,a,runId);
  },true);
  if(separate)await s.stage('empty-home',async()=>{
    verifyMe(u,a,0);await u.tap('#nav_home_item','软钱包',1400);
    await u.wait(noWallet,'#nav_my_item');empty(u);s.captureCheckpoint('新注册账号的无钱包首页');
    await enterEmptyProfile(u,a);
  });
  if(s.id==='DCEP-REGISTER-001')return;
  await openRegisteredWallet(s);
  if(s.id==='CASE-084'||s.id==='CASE-085')await closeWallet(s,a);
}

// 只从已确认的本次新号空钱包开始。注册和开通各提交一次，不对已发出开通的样本重试。
export async function openRegisteredWallet(s:Session){
  const {ui:u,target:a,runId}=s;
  guard(s.journal.started&&u.accounts.includes(a)&&a.skip&&!a.verified&&a.app===sitApp&&a.env==='sit'&&
    a.id.startsWith('sit-fresh-')&&a.fields.freshRun===runId&&a.fields.walletState==='无钱包'&&
    !a.fields.walletId&&a.fields.bank===bank&&a!==s.origin&&u.focus.endsWith('MainActivity')&&
    u.has('软钱包','#nav_my_item','开通/添加钱包'),'未核实本次新号及空钱包状态');
  await s.stage('bank',async()=>{await chooseBank(u,a);agreementReady(u,a);});
  if(s.id==='CASE-388'){
    try{await s.stage('negative',async()=>{
      const proof=await negativeOpening(s,a,runId);
      s.evidence=proof+'确认验证码错误。仍停在同一开户短信页，未设置支付密码。';
    },true);}
    finally{await s.stage('empty',()=>cancelNegative(u,a,runId),true);}
    return;
  }
  await s.stage('otp',()=>activate(s,a,runId),true);
  await s.stage('open',()=>openingResult(u,a,runId));
  await s.stage('wallet',()=>validateOpen(u,a,runId));
  await s.stage('list',()=>verifyWallet(u,a));
}
