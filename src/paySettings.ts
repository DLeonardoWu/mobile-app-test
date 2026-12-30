import type {Session} from './sitRun.ts';
import {SitDevice,check,guard,masked} from './sitDevice.ts';

export const picker='选择钱包进行设置';
const pay='支付设置';
export const smallPayOn='付钱码、碰一碰小额免密 已打开';
const on=smallPayOn;
const off='付钱码、碰一碰小额免密 已关闭';
const terms='小额免密服务协议';
export function payRow(u:SitDevice,phone:string) {
  const rows=u.nodes.filter(n=>n.label.startsWith('浙商银行,'));
  guard(/^1\d{10}$/.test(phone)&&u.focus.endsWith('H5Activity')&&u.has(picker,'返回')&&rows.length===1&&
    rows[0].attrs.class==='android.view.View'&&rows[0].label==='浙商银行,浙商银行钱包,尾号'+phone.slice(-4),
    '设置页的浙商银行钱包、手机号尾号不符或候选不唯一');
  return rows[0];
}
function owner(s:Session) {
  const u=s.ui;
  guard(u.has('软钱包','#tv_me_phone','#nav_home_item')&&u.one('#tv_me_phone').label===masked(s.target.fields.phone)&&
    u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1','支付设置仅允许已核实账号的唯一软钱包');
}
export async function payEntry(s:Session,item:'支付限额'|'小额免密'|'生物支付') {
  const u=s.ui;
  if(u.has('#ll_pay_and_collect')){
    u.expectHome(s.target,s.targetBalance);
    await u.my(s.target);
  }
  if(u.has('软钱包','#nav_home_item')){
    owner(s);await u.tap(pay,'软钱包',1500);
    await u.until(()=>u.has(pay,'支付限额','小额免密',item==='生物支付'?item:'随用随充'),
      '支付设置未加载目标业务入口',5);
  }
  if(u.has(pay,'支付限额','小额免密',item))await u.tap(item,pay,1350);
  await u.until(()=>u.has(picker,'~浙商银行,'),'未加载本行钱包选择器',5);
  u.touch(payRow(u,s.target.fields.phone));await u.refresh(1650);
}
export async function leavePay(s:Session) {
  const u=s.ui;
  if(u.has(picker,'返回'))await u.tap('返回',picker,1100);
  if(u.has(pay,'小额免密','支付限额','返回'))await u.tap('返回',pay,1100);
  await u.wait('软钱包','#tv_me_phone');owner(s);
  await u.fromMy();u.expectHome(s.target,s.targetBalance);
}
export function toggleState(u:SitDevice) {
  guard(u.focus.endsWith('H5Activity')&&u.has('小额免密','返回')&&u.all('~付钱码、碰一碰小额免密 已').length===1,
    '无法确认唯一的免密开关');
  if(u.has(on,terms)&&/^免密限额 500元(?:\s|$)/.test(u.one('~免密限额 ').label))return true;
  guard(u.has(off)&&!u.has('~免密限额 '),'仅支持开关开启时免密限额为 500 元的测试钱包');
  return false;
}
// 转账后再进 H5 偶尔只露出标题和返回。只重进只读页面一次，绝不重提开关、密码或交易。
export async function waitSmallPay(s:Session) {
  const u=s.ui;
  const ready=()=>u.has(on,'~免密限额 ')||u.has(off);
  if(ready())return;
  await u.refresh(1200);
  if(!ready()&&u.focus.endsWith('H5Activity')&&u.has('小额免密','返回')&&
    u.nodes.every(n=>!n.label||n.label==='小额免密'||n.label==='返回')){
    await u.tap('返回','小额免密',1200);
    if(s.id==='CASE-070'){
      await u.wait('更多功能','小额免密');
      guard(u.one('#main_back_iv_top_logo').label==='浙商银行','未确认卡背所属银行');
      await u.tap('小额免密','更多功能',1400);
    }else{
      await u.wait(picker);
      await payEntry(s,'小额免密');
    }
  }
  await u.until(ready,'未读到免密状态，停止变更',5);
}
async function readToggle(s:Session,enabled:boolean,reopen:boolean) {
  const u=s.ui;
  if(reopen) {
    guard(toggleState(u)===enabled,'退出前开关状态与预期不同');
    await u.tap('返回',enabled?on:off,1100);await u.wait(picker);
  }
  await payEntry(s,'小额免密');
  await waitSmallPay(s);
  await u.wait(enabled?on:off,...(enabled?[terms,'~免密限额 ']:[]));
  check(toggleState(u)===enabled,'重进后开关或额度与预期不同');
}
export function enablePrompt(u:SitDevice,phone:string) {
  guard(u.focus.endsWith('H5Activity')&&u.has('输入钱包支付密码','输入支付密码即同意','小额免密支付服务协议及风险提示','~当前输入0位')&&
    u.one('~输入浙商银行钱包').label.replace(/\s/g,'')==='输入浙商银行钱包('+phone.slice(-4)+')的支付密码',
    '免密恢复时业务、协议、银行或手机号不符，未验密');
}
export async function toggleCycle(s:Session,pay:()=>Promise<void>) {
  const u=s.ui;
  try{
    await s.stage('open',()=>readToggle(s,true,false));
    await s.stage('disable',async()=>{
      guard(toggleState(u),'当前不是已打开状态');
      await u.tap(on,terms,1150);
      await u.wait('确定关闭小额免密？','关闭后，使用付钱码、碰一碰付钱需验证支付密码','取消');
      guard(u.one('#commonview_notice_ensure_btn').label==='确定','关闭确认框不符');
      s.journal.begin(s.runId,s.id,'500ON');
      s.changed=true;
      await u.tap('#commonview_notice_ensure_btn','确定关闭小额免密？',1650);
      await u.until(()=>u.has(off),'关闭操作未确认，禁止重复操作',5);
      check(!toggleState(u),'仍显示免密已开');
    });
    await s.stage('closed',()=>readToggle(s,false,true));
    if(s.id==='CASE-016'){
      await u.tap('返回',off,1100);await leavePay(s);
      await pay();
    }
  }finally{
    if(s.changed) {
      await s.stage('enable',async()=>{
        u.read();
        if(u.has(picker)||u.has('#ll_pay_and_collect'))await readToggle(s,false,false);
        guard(!toggleState(u),'未确认本轮关闭状态，未再次开启');
        await u.tap(off,'小额免密',1300);
        await u.wait('输入钱包支付密码','~当前输入0位');
        enablePrompt(u,s.target.fields.phone);
        await u.keys('pwd',s.target.fields.payPwd);await u.refresh(2200);
        await u.until(()=>u.has(on,terms,'~免密限额 '),'验密结果不明确，不重复提交',6);
        check(toggleState(u),'原免密开关或额度未复原');
      });
      await s.stage('enabled',async()=>{
        await readToggle(s,true,true);
        s.changed=false;
        s.evidence='重进确认小额免密已打开，原限额 500 元。';
      });
    }
    if(u.has('小额免密','返回')&&(u.has(on)||u.has(off)))await u.tap('返回','小额免密',1200);
    if(u.has(picker)||u.has('支付设置','支付限额'))await leavePay(s);
  }
  if(s.id==='CASE-015')await pay();
}
