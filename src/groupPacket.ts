import {guard,type SitDevice} from './sitDevice.ts';
import {flatAll} from './replayRun.ts';
import {sleep} from './executor.ts';

const chooser='com.android.intentresolver/com.android.intentresolver.ChooserActivity';
const browser='com.vivo.browser';
export function packetLink(xml:string){
  const items=flatAll(xml).map(n=>n.node.attrs).filter(n=>n.package==='com.android.intentresolver'&&
    n['resource-id']==='com.android.intentresolver:id/tv_filename'&&n.class==='android.widget.TextView');
  const urls=items[0]?.text?.match(/https?:\/\/\S+/g);
  guard(items.length===1&&urls?.length===1&&isPacketUrl(urls[0]),'未在本机系统分享预览中确认本次群红包原链接');
  return urls[0];
}
function isPacketUrl(link:string){
  if(!/^https:\/\/webapp\.wallet\.cashyuan\.com\/redpacket\?[a-zA-Z0-9%_+&=./~-]+$/.test(link))return false;
  const q=new URL(link).searchParams;
  return q.size===5&&['expl','expr','id','type','env'].every(k=>!!q.get(k))&&q.get('env')==='t2';
}
// 只读系统分享面板可见预览，关闭后回到同一发放结果。原链接限内存使用。
export async function localLink(u:SitDevice){
  guard(u.ctx.activity(true)===chooser,'未进入本机系统分享面板');
  const xml=u.ctx.snapshot(true);
  guard(xml&&u.ctx.activity(true)===chooser,'分享面板已变化');
  const link=packetLink(xml);
  u.shell('input','keyevent','4');await sleep(1100);
  return link;
}
export async function openLocalPacket(u:SitDevice,link:string){
  guard(isPacketUrl(link)&&u.ctx.activity(true)===u.focus&&u.focus.startsWith('cn.gov.pbc.dcep/'),'当前窗口或红包链接不符');
  guard(u.shell('cmd package resolve-activity --brief -a android.intent.action.VIEW -d https://webapp.wallet.cashyuan.com/redpacket')
    .endsWith(browser+'/.MainActivity'),'未核实本机浏览器，不外发链接');
  u.shell("am start -a android.intent.action.VIEW -p "+browser+" -d '"+link+"'");
  await sleep(3200);
}

export function unsupportedPacket(u:SitDevice){
  const current=browser+'/com.vivo.browser.BrowserActivity';
  if(u.ctx.activity(true)!==current)return false;
  const xml=u.ctx.snapshot(true);
  if(!xml||u.ctx.activity(true)!==current)return false;
  const nodes=flatAll(xml).filter(n=>n.node.attrs.package===browser);
  const label=(text:string)=>nodes.filter(n=>n.node.attrs.text===text);
  if(!label('数字人民币红包').some(n=>n.node.attrs.class==='android.webkit.WebView')||
      label('不支持打开此链接').length!==1||label('打开数字人民币').length!==1)return false;
  return label('打开数字人民币')[0].bounds;
}
export async function openPacketApp(u:SitDevice){
  const bounds=unsupportedPacket(u);
  guard(bounds&&bounds[0]===114&&bounds[1]===1968&&bounds[2]===966&&bounds[3]===2100,'不在已核实的本机红包网页');
  u.shell('input','tap','540','2034');await sleep(2800);
}

import type {Session} from './sitRun.ts';
import {groupTrial,groupCents} from './b13Plan.ts';
import {loadConventions,loadData,saveData,type DataItem} from './data.ts';
import {LiveBook} from './b04Book.ts';
import {modeFor,prepareGroup,verifyDraft} from './scenarioRed.ts';
import {trialAccount,trialSwitch} from './b12Live.ts';
import {receipt,exitReceipt} from './fundsRun.ts';
import {withReader} from './scanTransfer.ts';

export function groupCashier(u:SitDevice,a:DataItem,before:number,value:string,pin=false){
  guard(u.focus.endsWith('CashierMainActivity')&&u.one('#cashier_payee_name').label==='发群红包'&&
    u.one('#cashier_main_amount_group').label===value+'元'&&u.one('#cashier_main_amount').label===value&&
    u.one('#cashier_tv_payer_wallet_name').label==='浙商银行钱包'&&u.one('#cashier_tv_payer_wallet_id').label==='('+a.fields.phone.slice(-4)+')'&&
    u.one('#cashier_tv_payer_wallet_extra').label.replace(/\s/g,'')==='可用'+(before/100).toFixed(2)+'元'&&
    u.one('#cashier_main_bt_next').label==='立即付钱'&&!u.nodes.some(n=>/银行卡|储蓄卡|信用卡|人脸|密码错误|指纹|剩余次数|抵扣|优惠/.test(n.label)),
    '发群红包的收银台、付款人或支付方式不符');
  if(pin)guard(u.has('请输入钱包支付密码','#cashier_main_cl_pwd_root_view')&&u.one('#cashier_pwd_password_input').label==='密码输入栏'&&
    u.one('#cashier_pwd_amount').label===value,'未核实发群红包金额或空白验密框');
  else guard(!u.has('~密码'),'收银台已进入验证，停止提交');
}

export async function runGroup(s:Session){
  const {ui:u,id,origin:a,originBalance:before}=s,amount=groupCents(id);
  guard(groupTrial(id)&&amount&&amount<=200&&s.options.confirmBusiness===id&&!s.options.focusRetries,'需要本次单独确认');
  const b=trialAccount(u,'5486'),book=new LiveBook(id,s.runId,a.fields.walletId);
  const count=2,mode=modeFor(id);
  const value=(amount/100).toFixed(2),input=mode==='平均金额'?(amount/200).toFixed(2):value;
  const after=before-amount;
  let link='',since=0;
  await s.stage('owner',async()=>{
    guard(a===trialAccount(u,'6848')&&before>=amount&&Number(a.fields.balance)===before/100&&
      u.calibration.id==='vivo-v2133a-4239'&&/^\d{6}$/.test(a.fields.payPwd)&&a.fields.payPwd===loadConventions().payPwd,
      '发放账号、键盘或余额未确认');
    book.check();u.loginReady(a);u.loginReady(b);
    u.expectHome(a,before);
  });
  await s.stage('entry',async()=>{
    await withReader(u,async()=>{guard(await prepareGroup(s,count,input)===amount,'红包合计与授权金额不同')});
  });
  await s.stage('amount',async()=>{
    guard(verifyDraft(u,mode,count,input)===amount&&u.one('#btn_send_lucky_red_packet').attrs.enabled==='true','合计或提交按钮不符');
    s.evidence=mode+'，'+count+' 个，共 '+value+' 元。';
  });
  await s.stage('verify',async()=>{
    await u.tap('#btn_send_lucky_red_packet','群红包',2300);
    await u.until(()=>u.has('发群红包','立即付钱'),'未进入本次群红包收银台，不提高金额或重新提交',5);
    groupCashier(u,a,before,value);
    s.captureCheckpoint('发群红包金额和付款钱包');
    book.reserve(before);since=Date.now();
    await u.tap('#cashier_main_bt_next','发群红包',1700);
    await u.wait('请输入钱包支付密码');groupCashier(u,a,before,value,true);
  },true);
  await s.stage('exercise',async()=>{
    u.read();groupCashier(u,a,before,value,true);
    await u.keys('pwd',a.fields.payPwd);await u.refresh(3200);
    await u.until(()=>u.focus.endsWith('CashierGroupRptResultActivity')&&u.has('红包已包好，请分享','【群红包】','更多','完成'),
      '未确认群红包发送结果，仅允许核实原单',5);
    guard(u.one('#cashier_result_tv_content').label.startsWith(mode),'实际群红包类型不符');
    s.expectedEnd=s.targetBalance=after;
  });
  await s.stage('share',async()=>{
    s.captureCheckpoint('发放成功并选择更多');
    u.touch(u.one('#cashier_share_item_tv_platform_to_more'));await sleep(1800);
    link=await localLink(u);
    await u.refresh(1000);
    guard(u.focus.endsWith('CashierGroupRptResultActivity')&&u.has('红包已包好，请分享','完成'),'分享后未回到原红包');
    await u.tap('#cashier_result_tv_c2c_finish','红包已包好，请分享',1800);
    await u.wait('发红包','手机号转钱');
    await u.tap('#iv_transfer_money_account_back','发红包',1600);await u.waitFront(a);u.expectHome(a,after);
    s.evidence='已从系统分享面板读取原链接，仅用于本机换号。未发给社交联系人。';
  },true);
  await s.stage('proof',async()=>{
    const proof=await receipt(u,a,'现金红包-发出群红包',false,after,since,false,amount);
    s.captureCheckpoint('本次发群红包支出凭证');
    await exitReceipt(u);u.expectHome(a,after);
    const data=loadData(),owner=data.find(x=>x.id===a.id);
    guard(owner?.verified&&!owner.skip&&owner.fields.walletId===a.fields.walletId&&owner.fields.balance===a.fields.balance,'登记钱包资料变化');
    book.settle(after,proof);
    owner.fields.balance=(after/100).toFixed(2);saveData(data);
  });
  await s.stage('receive',async()=>{
    await withReader(u,async()=>trialSwitch(s,b));
    u.expectHome(b,s.targetBalance);
    s.captureCheckpoint('领取前另一账号的本行钱包和余额');
    await openLocalPacket(u,link);
    if(unsupportedPacket(u)){
      await openPacketApp(u);
      guard(false,'本机浏览器提示不支持打开此链接。请核对原单，不下载应用，不重复发放');
    }
    guard(false,'需核实原链接的领取结果、份额与入账，禁止重复发放');
  },true);
}
