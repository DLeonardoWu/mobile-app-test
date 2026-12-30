import {guard,check,type SitDevice} from './sitDevice.ts';
import {loadConventions,loadData,saveData,type DataItem} from './data.ts';
import type {Session} from './sitRun.ts';
import {activityBaseline} from './b04Live.ts';
import {LiveBook} from './b04Book.ts';
import {verifyLayouts,receipt,exitReceipt,verifyReceiptDetail} from './fundsRun.ts';
import {enter,dismissCashGuide} from './scenarioRed.ts';
import {packetDraft,packetMinimum} from './b13Draft.ts';
import {openCards,backToCards} from './cardOrder.ts';
import {fundingReceipt} from './b08Live.ts';
import {withReader} from './scanTransfer.ts';
import {trialAccount,trialSwitch} from './b12Live.ts';
import {packetTrial,packetParties} from './b13Plan.ts';
import {returnFromScenario} from './independentRun.ts';
import {spawnSync} from 'node:child_process';
import {deviceScreenshot} from './device.ts';

const exclusive='专属红包',phone='#et_exclusive_red_packet_account';
const total='#tv_exclusive_red_packet_total_amount',send='#btn_send_exclusive_red_packet';
const format=(value:number)=>(value/100).toFixed(2);
export function verifyCash(u:SitDevice,a:DataItem,before:number,funded=false){
 const f=a.fields;
 const extra=u.one('#cashier_tv_payer_wallet_extra').label.replace(/\s/g,'');
 const expected=funded?before>0&&before<100&&f.walletId.endsWith('6848')&&extra==='可用'+format(before)+'元，可充钱并支付':
   before>=100&&extra==='可用'+(before/100).toFixed(2)+'元'&&!u.has('~银行卡');
 guard(u.focus.endsWith('CashierMainActivity')&&u.one('#cashier_payee_name').label==='发专属红包'&&u.one('#cashier_main_amount_group').label==='1.00元'&&u.one('#cashier_main_amount').label==='1.00'&&u.one('#cashier_main_currency_flag').label==='¥'&&u.one('#cashier_tv_payer_wallet_name').label==='浙商银行钱包'&&u.one('#cashier_tv_payer_wallet_id').label==='('+f.phone.slice(-4)+')'&&expected&&u.one('#cashier_main_bt_next').label==='立即付钱'&&!u.has('~信用卡')&&!u.has('~储蓄卡'),'专属红包收银台对象、账户或可用余额不匹配');
}
function verifyRecharge(u:SitDevice,a:DataItem,before:number){
  guard(u.focus.endsWith('CashierRechargeActivity')&&a.id==='sit-yujianping'&&a.fields.walletId.endsWith('6848')&&before>0&&before<100&&
    u.one('#cashier_recharge_payee_name').label==='发专属红包'&&u.one('#cashier_recharge_amount_group').label==='1.00元'&&
    u.one('#cashier_recharge_amount').label==='1.00'&&u.one('#cashier_recharge_wallet_nickname').label==='浙商银行钱包'&&
    u.one('#cashier_recharge_wallet_balance_available').label.replace(/\s/g,'')==='可用'+format(before)+'元'&&
    u.one('#cashier_recharge_tv_with_card_balance_diff_hint').label.replace(/\s/g,'')==='余额不足，还需'+format(100-before)+'元'&&
    u.one('#cashier_recharge_bt_with_card_next').label==='立即付钱','未确认一元红包的可用余额和充值差额');
  return u.one('#cashier_recharge_tv_choose_card').label==='浙商银行储蓄卡('+a.fields.cardNo.slice(-4)+')';
}
export async function selectRecharge(s:Session){
  const {ui:u,target:a,targetBalance:before}=s;
  await u.wait('#cashier_recharge_tv_with_card_balance_diff_hint','发专属红包');
  guard(verifyRecharge(u,a,before)&&!u.has('~密码')&&!u.has('~错误'),'未选中本人已登记储蓄卡');
  s.captureCheckpoint('核实余额不足，本人已登记浙商储蓄卡补足 '+format(100-before)+' 元');
  await u.tap('#cashier_recharge_bt_with_card_next','发专属红包',2400);
}
export function verifyAuth(u:SitDevice,a:DataItem,before:number,funded=false){
 if(funded)guard(verifyRecharge(u,a,before),'充值支付的登记卡不符');
 else verifyCash(u,a,before);
 guard(u.has('请输入钱包支付密码',funded?'#cashier_recharge_pwd_view_input':'#cashier_main_cl_pwd_root_view')&&u.one('#cashier_amount_group').label==='1.00元'&&u.one('#cashier_pwd_amount').label==='1.00'&&u.one('#cashier_pwd_password_input').label==='密码输入栏'&&!u.has('~人脸')&&!u.has('~指纹'),'未确认本单一元和空验密框');
}

// 专属红包成功页没有标准控件。用已核实的“完成”和成功文案、金额两个区域核对同版真机原图。
function resultMatch(png:Buffer){
  const r=spawnSync('python',['-X','utf8','-c',`import io,sys,hashlib
from PIL import Image
im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('L')
if im.size!=(1080,2376):sys.exit(1)
for box in [(56,109,176,182),(188,335,895,530)]:
    print(hashlib.sha256(im.crop(box).point(lambda p:255 if p>195 else 0).tobytes()).hexdigest())`],
    {input:png,timeout:9000,windowsHide:true,encoding:'utf8'});
  return r.status===0&&r.stdout.trim().split(/\s+/).join()==='dac5fa03f5b2d2a3b0b4f5c82e36184e3564b37f1dff5a59c25c8c8d4af1402c,41fbbcf56d6387eee11a9ff2ec8519bc811334866324d7cd69eb3becf3b6fbd6';
}
export async function finishPacket(s:Session){
  const u=s.ui;
  const failure=()=>u.focus.endsWith('CashierResultActivity')&&u.has('支付失败','1.00元','付钱给 发专属红包','完成');
  await u.until(()=>u.focus.endsWith('CashierExclusiveRptResultActivity')||failure(),'发放结果未确认，先核对本机订单',5);
  if(failure())check(false,u.has('系统异常，请稍后重试')?'发专属红包支付失败，系统异常。请核实原单收支，不重付':'发专属红包支付失败，保留现场查单，不重付');
  for(let i=0;i<3;i++){
    const shot=deviceScreenshot(u.serial);
    if(shot.ok&&shot.png){
      try{
        if(resultMatch(shot.png)){
          guard(u.ctx.activity(true)===u.focus&&u.calibration.id==='vivo-v2133a-4239','成功页发生变化');
          s.captureVerifiedFrame('已发放 1.00 元并通知收款人',shot.png);
          u.tapPoint([110,146]);await u.refresh(1600);await u.wait('手机号转钱','钱包编号转钱');
          return;
        }
      }finally{shot.png.fill(0);}
    }
    await u.refresh(800);guard(u.focus.endsWith('CashierExclusiveRptResultActivity'),'成功页已变化');
  }
  guard(false,'未确认红包发送成功文案及一元金额，禁止重复付款');
}
const waiting='1个红包共1.00元, 等待对方领取',senderTitle='浙商银行钱包发出的红包';
export async function verifyWaiting(u:SitDevice,b:DataItem,original?:()=>Promise<string>,proof?:string){
  await u.wait('现金红包-发出专属红包','交易成功','红包详情 查看');
  await u.tap('红包详情 查看','现金红包-发出专属红包',1650);
  const ready=()=>u.has(senderTitle,'未领取的将在24小时退回',waiting);
  for(let i=0;i<5&&!ready();i++)await u.refresh(1200);
  // 未加载的 H5 模板也显示“红包已被抢光”，只有总数、金额全空才重开原凭证。
  for(let attempt=0;attempt<2&&!ready()&&original&&proof&&u.has(senderTitle,'个红包共元, 红包已被抢光');attempt++){
    await u.back(senderTitle);
    await u.wait('现金红包-发出专属红包','交易成功','红包详情 查看');
    guard(await original()===proof,'原红包凭证变化，停止查单');
    await u.tap('红包详情 查看','现金红包-发出专属红包',2400);
    for(let i=0;i<5&&!ready();i++)await u.refresh(1200);
  }
  guard(ready(),'未能核实原红包待领状态，禁止重发');
  guard(u.one('~接收人').label.replace(/\D/g,'')===b.fields.phone,'红包接收人手机与本次指定账号不一致');
}

const giftView=(u:SitDevice)=>/(?:\.|\/)(?:RedPacket)?MainActivity$/.test(u.focus);
export function verifyGift(u:SitDevice,a:DataItem,marker:string){
  const suffix=u.has('#tv_c2c_red_packet_title_vertical')?'_vertical':'';
  const title=u.one('#tv_c2c_red_packet_title'+suffix).label.replace(/\s/g,'');
  const matched=marker?title.endsWith('浙商银行钱包')&&u.one('#tv_c2c_red_packet_blessing'+suffix).label.replace(/\s/g,'')===marker:
    !!a.fields.name&&title.endsWith(a.fields.name);
  guard(giftView(u)&&title.startsWith('红包来自')&&matched&&
    u.one('#iv_normal_c2c_redpacket_open').label==='打开红包'&&u.has('关闭红包','领取说明'),'发放人或领取入口不匹配');
}
export function verifyReceived(u:SitDevice,a:DataItem,b:DataItem){
  guard(giftView(u)&&u.one('#tv_c2c_redpacket_type_tag').label==='专属'&&
    u.one('#tv_c2c_redpacket_number').label==='1.00元'&&
    u.one('#tv_c2c_redpacket_use_summary').label.startsWith('已存入浙商银行钱包('+b.fields.phone.slice(-4)+')余额')&&
    u.one('#iv_c2c_redpacket_back').label==='返回','未核实专属红包到账金额和本行钱包');
  if(a.fields.name)guard(u.one('#tv_c2c_redpacket_sender').label===a.fields.name+'发出的红包','发放人不一致');
}
export async function runPacketTrial(s:Session){
  const {id,ui:u}=s,[sender,receiver]=packetParties(id);
  const funded=id==='CASE-144',a=trialAccount(u,sender),b=trialAccount(u,receiver);
  let bankProof='',baseline='';
  const anonymous=id==='CASE-151',marker=anonymous?'151'+s.runId.split('-')[1].slice(-5):'';
  const note='#et_exclusive_red_packet_postscript';
  let before=s.originBalance;
  const book=new LiveBook(id,s.runId,a.fields.walletId,s.options.previousChecked);
  let reserved=false,since=0,proof='';
  await s.stage('owner',async()=>{
    guard(packetTrial(id)&&s.options.confirmBusiness===id&&!s.options.focusRetries&&
      s.origin===trialAccount(u,'6848')&&u.calibration.id==='vivo-v2133a-4239'&&/^\d{6}$/.test(a.fields.payPwd)&&
      a.fields.payPwd===loadConventions().payPwd,'限本次单独确认、余额足额的指定发放方');
    book.check();verifyLayouts(u);u.loginReady(a);u.loginReady(b);
    if(anonymous){
      if(s.target!==a)await withReader(u,async()=>trialSwitch(s,a));
      guard(s.journal.started&&s.target===a,'匿名发放前未核实切换记录');
      before=s.targetBalance;
    }
    u.expectHome(a,before);guard(funded?before>0&&before<100:before>=100,funded?'144 需要保留 0.01 至 0.99 元，未自动转出或发放':'发放方余额条件不符');
    if(funded){
      baseline=await activityBaseline(s);
      const tail=a.fields.cardNo.slice(-4);
      guard(a===s.origin&&a.fields.boundCardCount==='1'&&a.fields.autoTopupCount==='1'&&/^\d{4}$/.test(tail),'未登记本人已签约银行卡');
      await openCards(s);
      const cards=u.nodes.filter(n=>/储蓄卡|借记卡|信用卡/.test(n.label));
      guard(cards.length===1&&cards[0].label.startsWith('浙商银行,储蓄卡,')&&
        cards[0].label.replace(/\D/g,'').endsWith(tail),'未核实唯一的本人浙商银行储蓄卡');
      if(!u.has('随用随充设置'))await u.tap('银行卡扣款管理','银行卡管理',1200);
      await u.wait('随用随充设置','银行卡扣款管理');
      await u.tap('随用随充设置','银行卡扣款管理',1600);await u.wait('已开启随用随充','#tv_card_tail');
      guard(u.focus.endsWith('BankCardChargebackActivity')&&u.one('#tv_card_name').label==='浙商银行储蓄卡'&&
        u.one('#tv_card_tail').label.replace(/\D/g,'')===tail&&u.one('#bankcard_sw_open').attrs.checked==='true',
        '实际绑卡、随用随充授权或登记卡尾号不一致');
      s.captureCheckpoint('核实本人绑卡和随用随充开关');
      // 单卡没有可拖动的两卡顺序提示，已核实原生扣款页和唯一卡后返回。
      await u.back('已开启随用随充');await backToCards(u);
      await u.tap('返回','银行卡管理',1400);await u.front();await u.waitFront(a);u.expectHome(a,before);
    }
    s.evidence='浙商银行'+a.fields.walletLevel+'钱包 '+sender+' → '+b.fields.walletLevel+'钱包 '+receiver+'。发放前余额 '+format(before)+' 元。';
  });
  try{
    await s.stage('entry',async()=>{
      // 登录后领取弹窗可能晚于首页到达。进入转钱包前重读，只关闭，不领取发放方的其他红包。
      if(anonymous){
        await u.refresh(1800);u.expectHome(a,before);
        if(u.has('关闭红包','打开红包','领取说明')){
          guard(u.one('#iv_c2c_redpacket_cancel').label==='关闭红包','未核实关闭入口');
          await u.tap('#iv_c2c_redpacket_cancel','领取说明',1700);
          guard(!u.has('打开红包'),'存在其他待领取红包，未打开');u.expectHome(a,before);
        }
      }
      await withReader(u,async()=>enter(s));
      if(u.one(exclusive).attrs.selected!=='true')await u.tap(exclusive,'红包规则',1100);
      guard(u.one(phone).label==='发给谁'&&u.one(total).label==='0.00','已预填红包，不覆盖');
    });
    await s.stage('amount',async()=>{
      await withReader(u,async()=>packetMinimum(s,true));
      if(marker){
        guard(!u.one(note).label,'已预填祝福语，不覆盖');
        await u.tap(note,exclusive,1180);
        guard(u.focus.endsWith('SendRedPacketActivity')&&u.one(note).attrs.focused==='true'&&
          !u.one(note).label&&u.one(exclusive).attrs.selected==='true','未确认测试标记输入框');
        u.input('text',marker);await u.refresh(950);
        guard(u.one(note).label===marker,'测试标记录入不一致');
        await u.back(note);await u.wait(exclusive,send);
      }
      s.evidence='已回读登记的收款手机号，单个金额及总金额均为 1.00 元。';
    },true);
    await s.stage('verify',async()=>{
      u.read();packetDraft(u,b,true);
      if(marker)guard(u.one(note).label===marker,'本单标记变化');
      book.check();
      await u.tap(send,exclusive,2100);
      if(u.focus.endsWith('SendRedPacketActivity')){
        // 真机可能未响应收起键盘后的首次点击。仅在仍是未验密的原草稿时再打开一次收银台。
        await u.refresh(2200);
        if(u.focus.endsWith('SendRedPacketActivity')&&!u.has('~密码')&&!u.has('~网络')&&!u.has('~重试')){
          packetDraft(u,b,true);
          if(marker)guard(u.one(note).label===marker,'草稿标记变化');
          await u.tap(send,exclusive,2400);
        }
      }
      const network='网络开小差了，请稍后再试';
      const unavailable=()=>u.focus.endsWith('CashierMainActivity')&&u.has(network,'确定');
      const ready=()=>u.has('发专属红包','立即付钱','#cashier_tv_payer_wallet_extra');
      await u.until(()=>ready()||unavailable(),'未进入专属红包收银台，不重复发单',7);
      // 只处理首次打开收银台、尚未点立即付钱的网络错误。不会切换钱包或重试支付。
      if(unavailable()){
        guard(u.one('#commonview_notice_cancel_no_title').label==='确定'&&!u.has('~密码'),'网络弹窗不符');
        await u.tap('#commonview_notice_cancel_no_title',network,1700);
        const blocked='当前钱包不可用，请选用其他钱包';
        guard(u.focus.endsWith('CashierMainActivity')&&u.has('发专属红包','1.00元','关闭',blocked)&&!u.has('~密码'),'付款状态未明，保留现场');
        await u.tap('关闭',blocked,1700);
        await u.wait('是否放弃付款？','放弃','继续付款');
        guard(u.focus.endsWith('CashierMainActivity'),'窗口已变化');
        await u.tap('放弃','是否放弃付款？',1600);
        await u.wait(exclusive,send);packetDraft(u,b,true);
        if(marker)guard(u.one(note).label===marker,'原草稿标记变化');
        book.check();
        await u.tap(send,exclusive,2400);
        await u.until(ready,'原草稿收银台仍未加载，不再尝试',7);
      }
      verifyCash(u,a,before,funded);if(!funded)s.captureCheckpoint('一元发专属红包收银台及付款余额');
      book.reserve(before);reserved=true;since=Date.now();
      await u.tap('#cashier_main_bt_next','发专属红包',1850);
      if(funded)await selectRecharge(s);
      await u.wait('请输入钱包支付密码');verifyAuth(u,a,before,funded);
    },true);
    await s.stage('exercise',async()=>{
      u.read();verifyAuth(u,a,before,funded);
      await u.keys('pwd',a.fields.payPwd);await u.refresh(2700);
      if(funded){
        const failed=()=>u.focus.endsWith('CashierResultActivity')&&u.has('1.00元','支付失败','付钱给 发专属红包','完成');
        await u.until(()=>failed()||u.focus.endsWith('CashierExclusiveRptResultActivity'),'支付状态不明，仅核对原单，不重付',7);
        if(failed()){
          const why=u.has('系统异常，请稍后重试')?'系统异常，请稍后重试':'未返回具体原因';
          s.captureCheckpoint('发专属红包支付失败',true);
          await u.tap('完成','支付失败',1800);
          await u.until(()=>u.has('发红包','手机号转钱','#iv_transfer_money_account_back')||u.has('#ll_pay_and_collect'),'付款结束后未回到转钱包或首页');
          if(!u.has('#ll_pay_and_collect'))await u.tap('#iv_transfer_money_account_back','发红包',1700);
          await u.waitFront(a);u.expectHome(a,before);
          guard(baseline&&await activityBaseline(s)===baseline&&await activityBaseline(s)===baseline,'支付失败但流水变化，保留原单核查');
          book.closeCardFailure(before,baseline,s.runId);
          check(false,'发专属红包支付失败，'+why+'。已两次复核钱包余额和流水未变，未重付。');
        }
      }
      await finishPacket(s);
      s.targetBalance=funded?0:before-100;if(!anonymous)s.expectedEnd=s.targetBalance;
      await u.wait('发红包','手机号转钱','#iv_transfer_money_account_back');
      await u.tap('#iv_transfer_money_account_back','发红包',1700);await u.waitFront(a);u.expectHome(a,s.targetBalance);
      s.evidence='专属红包已发出，余额 '+format(before)+' → '+format(s.targetBalance)+' 元。';
    },true);
    await s.stage('proof',async()=>{
      proof=await receipt(u,a,'现金红包-发出专属红包',false,s.targetBalance,since,false,100);
      book.recordPacketProof(proof);
      await verifyWaiting(u,b,()=>verifyReceiptDetail(u,a,'现金红包-发出专属红包',false,s.targetBalance,since,false,100),proof);
      s.captureCheckpoint('一元订单、接收手机号和待领取状态');
      await u.back(senderTitle);await u.wait('交易成功','当前状态');await exitReceipt(u);await u.waitFront(a);u.expectHome(a,s.targetBalance);
    });
    if(id==='CASE-143'){
      book.settle(before-100,proof);
      const items=loadData(),owner=items.find(x=>x.id===a.id);
      guard(owner?.verified&&!owner.skip&&owner.fields.walletId===a.fields.walletId&&owner.fields.balance===a.fields.balance,'已发放，需核对原钱包资料');
      owner.fields.balance=format(before-100);saveData(items);
      await s.stage('refund',async()=>{
        guard(false,'原单已发放且待领取，保留 24 小时不领取。到期后只核对原单退款与余额，禁止再次发放');
      });
      return;
    }
    if(funded)await s.stage('funding',async()=>{
      bankProof=(await fundingReceipt(s,since,a.fields.cardNo.slice(-4),before)).proof;
      book.recordPacketProof(proof,bankProof);
    });
    await receivePacket(s,book,a,b,before,since,proof,marker,bankProof);
  }finally{
    if(!reserved&&!u.has('#ll_pay_and_collect')&&!u.focus.includes('Cashier'))await returnFromScenario(s);
  }
}

// 付款与领取分离。断网后只能接续已核实的待领原单，绝不再走发放入口。
// 切号时的首页弹窗可能误报未开户。只关闭已核实的本单，等服务页加载完领取钱包再开。
export async function openPendingGift(u:SitDevice,a:DataItem,b:DataItem,marker:string,balance:number){
  u.expectHome(b,balance);
  if(u.has('打开红包','领取说明')){
    verifyGift(u,a,marker);
    await u.tap('#iv_c2c_redpacket_cancel','领取说明',1700);
    await u.waitFront(b);u.expectHome(b,balance);
  }
  guard(!u.has('打开红包'),'首页还有其他红包，未操作');
  await u.tap('#nav_service_item','#ll_pay_and_collect',1800);
  await u.wait('现金红包','#nav_home_item');await u.refresh(1500);
  if(u.has('#introdutionview')||u.has('#tv_service_redpacket_detail'))await dismissCashGuide(u);
  await u.tap('现金红包','#nav_home_item',2050);
  await u.until(()=>u.has('我的红包','待领取红包1个','领取')||u.has('现金红包介绍','关闭'),'未找到唯一的本次待领取红包',8);
  if(u.has('现金红包介绍','关闭'))await u.tap('#common_image_view_cancel','现金红包介绍',1100);
  await u.wait('我的红包','待领取红包1个','领取');
  guard(u.focus.endsWith('RedPacketMainActivity')&&u.one('领取').id==='redpacketLastReceiveBtn'&&
    (marker?u.one('#redpacketLastMsgText').label===marker:!!a.fields.name&&u.has(a.fields.name+'的红包')),
    '待领取份数、发放人或原单标记不一致');
  await u.tap('#redpacketLastReceiveBtn','待领取红包1个',1800);
  await u.wait('打开红包','领取说明');
  verifyGift(u,a,marker);
}
export async function leaveReceived(u:SitDevice,a:DataItem,b:DataItem,after:number){
  await u.until(()=>u.has('专属','#iv_c2c_redpacket_back')&&u.one('#iv_c2c_redpacket_back').bounds[2]<210&&
    u.one('#iv_c2c_redpacket_back').bounds[3]<210,'红包详情返回按钮尚未就位');
  verifyReceived(u,a,b);
  await u.tap('#iv_c2c_redpacket_back','专属',1800);
  if(u.focus.endsWith('RedPacketMainActivity')){
    await u.wait('我的红包','#title_left_ly');
    await u.tap('#title_left_ly','我的红包',1600);await u.wait('#nav_home_item','#nav_service_item');
    await u.tap('#nav_home_item','#nav_service_item',1800);
  }
  await u.waitFront(b);u.expectHome(b,after);
}
export async function receivePacket(s:Session,book:LiveBook,a:DataItem,b:DataItem,before:number,since:number,proof:string,marker:string,bankProof=''){
    const u=s.ui,receiver=b.fields.walletId.slice(-4),anonymous=s.id==='CASE-151';
    const funded=s.id==='CASE-144';
    guard(s.id!=='CASE-143'&&book.id===s.id&&(!funded||!!bankProof&&bankProof!==proof)&&book.runId===s.runId&&/^[a-f0-9]{64}$/.test(proof)&&
      a===trialAccount(u,anonymous?'5486':'6848')&&b===trialAccount(u,packetParties(s.id)[1]),'发放凭证或收付款对象不符');
    await s.stage('receive',async()=>{
      if(s.target!==b)await withReader(u,async()=>{await trialSwitch(s,b,anonymous?s.originBalance:undefined);});
      guard(s.journal.started&&s.target===b,'未核实本次收款登录状态');
      await withReader(u,async()=>openPendingGift(u,a,b,marker,s.targetBalance));
      s.captureCheckpoint('收款方核实本次发放人及待领红包');
      await u.tap('#iv_normal_c2c_redpacket_open','领取说明',2300);
      const credited=()=>u.has('#tv_c2c_redpacket_sender','专属','#iv_c2c_redpacket_back','#tv_c2c_redpacket_use_summary');
      const notice=()=>u.focus.endsWith('MainActivity')&&u.has('请先开通数字钱包','去开通','取消')&&u.one('#commonview_notice_cancel_lines').label==='取消';
      // 匿名发放有唯一标记。若打开后长时间停在原弹层，回首页核对原余额，再查一次最新待领列表。
      if(anonymous){
        for(let i=0;i<5&&!credited()&&!notice();i++)await u.refresh(900);
        if(!credited()&&!notice()&&u.focus.endsWith('RedPacketMainActivity')&&
          u.has('打开红包','关闭红包','领取说明','待领取红包1个')&&u.one('#redpacketLastMsgText').label===marker){
          verifyGift(u,a,marker);
          await withReader(u,async()=>{
            await u.tap('#iv_c2c_redpacket_cancel','领取说明',1400);
            await u.wait('我的红包','#title_left_ly');
            await u.tap('#title_left_ly','我的红包',1600);await u.wait('#nav_home_item','#nav_service_item');
            await u.tap('#nav_home_item','#nav_service_item',1800);await u.waitFront(b);
            u.expectHome(b,s.targetBalance);
            await openPendingGift(u,a,b,marker,s.targetBalance);
          });
          await u.tap('#iv_normal_c2c_redpacket_open','领取说明',2300);
        }
      }
      await u.until(()=>credited()||notice(),'已点击领取，待核实收入，禁止重复支付',5);
      if(notice()){
        // 已核对的钱包有时仍提示开户。仅取消，确认仍是同一个红包和原余额，绝不开户。
        await u.tap('#commonview_notice_cancel_lines','请先开通数字钱包',1800);
        // 有时提示消失后原领取才成功，先等原单更新，不在网络不明时再次点击。
        await u.until(credited,'开户提示已取消，原红包入账待核，禁止重复发放',7);
      }
      verifyReceived(u,a,b);s.targetBalance+=100;
      if(anonymous){
        s.expectedEnd=s.targetBalance;
        check(u.one('#tv_c2c_redpacket_postscript_detail').label===marker,'已领红包标记不符，须核账');
      }
      s.captureCheckpoint('已存入指定的本行钱包余额');
      await withReader(u,async()=>leaveReceived(u,a,b,s.targetBalance));
      s.evidence='专属红包已存入 '+receiver+'，余额 '+format(s.targetBalance-100)+' → '+format(s.targetBalance)+' 元。';
    },true);
    await s.stage('income',async()=>{
      const income=await receipt(u,b,anonymous?'现金红包-':'现金红包-来自'+a.fields.name,true,s.targetBalance,since,false,100);
      check(income&&proof&&income!==proof,'缺少独立的红包收支凭证');
      s.captureCheckpoint('本次领取红包收入凭证');await exitReceipt(u);await u.waitFront(b);u.expectHome(b,s.targetBalance);
      s.evidence='已核实领取收入一元，余额 '+format(s.targetBalance)+' 元。';
    });
    const after=funded?0:before-100;
    book.settle(after,proof,false,bankProof||undefined);
    const items=loadData();
    for(const [account,amount] of [[a,after],[b,s.targetBalance]] as const){
      const item=items.find(x=>x.id===account.id);
      guard(item?.verified&&!item.skip&&item.fields.walletId===account.fields.walletId&&
        item.fields.balance===account.fields.balance,'钱包资料发生变化，已核账，待同步余额');
      item.fields.balance=format(amount);
    }
    saveData(items);
}
