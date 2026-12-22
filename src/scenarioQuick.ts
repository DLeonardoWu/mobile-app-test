import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {guard,check,SitDevice} from './sitDevice.ts';
import {sleep} from './executor.ts';
import {visualMatch} from './sitVisual.ts';

const page='钱包快付管理',home='SubWalletManagerHomeActivity',list='MerchantListActivity',choose='ChooseWalletActivity';
const store='商户平台',pay='支付平台',browse='可开通',merchant='#subwallet_tv_merchant_name';
const account='支付平台（要求实名一致、手机号一致）21',dual='双平台（实名一致手机号一致）23';
const catalog='选择数字钱包',approval='获取您钱包关联的实名信息',agree='要求实名一致开通钱包快付';
type Platform=typeof store|typeof pay;
function isStore(u:SitDevice,platform:Platform){
  return u.focus.endsWith(list)&&u.has(store,pay,browse,'#subwallet_iv_back')&&
    u.one(platform).attrs.selected==='true'&&u.one(platform===pay?store:pay).attrs.selected==='false';
}
export function merchantRow(u:SitDevice,platform:Platform,name:string){
  guard(isStore(u,platform),'商户分组不明确');
  const matches=u.all(merchant).filter(n=>n.label===name);
  guard(matches.length===1&&!/银行/.test(name),'未找到对应平台唯一指定的测试商户，未选其他机构');
  const box=matches[0].bounds;
  const items=u.all('#subwallet_rl_item_merchant').filter(r=>r.attrs.clickable==='true'&&
    r.bounds.every((x,i)=>i<2?x<=box[i]:x>=box[i]));
  guard(items.length===1,'商户列表项与名称不唯一');
  return matches[0];
}
async function switchTab(u:SitDevice,target:Platform){
  const current=target===store?pay:store;
  guard(isStore(u,current),'切换前商户平台不明');
  await u.tap(target,browse,1180);
  await u.until(()=>isStore(u,target)&&u.has(merchant),'目标平台没有商户列表');
}
async function manage(s:Session){
  const u=s.ui;
  if(s.id==='CASE-217'){
    await u.openBack(s.target);await u.tap(page,'浙商银行',1510);
  }else{
    await u.my(s.target);
    guard(u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1'&&u.one('#tv_me_fast').label===page,
      '未确认唯一软钱包或我的快付入口');
    await u.tap('#tv_me_fast','软钱包',1500);
  }
  if(u.has('一键开通钱包快付','不同意'))await u.tap('不同意','一键开通钱包快付',1380);
  guard(u.focus.endsWith(home),'未进入快付管理');
  // 轮播区域会导致整棵控件树为空。校验标题、可开通家数、查看所有和一键开通四处，不点轮播商户或授权。
  // 动画或首帧加载期间只复读画面，绝不重放点击。
  for(let attempt=0;!visualMatch(u,'quick');attempt++){
    guard(attempt<2,'未确认本版本快付页的 16 家可开通、查看所有与一键开通位置');
    await sleep(950);
  }
  const empty=visualMatch(u,'empty');
  guard(visualMatch(u,'quick'),'快付页面布局发生变化，未打开列表');
  u.tapPoint(u.calibration.points.quickBrowse);await u.refresh(1480);
  await u.until(()=>isStore(u,store)&&u.has(merchant),'未打开可开通的商户平台目录');
  return empty;
}
const browseList:Scenario={
  async inspect(s){
    const u=s.ui,empty=await manage(s);
    merchantRow(u,store,s.id==='CASE-216'?'虚拟推送':'双平台');
    s.evidence=(s.id==='CASE-216'?'我的':'本行卡背')+'显示一键开通和可开通 16 家。'+
      (empty?'已开通栏明确为暂无。':'未根据推荐列表推断签约状态。')+'已核实商户平台测试项。';
  },
  async exercise(s){
    const u=s.ui,mine=s.id==='CASE-216';
    await switchTab(u,pay);
    merchantRow(u,pay,mine?account:'双平台');
    if(mine){await switchTab(u,store);merchantRow(u,store,'虚拟推送');}
    s.evidence=(mine?'支付平台实名条件测试项及切回商户平台后的虚拟推送项匹配':'两类平台均查到双平台商户，分别核对选中标签')+'。未点一键开通或选择授权。';
  }
};
export function chosen(u:SitDevice,name:string,phone:string,walletName='浙商银行钱包'){
  guard(u.focus.endsWith(choose)&&u.has(catalog,'#title_left_ly')&&
    u.one('#subwallet_cw_merchantname').label===name&&u.one('#subwallet_cw_subwalletname').label==='添加数字人民币钱包到'+name+'使用'&&
    u.one('#subwallet_wallet_item_icon').label==='浙商银行'&&u.one('#subwallet_wallet_name').label===walletName&&
    u.one('#subwallet_wallet_suffix').label==='('+phone.slice(-4)+')','商户名、钱包、机构或手机尾号与登记不一致');
  const row=u.one('#subwallet_rl_item_choose');
  guard(row.attrs.clickable==='true','本行钱包不可选');
  return row;
}
async function openSample(s:Session,platform:Platform,name:string){
  const u=s.ui;
  await manage(s);
  if(platform===pay)await switchTab(u,pay);
  // 两个平台都存在名称相似的商户。按平台、列表名和后续全名分别核实。
  const paired=platform===store&&name===dual;
  const alias=paired?'双商平23':name;
  if(paired&&isStore(u,store)&&!u.has(alias))await u.swipe(true,browse);
  await u.until(()=>isStore(u,platform)&&u.has(alias),'指定商户不在所选平台',3);
  u.touch(merchantRow(u,platform,alias));await u.refresh(1480);
  await u.wait(catalog,'#subwallet_cw_merchantname');
  chosen(u,name,s.target.fields.phone,beforeName.get(s));
}
export function verifyOffer(u:SitDevice,shared:boolean){
  guard(u.focus.endsWith(choose)&&u.one('#tv_btn_reject').label==='拒绝'&&u.one('#tv_btn_allow').label==='同意',
    '未核实授权确认框，未触发授权');
  if(shared){
    const text=u.one('#tv_dialog_content').label;
    check(u.has(agree)&&u.one('#tv_merchant_name').label===dual&&text.includes(dual)&&
      text.includes('留存的实名信息需与浙商银行钱包实名信息一致')&&text.includes('证件'),
      '未显示双平台商户的本行实名一致性要求');
  }else{
    check(u.has(approval,'证件号码','手机号码')&&u.one('#tv_realName_auth_platform_apply_title').label.startsWith(account)&&
      u.one('#tv_realName_auth_tip_sub').label.includes('查询关联的'+account+'账号')&&
      u.one('#suwabllet_confirm_agreement').label.includes('《浙商银行数字钱包授权钱包快付服务协议》')&&
      u.one('#subwallet_confirm_cb').attrs.checked==='false','授权用途、协议机构或默认勾选状态不符');
  }
}
const apply:Scenario={
  sensitive:['exercise'],
  async inspect(s){await openSample(s,s.id==='CASE-204'?store:pay,s.id==='CASE-202'?account:dual);},
  async exercise(s){
    const u=s.ui,shared=s.id!=='CASE-202';
    const row=chosen(u,shared?dual:account,s.target.fields.phone);
    guard(u.one('#pb').label==='第1步，共3步','当前不是三步授权的第一步，未进行选择');
    u.touch(row);await u.refresh(1600);await u.wait('同意','拒绝');
    verifyOffer(u,shared);
    s.evidence=(s.id==='CASE-204'?'商户平台分组。':'支付平台分组。')+(shared?'双平台商户要求实名与本行钱包一致':'核实普通实名申请、账号查询用途及未勾选的浙商银行协议')+'。未同意授权，未核验推送结果和权限。';
  }
};
const beforeName=new WeakMap<Session,string>();
const testMerchant='虚拟推送',upgradeName=dual,confirm='确认平台账号',upgradeTitle='开通钱包快付需升级实名钱包';
const targetName=(id:string)=>id==='CASE-201'?testMerchant:id==='CASE-205'?account:upgradeName;
export function anonymousPrompt(u:SitDevice,name:string,tail:string){
  guard(u.focus.endsWith(choose),'当前不是已核实的快付流程');
  if(name===testMerchant){
    guard(u.has(confirm,'#title_left_ly')&&u.one('#pb').label==='第2步，共3步','未确认平台账号步骤，停止操作');
    check(u.one('#subwallet_cw_merchantname').label===name&&u.one('#subwallet_cw_subwalletname').label==='确认开通钱包快付的'+name+'账号'&&
      u.one('#subwallet_confirm_tv_wallet').label.includes(tail)&&u.one('#subwallet_confirm_cb').attrs.checked==='false'&&
      u.one('#suwabllet_confirm_agreement').label.includes('《服务协议》')&&u.one('#subwallet_confirm_btn').label==='注册并开通',
      '匿名钱包复核、协议默认状态或注册入口错误');
  }else{
    guard(u.has('#tv_dialog_title','#tv_btn_reject','#tv_btn_allow'),'未识别实名升级提示');
    const payment=name===account;
    const branch=payment?u.one('#tv_dialog_content').label.includes(name)&&u.has('~姓名、证件类型、证件号码'):
      name===dual&&u.has('#cl_upgrade_push_dialog');
    check(branch&&u.one('#tv_dialog_title').label===upgradeTitle&&
      u.one('#tv_btn_reject').label===(payment?'拒绝':'取消')&&u.one('#tv_btn_allow').label==='升级钱包',
      '商户名称、升级要求或取消路径不符');
  }
}
const anon:Scenario={
  sensitive:['exercise'],
  async inspect(s){
    const u=s.ui,name=targetName(s.id);
    guard(s.target.fields.walletLevel==='四类'&&s.targetBalance===0,'需要本行专用匿名钱包');
    const names=u.nodes.filter(n=>/^SIT[A-Z0-9]{1,7}$/.test(n.label));
    guard(names.length===1,'无法核对专用钱包名称');
    beforeName.set(s,names[0].label);
    await openSample(s,s.id==='CASE-205'?pay:store,name);
    if(s.id!=='CASE-201')guard(u.has('#subwallet_need_bind_card_upgrade_tv','需绑卡升级'),'指定商户未显示绑卡升级条件');
  },
  async exercise(s){
    const u=s.ui,name=targetName(s.id);
    const row=chosen(u,name,s.target.fields.phone,beforeName.get(s));
    guard(u.one('#pb').label==='第1步，共3步','不是快付开通第 1 步');
    u.touch(row);await u.refresh(1600);
    await u.wait(s.id==='CASE-201'?confirm:upgradeTitle);
    anonymousPrompt(u,name,s.target.fields.phone.slice(-4));
    s.evidence=s.id==='CASE-201'?'虚拟推送商户进入第 2 步确认平台账号，钱包尾号匹配，协议未勾选，未注册或开通。':
      '已核对'+(s.id==='CASE-205'?pay:store)+'测试商户、需绑卡升级标识和升级实名提示。未点升级或同意授权。';
  }
};
export async function leaveQuick(u:SitDevice){
  if(u.focus.endsWith(choose)){
    if(u.has(confirm,'#title_left_ly','注册并开通')){
      await u.tap('#title_left_ly',confirm,1320);
    }
    if(u.has(upgradeTitle,'#tv_btn_reject','升级钱包')){
      const reject=u.one('#tv_btn_reject').label;
      guard(['拒绝','取消'].includes(reject),'未核实取消升级入口');
      await u.back(reject);
      if(u.has(upgradeTitle,'升级钱包',reject))await u.tap('#tv_btn_reject',upgradeTitle,1270);
    }
    if(u.has('#tv_btn_reject','拒绝','同意')){
      await u.back('拒绝');
      if(u.has('#tv_btn_reject','拒绝','同意'))await u.tap('#tv_btn_reject','拒绝',1280);
    }
    if(u.has(catalog,'#title_left_ly'))await u.tap('#title_left_ly',catalog,1200);
    guard(!u.focus.endsWith(choose),'没有确认退出钱包选择页，保留现场');return true;
  }
  if(u.focus.endsWith(list)&&u.has('#subwallet_iv_back',browse)){
    await u.tap('#subwallet_iv_back',browse,1140);return true;
  }
  if(u.focus.endsWith(home)){
    u.input('keyevent','KEYCODE_BACK');await u.refresh(1400);
    await u.until(()=>u.has('软钱包','#nav_home_item')||u.has('更多功能','浙商银行'),'没有返回我的或原卡背');
    return true;
  }
  return false;
}
export const quickScenarios:Record<string,Scenario>={
  'CASE-201':anon,'CASE-205':anon,'CASE-206':anon,
  'CASE-216':browseList,'CASE-217':browseList,'CASE-202':apply,'CASE-204':apply,'CASE-207':apply
};
