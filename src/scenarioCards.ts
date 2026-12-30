import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';
import {guard,check,SitDevice} from './sitDevice.ts';
import {loadConventions} from './data.ts';
import {cardListPage,openCards} from './cardOrder.ts';
import {openRecords,receiptRow,verifyReceiptDetail} from './fundsRun.ts';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {reportsDir} from './record.ts';
import {sleep} from './executor.ts';
import {limitRound} from './limitRetest.ts';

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
    s.captureCheckpoint('选择本行手机银行导入后的两份授权协议');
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
      s.captureCheckpoint('指定储蓄卡的二次移除确认，未提交');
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
export function feedbackMatches(u:SitDevice,id:string) {
  const rows=u.nodes.filter(n=>n.label.includes('浙商银行钱包'));
  return /^\d{16}$/.test(id)&&rows.length===1&&rows[0].label.replace(/\s/g,'')==='选择相关钱包浙商银行钱包'+id.slice(-4);
}
const message='SIT CASE093 order feedback test only. No action needed.';
const feedbackHint='~请尽可能详细地输入';
const merchant='商户_测零九';
const orderOf=new WeakMap<Session,{proof:string;runId:string}>();
function feedbackInput(u:SitDevice){
  const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
  guard(fields.length===1,'未找到唯一的反馈输入框');
  return fields[0];
}
export function feedbackDraft(u:SitDevice,wallet:string){
  guard(u.focus.endsWith('H5Activity')&&feedbackMatches(u,wallet)&&u.has('问题反馈','问题类别 其他','~上传截图0/3','提交')&&
    !u.has('选择问题类别')&&!u.nodes.some(n=>/退款|投诉|联系方式|联系电话/.test(n.label))&&
    u.all('提交').length===1&&u.one('提交').attrs.enabled==='true'&&feedbackInput(u).label===message,
    '提交前的业务、钱包、类别或反馈文字不符');
}
const feedback:Scenario={
  async inspect(s){
    const {ui:u,target:a}=s;
    const last=limitRound('CASE-016');
    guard(a.id==='sit-yujianping'&&a.fields.walletId.endsWith('6848')&&a.fields.bank===bank&&
      a.fields.walletLevel==='二类'&&!last.blocked&&last.checked,'需从已核账的本行测试付款钱包 6848 开始');
    const bill=JSON.parse(readFileSync(last.checked,'utf8')),since=Date.parse(bill.at);
    guard(bill.runId===last.previous&&bill.cents===1&&bill.payer===createHash('sha256').update(a.fields.walletId).digest('hex')&&
      Number.isFinite(since),'缺少已确认的本行一分 POS 测试订单');
    await openRecords(u,a,true);
    const rows=()=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&receiptRow(n.label,merchant,false,bill.after,since,1));
    await u.until(()=>rows().length>0,'最近流水中未找到本次指定商户订单');
    guard(rows().length===1,'候选商户订单不唯一');
    u.touch(rows()[0]);await u.refresh(1450);await u.wait('交易成功','当前状态',merchant);
    if(u.has('查看更多'))await u.tap('查看更多','交易成功',950);
    const proof=await verifyReceiptDetail(u,a,merchant,false,bill.after,since,false,1);
    guard(proof===bill.proof&&u.has('商户全称','浙商银行钱包('+a.fields.phone.slice(-4)+')'),'不是已核账的测试订单');
    orderOf.set(s,{proof,runId:bill.runId});
    s.captureCheckpoint('原订单凭证、商户和付款钱包');
    if(!u.has('对此订单有疑问'))await u.swipe(true,'交易详情');
    await u.wait('对此订单有疑问');
  },
  async exercise(s){
    const u=s.ui,id=s.target.fields.walletId;
    guard(orderOf.has(s),'尚未核实原订单');
    await u.tap('对此订单有疑问','交易详情',1500);await u.wait('问题反馈','~问题类别');
    guard(feedbackMatches(u,id)&&u.has(feedbackHint,'~请选择','~上传截图0/3','提交'),'非本钱包空白反馈表单');
    await u.tap('~问题类别','问题反馈',1000);await u.wait('选择问题类别','确定','其他');
    await u.tap('其他','选择问题类别',700);
    if(u.has('选择问题类别','确定'))await u.tap('确定','选择问题类别',1000);
    guard(u.has('问题反馈','问题类别 其他',feedbackHint)&&!u.has('选择问题类别'),'问题类别不符');
    u.touch(u.one(feedbackHint));await u.refresh(1200);
    const input=feedbackInput(u);
    guard(input.attrs.focused==='true'&&!input.label&&feedbackMatches(u,id),'不是本行空白反馈框');
    u.input('text',message.replaceAll(' ','%s'));await u.refresh(1250);
    if(u.shell('dumpsys','input_method').includes('mInputShown=true'))await u.back('问题反馈');
    feedbackDraft(u,id);
    s.evidence='本人测试订单，类别为其他。明确标为 SIT 测试且无需处理，不附图或联系方式。';
  },
  async submit(s){
    const u=s.ui,ref=orderOf.get(s);
    guard(ref&&ref.runId===limitRound('CASE-016').previous,'测试订单已变化');
    u.read();feedbackDraft(u,s.target.fields.walletId);
    guard(!u.shell('dumpsys','input_method').includes('mInputShown=true'),'键盘未收起，未提交');
    const root=join(reportsDir(),'feedback');
    mkdirSync(root,{recursive:true});
    // 在点击前按原交易凭证占用。网络中断和重复启动均不得创建第二张工单。
    const file=join(root,ref.proof+'.json');
    guard(!existsSync(file),'该订单已发起反馈，请先核对原工单');
    writeFileSync(file,JSON.stringify({runId:s.runId,order:ref.runId,at:new Date().toISOString()}),{flag:'wx',flush:true});
    u.touch(u.one('提交'));
    await sleep(750);s.captureCheckpoint('提交后的实际反馈页面');
    await u.refresh(500);
    await u.until(()=>feedbackAccepted(u),'已点击一次提交，未读到明确受理回执，禁止重发',4);
    s.captureCheckpoint('问题反馈提交成功回执');
    s.evidence='已在原订单按其他类别提交一次 SIT 测试反馈，已核实提交成功提示。';
  }
};
export function feedbackAccepted(u:SitDevice){
  return u.focus.endsWith('H5Activity')&&u.nodes.some(n=>/^(?:问题)?反馈成功|^提交成功|^已成功提交|^反馈提交成功|^感谢您的反馈|^您的反馈已提交/.test(n.label.trim()))&&
    !u.nodes.some(n=>/失败|请重试|网络异常/.test(n.label));
}
export const cardScenarios:Record<string,Scenario>={
  'CASE-028':topup,'CASE-030':topup,'CASE-051':bind,'CASE-054':remove,'CASE-093':feedback,
};
