import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';
import {guard,check,SitDevice} from './sitDevice.ts';
import {loadConventions} from './data.ts';
import {cardListPage,openCards} from './cardOrder.ts';
import {openRecords,numberIn} from './fundsRun.ts';

const bank='浙商银行',menu='银行卡扣款管理',cards='银行卡管理';
const bindTitle='浙商银行数字人民币钱包绑定银行卡服务协议';
const exchangeTitle='浙商银行绑定银行卡兑换数字人民币业务服务协议';
const quick='免输卡号，快捷绑卡';
const fromBank='从浙商银行手机银行导入';
const digits=(v:string)=>v.replace(/\D/g,'');
export function registeredCard(s:Session) {
  const u=s.ui;
  const list=u.nodes.filter(n=>/(储蓄卡|信用卡|借记卡)/.test(n.label));
  const f=s.target.fields;
  guard(cardListPage(u)&&list.length===1&&f.boundCardCount==='1'&&/^\d{16,19}$/.test(f.cardNo)&&
    list[0].label.startsWith('浙商银行,储蓄卡,')&&digits(list[0].label).endsWith(f.cardNo.slice(-4)),
    '本行银行卡管理不是登记的唯一储蓄卡');
  return list[0];
}
async function openList(s:Session) {
  await openCards(s);
  return registeredCard(s);
}
const bind:Scenario={
  sensitive:['inspect'],
  async inspect(s){
    const u=s.ui,f=s.target.fields;
    await openList(s);
    guard(f.payPwd===loadConventions().payPwd&&/^\d{6}$/.test(f.payPwd),'缺少本行二类测试钱包的验证配置');
    await u.tap(u.has('绑定银行卡')?'绑定银行卡':'+ 绑定银行卡',menu,1400);
    await u.wait('绑定银行卡','请输入钱包支付密码','~当前输入0位');
    guard(u.focus.endsWith('H5Activity')&&digits(u.one('~浙商银行钱包(').label)===f.phone.slice(-4),'卡绑定业务或银行与登记不符');
    await u.keys('pwd',f.payPwd);await u.refresh(1900);
    await u.wait('绑定银行卡',quick,bank);
  },
  async exercise(s){
    const u=s.ui;
    guard(u.all(bank).length===1&&u.one(bank).attrs.class==='android.widget.Button','无法唯一确认浙商银行');
    await u.tap(bank,quick);await u.wait('选择绑卡方式',fromBank);
    await u.tap(fromBank,'选择绑卡方式',1450);
    await u.wait('银行卡服务协议','取消','同意并继续');
    check(u.has(bindTitle,exchangeTitle),'导入授权缺少本行指定协议');
    await u.tap('取消','同意并继续');
    if(u.has('选择绑卡方式'))await u.tap('取消','选择绑卡方式');
    await u.wait('绑定银行卡',quick,'返回');
    await u.tap('返回',quick,1450);await u.until(()=>cardListPage(u),'取消后未回到卡列表');
    registeredCard(s);
    s.evidence='从浙商银行手机银行导入时展示两份银行卡协议，取消后仍仅有原指定已绑卡。未调用外部银行应用。';
  }
};
const remove:Scenario={
  async inspect(s){
    const u=s.ui,card=await openList(s);
    u.touch(card);await u.refresh(1650);await u.wait('移除银行卡','浙商银行 储蓄卡',bindTitle);
    const button=u.one('移除银行卡');
    guard(u.focus.endsWith('H5Activity')&&button.attrs.class==='android.widget.Button'&&
      u.all('移除银行卡').every(n=>n.bounds[1]<button.bounds[3]&&n.bounds[3]>button.bounds[1])&&
      u.nodes.some(n=>digits(n.label).endsWith(s.target.fields.cardNo.slice(-4))),
      '卡片详情的移除按钮、登记尾号或位置不唯一');
  },
  async exercise(s){
    const u=s.ui;
    // 仅打开原表指定的二次确认页面。没有确认移除、提交或输密动作。
    await u.tap('移除银行卡',bindTitle,1250);
    await u.until(()=>u.has('取消')||u.has('~当前输入0位'),'未核实取消入口，不继续移除');
    if(u.has('取消')){
      check(u.nodes.some(n=>n.label.includes('移除')&&digits(n.label).endsWith(s.target.fields.cardNo.slice(-4))),
        '未确认移除提示中的原卡尾号');
      await u.tap('取消','取消',1200);
    }else{
      guard(u.has('~支付密码')&&u.has('~当前输入0位'),'未确认空口令框');
      await u.back('~当前输入0位');
    }
    if(u.has(bindTitle,'移除银行卡'))await u.tap('返回',bindTitle,1300);
    await u.until(()=>cardListPage(u),'取消移除后未回到卡列表');
    registeredCard(s);
    s.evidence='已取消移除，按尾号确认原有浙商银行储蓄卡仍在列表。';
  }
};
function topupState(s:Session) {
  const u=s.ui;
  guard(u.focus.endsWith('BankCardChargebackActivity')&&u.has('随用随充设置','浙商银行储蓄卡')&&
    digits(u.one('#tv_card_tail').label)===s.target.fields.cardNo.slice(-4),'未匹配唯一的本行随用随充储蓄卡');
  const toggle=u.one('#bankcard_sw_open');
  guard(['true','false'].includes(toggle.attrs.checked),'本行卡授权状态不可读');
  return toggle.attrs.checked==='true';
}
export async function toTopup(s:Session) {
  const u=s.ui;
  registeredCard(s);
  if(!u.has('随用随充设置'))await u.tap(menu,cards,1200);
  await u.wait('随用随充设置',menu);
  await u.tap('随用随充设置',menu,1500);await u.wait('随用随充设置','#tv_card_tail','#bankcard_sw_open');
  return topupState(s);
}
const topup:Scenario={
  async inspect(s){
    await openList(s);const on=await toTopup(s);
    s.evidence='指定已绑卡尾号匹配，开关当前为'+(on?'开启':'关闭')+'。';
  },
  async exercise(s){
    const u=s.ui,on=topupState(s);
    guard(u.has('~钱包余额不足')||u.has('~自动从'),'随用随充扣款说明不可读');
    if(on)check(u.has('已开启随用随充'),'已开启开关与分组不一致');
    await u.back('随用随充设置');await u.until(()=>cardListPage(u),'返回卡列表未就绪');
    check(await toTopup(s)===on,'重进后卡片开关状态发生变化');
    guard(on===(s.id==='CASE-028'),on?'指定已绑卡仍为开启，缺少可恢复的关闭样本和重新授权条件。未关闭现有扣款授权':
      '指定已绑卡当前关闭，缺少已开启样本。未签约或扣款');
    if(!on)guard(u.has('未开启随用随充')||u.has('已关闭随用随充'),'无法核实关闭分组');
    s.evidence='两次进入均核实本行储蓄卡、'+(on?'开启':'关闭')+'分组、开关及自动充值说明。未新签约或扣款。';
  }
};
function voucher(u:SitDevice) {
  const key=u.nodes.find(n=>n.label.startsWith('凭证号')&&numberIn(n.label));
  if(key)return numberIn(key.label)!;
  const cells=u.nodes.filter(n=>n.label);
  const idx=cells.findIndex(n=>n.label==='凭证号');
  const value=idx>=0?cells[idx+1]?.label?.replace(/\s/g,''):'';
  guard(value&&/^\d{16,48}$/.test(value),'交易凭证不完整');
  return value;
}
export function feedbackMatches(u:SitDevice,id:string) {
  const rows=u.nodes.filter(n=>n.label.includes('浙商银行钱包'));
  return /^\d{16}$/.test(id)&&rows.length===1&&rows[0].label.replace(/\s/g,'')==='选择相关钱包浙商银行钱包'+id.slice(-4);
}
const feedback:Scenario={
  async inspect(s){
    const u=s.ui;
    await openRecords(u,s.target);
    const row=u.nodes.find(n=>n.attrs.class==='android.widget.Button'&&n.label.startsWith('充钱包-')&&n.label.includes('收入'));
    guard(row,'近期没有可核对的本行充钱包收入');
    u.touch(row);await u.refresh(1600);await u.wait('凭证号','当前状态','交易成功');
    check(u.has('~充钱包','~收入','~浙商银行'),'未确认本行成功充钱包交易');
    voucher(u);
    if(!u.has('对此订单有疑问'))await u.swipe(true,'交易详情');
    await u.wait('对此订单有疑问');
  },
  async exercise(s){
    const u=s.ui,ref=voucher(u);
    await u.tap('对此订单有疑问','交易详情',1650);await u.wait('问题反馈','~问题类别');
    check(feedbackMatches(u,s.target.fields.walletId),'反馈页关联钱包编号与原交易不符');
    check(u.has('~问题具体细节')||u.has('~输入您遇到的问题')||
      (u.has('~0/200')&&u.nodes.some(n=>n.attrs.class==='android.widget.EditText')),'反馈页缺少问题输入要求');
    check(u.has('~上传截图','~请选择'),'问题类别初始状态或附件入口不符');
    await u.back('问题反馈');await u.wait('交易详情','凭证号','交易成功');
    check(voucher(u)===ref,'返回后的订单凭证发生变化');
    s.evidence='问题反馈页可核对类别、说明与机构，返回后与原交易凭证一致。没有提交工单。';
  }
};
export const cardScenarios:Record<string,Scenario>={
  'CASE-028':topup,'CASE-030':topup,'CASE-051':bind,'CASE-054':remove,'CASE-093':feedback,
};
