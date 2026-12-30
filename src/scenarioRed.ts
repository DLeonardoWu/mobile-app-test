import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {cents,check,guard,SitDevice} from './sitDevice.ts';
import {visualMatch} from './sitVisual.ts';
import {packetMinimum} from './b13Draft.ts';
import {returnFromScenario} from './independentRun.ts';
import {checkCard} from './fundsRun.ts';
import {amountKeysReady} from './sitKeyboard.ts';

const cash='现金红包',main='RedPacketMainActivity',editor='SendRedPacketActivity';
const group='群红包',single='专属红包',help='现金红包介绍',rules='使用规则',prefs='红包领取设置';
const qty='#et_lucky_red_packet_number',amount='#et_lucky_red_packet_total_amount',total='#tv_lucky_red_packet_total_amount';
const nav='#tv_red_packet_navigation_tab',back='#iv_send_red_packet_back',unclaimed='未领取的将在24小时退回';
const modes={
  '拼手气':['lucky','领取金额随机生成'],
  '拼手速':['speed','领取金额先到多得'],
  '平均金额':['average','领到红包的好友金额相同']
};
type Mode=keyof typeof modes;

function tab(u:SitDevice,key:string){
  return u.focus.endsWith(editor)&&u.has(group,single,back)&&
    u.all(nav).filter(n=>n.attrs.selected==='true').length===1&&u.one(key).attrs.selected==='true';
}
export async function enter(s:Session){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);
  await u.tap('#ll_transfer','#ll_pay_and_collect',1320);await u.wait('手机号转钱','发红包');
  guard(u.focus.endsWith('TransferMoneyActivity')&&u.one('#tv_transfer_money_account_send_red_packet').label==='发红包','未核实转钱包中的发红包入口');
  await u.tap('#tv_transfer_money_account_send_red_packet','手机号转钱',1200);
  await u.wait(group,single,'现金红包记录','红包规则');
  guard(u.focus.endsWith(editor)&&u.has(back),'未打开现金红包编辑页');
  if(tab(u,single)){
    guard(u.one('#et_exclusive_red_packet_account').label==='发给谁'&&u.has('填写金额')&&
      cents(u.one('#tv_exclusive_red_packet_total_amount').label)===0,'专属红包有已有内容，不切换或覆盖');
  }
}
export async function dismissCashGuide(u:SitDevice){
  // 初次进入服务时的两步引导会展示消费红包，不把它当成现金红包记录。
  for(const step of ['点击可以收红包发红包了','点击查看红包详情']){
    const tip=u.one('#tv_service_redpacket_detail').label.replace(/\s/g,'');
    if(step==='点击可以收红包发红包了'&&tip==='点击查看红包详情')continue;
    guard(u.focus.endsWith('MainActivity')&&u.has('#nav_service_item',cash,'消费红包','#introdutionview')&&
      tip===step&&u.one('#tv_next_introdution').label==='下一步','服务引导内容未确认，未继续');
    await u.tap('#tv_next_introdution','#tv_service_redpacket_detail',1350);
  }
  await u.until(()=>u.has('返回','更多','消费红包')||u.has('#nav_service_item',cash)&&!u.has('#introdutionview'),
    '引导结束后没有返回服务页或消费红包',5);
  if(u.focus.endsWith('H5Activity')&&u.has('返回','消费红包','更多')){
    await u.tap('返回','消费红包',1250);await u.wait('#nav_service_item',cash);
  }
  guard(!u.has('#introdutionview')&&!u.has('#tv_service_redpacket_detail'),'红包引导未关闭');
}
async function hub(s:Session){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);
  await u.tap('#nav_service_item','#ll_pay_and_collect',1300);await u.wait('#nav_home_item',cash,'消费红包');
  if(u.has('#introdutionview')||u.has('#tv_service_redpacket_detail'))await dismissCashGuide(u);
  // 登录后服务页的通知区可能重新排版。两次定位一致才点击，避免命中相邻的消费红包。
  let box=u.one(cash).bounds.join();
  await u.refresh(850);
  if(u.has(cash)&&u.one(cash).bounds.join()!==box){box=u.one(cash).bounds.join();await u.refresh(850);}
  guard(u.focus.endsWith('MainActivity')&&u.has('消费红包','#nav_service_item')&&
    u.one(cash).id==='tv_title'&&u.one(cash).bounds.join()===box,'现金红包入口不稳定或无法与消费红包区分');
  await u.tap(cash,'#nav_home_item',1650);
  await u.until(()=>u.has(help,'关闭')||u.has('我的红包','#cardviewReceiveHistory'),
    u.has('#nav_service_item')?'仍在服务页，未进入现金红包':'未载入现金红包服务或当前账号没有年度汇总',5);
  guard(u.focus.endsWith(main),'未进入现金红包主页');
  if(u.has(help,'关闭'))await u.tap('#common_image_view_cancel',help,1000);
  await u.wait('我的红包',cash,'#cardviewSendHistory','#title_right_ly');
}
async function menu(u:SitDevice){
  guard(u.focus.endsWith(main)&&u.has('我的红包',cash),'未确认现金红包首页');
  await u.tap('#title_right_ly','我的红包',970);await u.wait(help,prefs,'取消');
}
export function distribution(u:SitDevice,mode:Mode){
  guard(u.focus.endsWith(main)&&u.has(help,'关闭',group,'~红包分享链接'),'未打开应用内的群红包说明');
  check(u.nodes.some(n=>n.label.startsWith('【'+mode+'】')&&n.label.includes(modes[mode][1])),
    mode+'的领取规则不符');
}
async function intro(s:Session,mode:Mode){
  const u=s.ui;
  await hub(s);await menu(u);await u.tap(help,'取消',1150);
  await u.wait(help,'关闭',group);
  distribution(u,mode);
  await u.tap('#common_image_view_cancel',help,970);await u.wait('我的红包','#redCrItemButton');
  guard(u.one('#redCrItemButton').label==='去发送'&&u.one('#redCrItemButton').bounds[3]<u.one('#redZrItemButton').bounds[1],
    '群红包和专属红包入口未区分');
  await u.tap('#redCrItemButton','我的红包',1250);await u.wait(group,qty,amount);
}
export function groupPage(u:SitDevice,mode:Mode){
  guard(tab(u,group)&&u.has('个数',qty,amount,total)&&u.one('#btn_send_lucky_red_packet').label==='塞进红包',
    '未确认群红包编辑页，未输入');
  const active=Object.values(modes).filter(([key])=>u.has('#iv_'+key+'_red_packet_selected'));
  check(active.length===1&&active[0]===modes[mode]&&
    u.one('#tv_lucky_red_packet_total_amount_title').label===(mode==='平均金额'?'单个金额':'总金额'),
    '选中类型或金额口径错误');
}
export function verifyDraft(u:SitDevice,mode:Mode,count:number,value:string){
  groupPage(u,mode);
  const expected=cents(value)*(mode==='平均金额'?count:1);
  check(u.one(qty).label===String(count)&&u.one(amount).label===value&&
    u.one(total).label===(expected/100).toFixed(2)&&u.has('红包总金额'+(expected/100).toFixed(2)+'元'),
    '个数、编辑金额或红包合计与按分计算的预期不符');
  return expected;
}
function blank(u:SitDevice){
  guard(tab(u,group)&&u.one(qty).label.startsWith('发单个好友可填')&&u.one(amount).label==='填写金额'&&
    u.one(total).label==='0.00','群红包草稿不为空，未更改');
}
export async function fill(u:SitDevice,mode:Mode,count:1|2,value:string){
  guard(/^\d{1,3}\.\d\d$/.test(value)&&amountKeysReady(u.calibration,value),'未核实金额或键盘，未输入');
  groupPage(u,mode);blank(u);
  await u.tap(qty,'个数',940);
  guard(tab(u,group)&&u.one(qty).attrs.focused==='true','红包个数未获焦');
  u.input('keyevent','KEYCODE_'+count);await u.refresh(650);
  guard(tab(u,group)&&u.one(qty).label===String(count)&&u.one(amount).label==='填写金额','红包个数回读不符');
  await u.tap(amount,'个数',1150);
  groupPage(u,mode);
  // 系统文本输入可能滤掉小数点。只在确认焦点、数字键盘和提交按钮边界后点数字区。
  guard(u.one(amount).attrs.focused==='true'&&u.one(amount).label==='填写金额'&&
    u.one('#btn_send_lucky_red_packet').bounds[3]<u.calibration.amount.top&&visualMatch(u,'amount'),
    '未确认红包金额编辑框与键盘，已停止输入');
  await u.keys('amount',value);await u.refresh(900);
  return verifyDraft(u,mode,count,value);
}
export async function prepareGroup(s:Session,count:1|2,value:string){
  const u=s.ui,mode=modeFor(s.id);
  guard(/^CASE-14[6-9]$/.test(s.id)&&u.calibration.id==='vivo-v2133a-4239'&&
    s.target===s.origin&&s.target.fields.walletId.endsWith('6848'),'群红包仅限已核实的本行发放账号');
  await enter(s);
  if(!tab(u,group))await u.tap(group,'红包规则',1180);
  blank(u);
  if(!u.has('#iv_'+modes[mode][0]+'_red_packet_selected'))await u.tap(mode,'个数',1050);
  const sum=await fill(u,mode,count,value);
  guard(sum>0&&sum<=200&&s.targetBalance>=sum&&visualMatch(u,'amount')&&u.one(amount).attrs.focused==='true',
    '群红包金额、余额或按键区域不符');
  u.tapPoint(u.calibration.funds!.dismiss);
  await u.refresh(1100);
  guard(u.one(amount).attrs.focused==='false'&&verifyDraft(u,mode,count,value)===sum,'群红包合计变化');
  return sum;
}
const groupDraft:Scenario={
  async inspect(s){
    const u=s.ui;
    if(s.id==='CASE-144'){
      guard(s.target.id==='sit-huangpeng'&&s.target.fields.boundCardCount==='1'&&s.targetBalance>=0&&s.targetBalance<19999,
        '需要余额在红包单笔范围内的已登记本行单卡钱包');
      await checkCard(u,s.target,s.targetBalance,()=>s.captureCheckpoint('核实本行单卡及余额不足样本'));
      await u.waitFront(s.target);
    }
    if(s.id==='CASE-144'){
      await enter(s);
      if(!tab(u,group))await u.tap(group,'红包规则',1180);
    }else await intro(s,modeFor(s.id));
    blank(u);
  },
  async exercise(s){
    const u=s.ui,mode=modeFor(s.id),short=s.id==='CASE-144';
    const value=short?((s.targetBalance+1)/100).toFixed(2):'0.03';
    if(!u.has('#iv_'+modes[mode][0]+'_red_packet_selected'))await u.tap(mode,'个数',920);
    const sum=await fill(u,mode,short?1:2,value);
    if(short)check(sum-s.targetBalance===1,'草稿与可用余额差不符合预期');
    s.evidence=(short?'本行唯一已绑储蓄卡已核实，草稿超出钱包余额一分':
      mode+'领取说明匹配。2 个红包，合计 '+(sum/100).toFixed(2)+' 元')+'。未点塞进红包，未付款、分享或领取。';
  }
};
export const modeFor=(id:string):Mode=>id==='CASE-147'?'拼手速':id==='CASE-148'?'平均金额':'拼手气';

async function documentPage(u:SitDevice){
  await u.tap('#tv_red_packet_rules','现金红包记录',1480);await u.wait(rules,'返回','~现金红包');
  guard(u.focus.endsWith('H5Activity'),'不是红包使用规则页');
}
export function packetRules(u:SitDevice,id:string){
  const has=(...tokens:string[])=>u.nodes.some(n=>tokens.every(t=>n.label.includes(t)));
  if(id==='CASE-143'){
    check(has('现金红包的领取有效期为24小时','超过24小时','未领取','原路退回至发红包的付款钱包'),
      '退款时限、条件或去向不一致');
  }else if(id==='CASE-145'){
    check(has('专属红包','登录数字人民币','领取提醒弹窗','开')&&has('手机号','专属红包','注册','开通钱包'),
      '专属红包领取提醒或手机号归属说明缺失');
  }else{
    guard(id==='CASE-149','未登记的领取规则');
    check(has('社交平台','授权登录的手机号未注册','注册','开通钱包','领取群红包')&&
      has('已注册','没有可用钱包','新开通钱包领取红包'),'未注册或已注册无钱包的群红包领取条件错误');
  }
}
export function receiving(u:SitDevice,phone:string){
  guard(u.focus.endsWith('ReceiveRedPacketWalletListActivity')&&u.has(prefs,'将按以下顺序领取红包','长按拖动调整顺序')&&
    u.one('#wallet_name').label==='浙商银行钱包('+phone.slice(-4)+')','未核实唯一的本行红包领取钱包及手机尾号');
}
const directions:Scenario={
  async inspect(s){
    const u=s.ui;
    if(s.id==='CASE-145'){
      await hub(s);await menu(u);await u.tap(prefs,'取消',1270);
      await u.wait(prefs,'#wallet_list');receiving(u,s.target.fields.phone);return;
    }
    await enter(s);
    if(s.id==='CASE-143'){
      if(!tab(u,single))await u.tap(single,'红包规则',1060);
      check(tab(u,single)&&u.one('#tv_exclusive_red_packet_back').label===unclaimed,'专属红包退回时间提示不符');
      await u.tap(group,'红包规则',1100);
      check(tab(u,group)&&u.one('#tv_lucky_red_packet_back').label===unclaimed,'群红包退回时间提示不符');
    }else{
      await documentPage(u);
      check(u.nodes.some(n=>n.label.includes('社交平台')&&n.label.includes('群红包')&&n.label.includes('分享的红包链接')),
        '缺少群红包领取渠道和分享链接说明');
    }
  },
  async exercise(s){
    const u=s.ui;
    if(s.id==='CASE-145'){
      await u.tap('#title_left_ly',prefs,1200);await u.wait('我的红包','#redZrItemButton');
      guard(u.one('#redZrItemButton').label==='去发送'&&u.has(single,'发给指定手机联系人'),'未核实专属红包入口');
      await u.tap('#redZrItemButton','我的红包',1250);await u.wait('红包规则','输入或选取手机号');
      check(tab(u,single)&&u.one('#et_exclusive_red_packet_account').label==='发给谁','未选中专属红包或预填了联系人');
    }
    if(s.id!=='CASE-149')await documentPage(u);
    else await u.swipe(true,rules);
    packetRules(u,s.id);
    s.evidence=s.id==='CASE-143'?'专属和群红包都提示 24 小时，使用规则说明超时未领取原路退至付款钱包。缺退款 11 订单。':
      s.id==='CASE-145'?'领取钱包与本行手机号尾号相符，专属红包按手机号发送，登录后有领取提醒说明。未填写联系人或领取。':
      '已核实社交群分享链接、未注册手机号及已注册无可用钱包的两类领取指引。未验证预占和领取。';
  }
};
type Stat={year:string;sent:number[];received:number[]};
const stats=new WeakMap<Session,Stat>();
export function packetStat(text:string,send:boolean,detail:boolean){
  const dir=send?'发出':'收到',prefix=detail?'共'+dir+'红包':dir;
  const amount=text.replace(/\s/g,'');
  const pair=amount.slice(prefix.length).match(detail?/^(\d+)个[,，]([\d,]+(?:\.\d{1,2})?)元$/:/^(\d+)个[,，]共([\d,]+(?:\.\d{1,2})?)元$/);
  guard(amount.startsWith(prefix)&&pair,'现金红包年度汇总方向或金额格式不明');
  return [Number(pair[1]),cents(pair[2])];
}
const history:Scenario={
  async inspect(s){
    await hub(s);
    const u=s.ui;
    const year=u.one('#cardviewTimeYear').label;
    guard(/^20\d{2}年$/.test(year),'未确认现金红包记录年份');
    const sent=packetStat(u.one('#cardviewSendHistory').label,true,false);
    const received=packetStat(u.one('#cardviewReceiveHistory').label,false,false);
    stats.set(s,{year,sent,received});
    s.evidence='已核实本行'+s.target.fields.walletLevel+'钱包。'+year+'现金红包发出 '+sent[0]+' 个，收到 '+received[0]+' 个。';
  },
  async exercise(s){
    const u=s.ui,stat=stats.get(s);
    guard(stat,'缺少红包汇总基准');
    await u.tap('#cardviewReceiveHistory','我的红包',1500);
    for(const send of [false,true]){
      if(send)await u.tap('我发出的','我收到的',1340);
      const prefix=send?'~共发出红包':'~共收到红包';
      await u.wait('我收到的','我发出的',cash,stat.year,prefix);
      guard(u.focus.endsWith('H5Activity'),'不是现金红包记录页');
      const actual=packetStat(u.one(prefix).label,send,true),expected=send?stat.sent:stat.received;
      check(actual[0]===expected[0]&&actual[1]===expected[1],'现金红包首页及明细的同年个数或金额不符');
    }
    s.evidence=stat.year+'现金红包汇总与明细一致，发出 '+stat.sent[0]+' 个，收到 '+stat.received[0]+' 个。';
  }
};
export async function leaveRed(u:SitDevice){
  if(u.focus.endsWith(editor)&&u.has(back,group,single)){
    await u.tap(back,group,1210);return true;
  }
  if(u.focus.endsWith('ReceiveRedPacketWalletListActivity')&&u.has(prefs,'#title_left_ly')){
    await u.tap('#title_left_ly',prefs,1220);return true;
  }
  if(u.focus.endsWith(main)){
    if(u.has(help,'#common_image_view_cancel'))await u.tap('#common_image_view_cancel',help,1100);
    else if(u.has(prefs,'取消'))await u.tap('取消',prefs);
    else if(u.has('我的红包',cash,'#title_left_ly'))await u.tap('#title_left_ly','我的红包',1150);
    else return false;
    return true;
  }
  if(u.focus.endsWith('H5Activity')&&u.has('返回')&&(u.has(rules,'~现金红包')||u.has(cash,'我收到的','我发出的'))){
    await u.tap('返回',u.has(rules)?rules:'我收到的',1220);return true;
  }
  return false;
}
const packetBoundary:Scenario={
  sensitive:['exercise'],
  async inspect(s){
    guard(s.targetBalance>=1,'原钱包余额不足一分');
    if(s.id==='CASE-141'){await enter(s);return;}
    await history.inspect(s);await history.exercise(s);
    s.captureCheckpoint('本年度现金红包发送统计');
    await returnFromScenario(s);
  },
  async exercise(s){
    if(s.id!=='CASE-141')await enter(s);
    await packetMinimum(s);
  }
};
export const redScenarios:Record<string,Scenario>={
  'CASE-143':directions,'CASE-145':directions,'CASE-149':directions,'CASE-150':packetBoundary,'CASE-151':packetBoundary,
  'CASE-141':packetBoundary,'CASE-144':groupDraft,'CASE-146':groupDraft,'CASE-147':groupDraft,'CASE-148':groupDraft
};
