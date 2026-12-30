import type {Session} from './sitRun.ts';
import {guard,check,SitDevice,walletMatches} from './sitDevice.ts';

export function orderOwner(u:SitDevice) {
  const candidates=u.accounts.filter(a=>a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='2'
    &&a.fields.autoTopupCount==='2'&&/^\d{16,19}$/.test(a.fields.cardNo));
  guard(candidates.length===1,'未核实唯一的双卡随用随充浙商银行二类钱包');
  return candidates[0];
}
const menu='银行卡扣款管理';
const title='随用随充设置';
const tips='拖动银行卡可调整银行卡扣款顺序';
export function cardListPage(u:SitDevice) {
  if(!u.focus.endsWith('H5Activity')||!u.has(menu,'银行卡管理'))return false;
  const controls=u.nodes.filter(n=>/^(?:\+\s*)?绑定银行卡$/.test(n.label));
  if(controls.length===1)return true;
  // 部分 H5 版本会同时暴露按钮及同一位置的文字，只接受一个可点击按钮。
  const buttons=controls.filter(n=>n.attrs.class==='android.widget.Button');
  const button=buttons[0];
  return buttons.length===1&&button.attrs.clickable==='true'&&controls.every(n=>n===button||
    n.label===button.label&&n.attrs.class==='android.widget.TextView'&&n.attrs.clickable==='false'&&
    n.bounds.every((v,i)=>v===button.bounds[i]));
}
export function emptyCardPage(u:SitDevice) {
  return u.focus.endsWith('H5Activity')&&u.has('银行卡管理','返回')&&u.all('返回').length===1&&
    u.nodes.every(n=>!n.label||n.label==='银行卡管理'||n.label==='返回');
}
// 未绑卡页有同名标题和按钮。只允许 052 从已核实的空卡页查看协议。
export function unboundCardPage(u:SitDevice){
  const title='绑定银行卡',hint='支持多家常用银行，随用随充更方便';
  if(!u.focus.endsWith('H5Activity')||!u.has('银行卡管理','返回',hint)||u.all('返回').length!==1||
    u.nodes.some(n=>n.label&&!['银行卡管理','返回',title,hint].includes(n.label)))return false;
  const hits=u.all(title);
  return hits.length===2&&hits.some(n=>n.attrs.class==='android.widget.TextView'&&n.attrs.clickable==='false')&&
    hits.some(n=>n.attrs.class==='android.widget.Button'&&n.attrs.clickable==='true'&&n.attrs.enabled!=='false');
}
export async function openCards(s:Session) {
  const u=s.ui;
  const ready=()=>cardListPage(u)||s.id==='CASE-052'&&unboundCardPage(u);
  await u.openBack(s.target);
  await u.tap('银行卡管理','更多功能',2100);
  for(let i=0;i<(s.id==='CASE-144'?9:4)&&!ready();i++)await u.refresh(800);
  if(emptyCardPage(u)){
    // 只有从未操作过的空白列表才重新进一次，任何排序或开关动作都不重放。
    guard(!s.changed,'卡序变化后不自动重开列表');
    await u.tap('返回','银行卡管理',1450);await u.wait('更多功能','银行卡管理');
    guard(u.one('#main_back_iv_top_logo').label==='浙商银行'&&
      walletMatches(s.target.fields.walletId,u.one('~钱包编号').label),'空白列表返回后钱包身份不符');
    await u.tap('银行卡管理','更多功能',2450);
    await u.until(ready,'重进银行卡管理后仍未显示卡片',4);
  }
  guard(ready(),'未确认本行银行卡管理页及唯一绑定入口');
}
function cards(s:Session) {
  const u=s.ui;
  guard(cardListPage(u),'银行卡管理页面不符');
  const list=u.nodes.filter(n=>/(储蓄卡|借记卡|信用卡)/.test(n.label));
  guard(list.length===2&&list.every(n=>n.label.startsWith('浙商银行,储蓄卡,')),'仅允许两张浙商银行储蓄卡');
  const ids=list.map(n=>n.label.replace(/\D/g,'').slice(-4)).sort();
  guard(new Set(ids).size===2&&ids.every(v=>v.length===4)&&ids.includes(s.target.fields.cardNo.slice(-4)),
    '两张卡尾号不唯一或与指定已绑卡不符');
  return ids.join();
}
export function orderState(u:SitDevice,pair:string) {
  const rows=u.all('#tv_card_tail'),grips=u.all('#bankcard_iv_drag'),toggles=u.all('#bankcard_sw_open');
  const names=u.all('#tv_card_name');
  const tails=rows.map(n=>n.label.replace(/\D/g,''));
  guard(u.focus.endsWith('BankCardChargebackActivity')&&u.has(title,'已开启随用随充',tips)&&
    names.length===2&&names.every(n=>n.label==='浙商银行储蓄卡')&&
    rows.length===2&&grips.length===2&&toggles.length===2&&new Set(tails).size===2&&
    tails.every(v=>v.length===4)&&[...tails].sort().join()===pair&&toggles.every(n=>n.attrs.checked==='true'),
    '随用随充页面、卡片或原开启状态不符');
  const x=Math.floor((grips[0].bounds[0]+grips[0].bounds[2])/2);
  const y=grips.map(n=>Math.floor((n.bounds[1]+n.bounds[3])/2));
  const layout=u.calibration.cards;
  guard(x>0&&x<u.view.width&&y[0]>layout.offset&&y[1]>y[0]+layout.minGap&&y[1]<u.view.height&&rows[1].bounds[1]>rows[0].bounds[1]&&
    grips.every((g,i)=>g.bounds[0]===grips[0].bounds[0]&&g.bounds[2]===grips[0].bounds[2]&&
      g.attrs.enabled!=='false'&&toggles[i].bounds[2]<x&&Math.abs(rows[i].bounds[1]-y[i])<layout.rowTolerance),
    '不能安全区分排序手柄与开关，拒绝拖动');
  return {order:tails.join(),x,y};
}
async function enter(s:Session,pair:string) {
  const u=s.ui;
  await u.wait(menu,'银行卡管理');
  if(!u.has(title))await u.tap(menu,'银行卡管理',1100);
  await u.wait(title,menu);
  await u.tap(title,menu,1550);
  await u.until(()=>u.has(tips)&&u.all('#tv_card_tail').length===2,'未见可拖动的双卡扣款顺序',5);
  return orderState(u,pair).order;
}
export async function backToCards(u:SitDevice) {
  if(u.has(title,tips))await u.back(title);
  await u.wait(menu);
  if(u.has(title,'取消')&&cardListPage(u))await u.tap('取消',menu);
  else if(u.has(title)&&!cardListPage(u))await u.back(menu);
  await u.until(()=>cardListPage(u),'返回后未确认唯一绑定入口');
}
export async function readOrder(s:Session){
  const pair=cards(s);
  return {pair,order:await enter(s,pair)};
}
export async function repeatOrder(s:Session,pair:string) {
  await backToCards(s.ui);
  guard(cards(s)===pair,'退出后绑定卡集合变化');
  return enter(s,pair);
}
// 扣款页刚重开可能仍显示前一次快照。只重新读取列表，不重复拖动。
async function persisted(s:Session,pair:string,expected:string) {
  for(let i=0;i<3;i++){
    if(i)await s.ui.refresh(1700);
    if(await repeatOrder(s,pair)===expected){
      s.evidence='第 '+(i+1)+' 次重进确认指定已绑卡在第 '+(expected.startsWith(s.target.fields.cardNo.slice(-4))?1:2)+' 位，两卡均已开启。';
      return true;
    }
  }
  return false;
}
async function drag(u:SitDevice,pair:string,from:string,to:string) {
  const {x,y,order}=orderState(u,pair);
  guard(order===from,'拖动前卡序已变化');
  // 手柄需要长按。固定竖直方向，从第二张卡的手柄拖到第一张，避开两个开关。
  const layout=u.calibration.cards;
  u.input('draganddrop',String(x),String(y[1]),String(x),String(y[0]-layout.offset),String(layout.dragMs));
  await u.refresh(1850);
  for(let poll=0;poll<2&&orderState(u,pair).order===from;poll++)await u.refresh(680);
  check(orderState(u,pair).order===to,'拖动后次序没有按预期调换');
}
// 原单失败后的现场恢复也走相同的顺位校验。只在两张原卡的位置恰好颠倒时拖动一次。
export async function restoreOrder(s:Session,pair:string,before:string){
  const u=s.ui,after=before.split(',').reverse().join();
  const state=orderState(u,pair).order;
  guard(state===after||state===before,'现场卡序不可确认，未继续拖动');
  if(state===after)await drag(u,pair,after,before);
  check(await persisted(s,pair,before),'未确认两张卡原顺序已恢复');
  s.changed=false;
}
export async function cardOrder(s:Session,pay?:(order:string)=>Promise<void>) {
  const u=s.ui;
  let pair='',before='',after='';
  if(!pay)await s.stage('owner',async()=>{
    if(s.origin!==s.target){
      s.journal.begin(s.runId,s.id,'SWITCH');
      await u.logout(s.origin);await u.login(s.target);
    }
    u.expectHome(s.target,s.targetBalance);
  });
  try{
    await s.stage('cards',async()=>{
      await openCards(s);
      pair=cards(s);
      before=await enter(s,pair);
      after=before.split(',').reverse().join();
      s.evidence='浙商银行两张储蓄卡尾号不同，均已开启。指定已绑卡原为第 '+(before.startsWith(s.target.fields.cardNo.slice(-4))?1:2)+' 张。';
    });
    await s.stage('sort',async()=>{
      if(!s.journal.started)s.journal.begin(s.runId,s.id,'ORDER');
      // 用指定已绑卡的位置描述基线，报告和恢复记录均不写卡号。
      s.journal.order(s.runId,before.startsWith(s.target.fields.cardNo.slice(-4))?1:2);
      s.changed=true;
      await drag(u,pair,before,after);
    });
    await s.stage('check',async()=>check(await persisted(s,pair,after),'退出并重进后未保留新顺序'));
    if(pay){
      await backToCards(u);
      guard(cards(s)===pair,'付款前卡集合不符');
      await u.tap('返回',menu,1250);await u.front();u.expectHome(s.target,s.targetBalance);
      await pay(after);
    }
  }finally{
    if(s.changed)await s.stage('reset',async()=>{
      u.read();
      if(pay&&u.has('#ll_pay_and_collect')){
        u.expectHome(s.target,s.targetBalance);await openCards(s);
        guard(cards(s)===pair,'付款后双卡集合不符');
      }
      if(!u.has(tips)&&u.has(menu))await enter(s,pair);
      await restoreOrder(s,pair,before);
      s.evidence+=pay?'已核对原顺位和两张卡的授权状态。':'两张卡均在原位置，未发起扣款。';
    });
    if(!s.changed&&!pair&&emptyCardPage(u)){
      await u.tap('返回','银行卡管理',1300);await u.front();u.expectHome(s.target,s.targetBalance);
    }else if(u.has(tips)||u.has(menu)){
      await backToCards(u);
      if(pair)check(cards(s)===pair,'退出前绑卡信息变化');
      await u.tap('返回',menu,1200);await u.front();u.expectHome(s.target,s.targetBalance);
    }
  }
}
