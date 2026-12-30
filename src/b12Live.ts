import {sitApp} from './sitPlan.ts';
import {limitRound} from './limitRetest.ts';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {type DataItem,loadConventions,loadData,saveData} from './data.ts';
import {check,guard,masked,cents,type SitDevice} from './sitDevice.ts';
import type {Session} from './sitRun.ts';
import {reportsDir} from './record.ts';
import {phoneTrial,memoTrial,transferTrial} from './b12Plan.ts';
import {LiveBook} from './b04Book.ts';
import {liveLedger} from './b04Plan.ts';
import {activityBaseline,assertDraft,transferResult} from './b04Live.ts';
import {recipientUnavailable,verifyLayouts,fillRecipient,receipt,openRecords,receiptFromRecords,exitReceipt,finishPayment,confirmName,transferAuth,
  amountOne,memo,memoValue,transferProof} from './fundsRun.ts';
import {queryRecipient} from './scenarioDraft.ts';
import {returnFromScenario} from './independentRun.ts';
import {receiptPage,changeReceipt,receiptSwitch} from './phoneReceipt.ts';

const field='#transfer_item_money_editable_amount_et',next='#transfer_next_bt',postscript='#transfer_item_enter_postscript_hint';
const strip=(s:string)=>s.replace(/\s/g,'');
const mask=(a:DataItem)=>a.fields.walletId.slice(0,4)+'********'+a.fields.walletId.slice(-4);
const fmt=(v:number)=>(v/100).toFixed(2);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export function trialAccount(u:SitDevice,key:'6848'|'5486'|'6962'){
  const ids={'6848':'sit-yujianping','5486':'sit-round8-01','6962':'sit-huangpeng'};
  const matches=u.accounts.filter(a=>a.id===ids[key]&&a.fields.walletId.endsWith(key));
  const a=matches[0];
  guard(matches.length===1&&a.fields.bank==='浙商银行'&&a.fields.walletLevel===(key==='5486'?'四类':'二类')&&
    (key!=='5486'||a.fields.walletState==='正常')&&u.accounts.filter(x=>x.fields.phone===a.fields.phone||
      x.fields.walletId===a.fields.walletId).length===1,'本行专用测试账号不唯一或钱包状态不符');
  return a;
}
export function assertTrialDraft(u:SitDevice,a:DataItem,b:DataItem,balance:number,phone:boolean){
  if(!phone)return assertDraft(u,a,b,balance);
  const extra=strip(u.one('#transfer_item_payer_wallet_extra_info_tv').label).match(/^余额([\d.,]+)元$/);
  guard(u.focus.endsWith('TransferEnterAmountActivity')&&u.has('收款钱包','立即转钱','已实名')&&
    u.one('#transfer_item_payee_wallet_cl').label.startsWith('浙商银行')&&
    strip(u.one('#transfer_item_payee_wallet_id_tv').label)===masked(b.fields.phone)&&
    u.one('#transfer_item_phone_recommend_tv').label.replace(/\D/g,'')===b.fields.phone&&
    u.one('#transfer_item_payer_wallet_cl').label.startsWith('浙商银行')&&
    strip(u.one('#transfer_item_payer_wallet_name_tv').label).endsWith('('+a.fields.phone.slice(-4)+')')&&
    extra&&cents(extra[1])===balance,'实名收款手机号、机构、付款钱包或金额不符');
}
async function fromRecent(u:SitDevice,b:DataItem){
  await u.tap('#ll_transfer','#ll_pay_and_collect',1350);
  await u.wait('手机号转钱','#record_account');
  const rows=u.all('#record_account'),found=rows.filter(n=>strip(n.label)===mask(b));
  guard(u.focus.endsWith('TransferMoneyActivity')&&rows[0]===found[0]&&found.length===1&&
    /^SIT[A-Z0-9]{1,7}|浙商银行/.test(u.all('#record_title')[0]?.label??''),'往来列表第一项与唯一登记的本行钱包掩码不符');
  u.touch(found[0]);await u.refresh(1550);
}
async function fromBill(s:Session,a:DataItem,b:DataItem,phone:boolean){
  const u=s.ui;
  // 只从已核账的同向钱包编号交易选取历史凭证，手机号入口仍绑定 123。
  const sources=phone?['CASE-123']:['CASE-134','CASE-136','CASE-027'];
  const candidates=sources.flatMap(source=>{
    const round=limitRound(source);
    const path=round.checked||join(reportsDir(),liveLedger(source),source+'-checked.json');
    if(round.blocked||!existsSync(path))return [];
    const old=JSON.parse(readFileSync(path,'utf8'));
    if(old.id!==source||old.payer!==hash(a.fields.walletId)||old.negative||old.limited||old.failed||
      old.cents!==(source==='CASE-027'?101:1)||old.before-old.after!==old.cents||!old.proof||
      !Number.isFinite(Date.parse(old.at))||!old.checkedAt)return [];
    return [old];
  });
  const old=candidates.sort((x,y)=>Date.parse(y.at)-Date.parse(x.at))[0];
  guard(old,'没有当前付款方已核账的原交易，不使用陌生交易回填');
  // 首页校验当前余额，原交易行和详情单独核对当时的余额与凭证。
  u.expectHome(a,s.targetBalance);
  await openRecords(u,a,true);
  const proof=await receiptFromRecords(u,a,'转钱包-转给',false,old.after,Date.parse(old.at),false,old.cents);
  guard(proof===old.proof,'原转账凭证不一致');
  await u.wait('给TA转钱','交易详情');
  if(phone){
    const row=u.one('~收款钱包手机号码');
    guard(row.label.replace(/\d+个星号/g,'').replace(/\D/g,'')===b.fields.phone.slice(0,3)+b.fields.phone.slice(-2)||
      row.label.replace(/\D/g,'')===b.fields.phone,'原手机号掩码不符');
    if(!row.label.includes(b.fields.phone)){
      u.touch(row);await u.refresh(1100);
      guard(u.nodes.some(n=>n.label.replace(/\D/g,'')===b.fields.phone),'原交易完整手机号不符');
    }
  }
  s.captureCheckpoint('核实原交易时间、凭证号及给TA转钱入口');
  await u.tap('给TA转钱','交易详情',1550);
}
async function expandedProof(u:SitDevice,withMemo:boolean){
  if(!u.has('查看更多')&&!u.has('~流水号'))await u.swipe(true,'当前状态');
  if(u.has('查看更多'))await u.tap('查看更多','凭证号');
  return transferProof(u.nodes.map(n=>n.label),withMemo);
}
// 双边核账仅使用对应登记账号。035 收款号使用已核实的登记密码。036 恢复收款号使用同号短信，与其他单卡场景一致。
export async function registeredLogin(u:SitDevice,a:DataItem,receiptCase=false){
  u.loginReady(a);
  if(a.id==='sit-huangpeng'&&!receiptCase)return u.login(a);
  guard(a.id==='sit-round8-01'||a.id==='sit-yujianping'||a.id==='sit-liyu'&&a.fields.walletId.endsWith('6939')&&a.fields.bank==='浙商银行'&&a.fields.walletLevel==='二类'||receiptCase&&a===trialAccount(u,'6962'),'不是本轮双边核账账号');
  const key='#user_activity_login_input_pwd',btn='#abl_pre_next',account='#common_view_decp_account_et';
  const match=()=>u.focus.endsWith('PreLoginActivity')&&u.one(account).label.replace(/\D/g,'')===a.fields.phone&&u.one('#cb_pre_chk_agree').attrs.checked==='true';
  guard(u.focus.endsWith('PreLoginActivity')&&u.has('手机号登录','密码登录')&&
    !u.has('~人脸')&&!u.has('~频繁')&&!u.has('~错误'),'未确认登录页或需要人工确认');
  await u.fillLoginPhone(a);await u.agreeLogin(a);guard(match(),'登录对象变化');
  if(u.one('#tv_pre_input_tip').label==='手机号登录')await u.tap('密码登录','手机号登录',1200);
  const ready=()=>match()&&u.one('#tv_pre_input_tip').label==='密码登录'&&u.one(key).label==='请输入登录密码'&&u.one(btn).attrs.enabled==='false';
  guard(ready(),'未确认空白密码框');
  if(u.one(key).attrs.focused!=='true')await u.tap(key,'请输入登录密码',1100);
  guard(ready()&&u.one(key).attrs.focused==='true','焦点不符');
  const pwd=a.fields.loginPwd;
  await u.keys('login',pwd.replace(/\d/g,''));u.loginNumbers();await new Promise(r=>setTimeout(r,600));
  await u.keys('login-num',pwd.replace(/[a-z]/g,''));await u.refresh(1100);
  guard(match()&&u.one(key).label.length===pwd.length&&u.one(btn).attrs.enabled==='true'&&u.one('#common_view_layout_action_btn_tv').label==='登录','登录按钮、对象或密码长度异常，未提交');
  await u.tap(btn,'密码登录',3100);
  if(u.has('同意并登录'))await u.tap('同意并登录','同意并登录',2100);
  await u.until(()=>u.focus.endsWith('BioGuideAfterLoginActivity')||u.focus.endsWith('MainActivity')||u.focus.endsWith('VerifyCodeActivity'),'未能确认本次登录，不重复提交',10);
  if(u.focus.endsWith('VerifyCodeActivity'))await u.submitLoginSms(a);
  if(u.focus.endsWith('BioGuideAfterLoginActivity')&&u.has('登录成功','推荐开通指纹快捷登录','开启','暂不开启'))await u.tap('暂不开启','登录成功',2100);
  await u.finishLogin(a);
}
export async function preparePacketLogin(s:Session){
  const u=s.ui;
  if(['CASE-141','CASE-144','CASE-145','CASE-151'].includes(s.id)){
    // 同一进程连续换号时出现验证码提交后长时间停留和空首页。仅在已退出、尚未提交登录时重开。
    guard(u.focus.endsWith('PreLoginActivity')&&u.has('手机号登录','密码登录')&&
      !u.has('~错误')&&!u.has('~频繁')&&!u.has('~人脸')&&u.ctx.activity(true)===u.focus,'未确认已退出，不重开应用');
    u.shell('am','start','-W','-S','-n',sitApp+'/.DcepLauncherActivity');
    await u.refresh(3500);await u.wait('手机号登录','密码登录');
  }
}
export async function trialSwitch(s:Session,next:DataItem,expected?:number){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);
  if(!s.journal.started)s.journal.begin(s.runId,s.id,'SWITCH');
  u.loginReady(s.target);u.loginReady(next);
  await u.logout(s.target);s.target=next;
  await preparePacketLogin(s);
  if(s.id==='CASE-136'&&next.id==='sit-round8-01')await u.login(next);
  else await registeredLogin(u,next,['CASE-035','CASE-141','CASE-145','CASE-144'].includes(s.id));
  s.targetBalance=u.balance();u.expectHome(next,expected??s.targetBalance);
}
async function switchReceipt(s:Session,b:DataItem,on:boolean,wasOn:boolean){
  s.journal.phone(s.runId,b.id,wasOn);s.changed=true;
  if(wasOn===on)await changeReceipt(s,b,!on);
  await changeReceipt(s,b,on);
  s.captureCheckpoint('重新进入本行手机号收款，已'+(on?'开启':'关闭'));
  await returnFromScenario(s);
  s.evidence='原开关'+(wasOn?'开':'关')+'，已实际切至'+(on?'开启':'关闭')+'，退出重进回读一致。';
}

export async function runReceiptOff(s:Session){
  const u=s.ui,a=trialAccount(u,'5486'),b=trialAccount(u,'6962');
  guard(s.id==='CASE-036'&&s.origin===b&&u.calibration.id==='vivo-v2133a-4239','需从本行实名收款钱包 6962 开始');
  u.loginReady(a);u.loginReady(b);
  let wasOn:boolean|undefined,prior='',before=0;
  try{
    await s.stage('receiver',async()=>{
      s.journal.begin(s.runId,s.id,'SWITCH');
      wasOn=(await receiptPage(u,b)).on;
      await switchReceipt(s,b,false,wasOn);
    });
    await s.stage('owner',async()=>{
      await trialSwitch(s,a);before=u.balance();u.expectHome(a,before);
      prior=await activityBaseline(s,'付款钱包原始交易列表');
      s.evidence='付款方为另一已登记的浙商钱包 5486，余额 '+fmt(before)+' 元。';
    });
    await s.stage('entry',async()=>{
      await fillRecipient(u,b,false,true,true,true);
      s.evidence='从另一账号按完整手机号向 6962 发起转钱，选择浙商银行。';
    });
    await s.stage('verify',async()=>{
      if(!recipientUnavailable(u)){
        guard(u.focus.endsWith('TransferMoneyActivity')&&u.has('浙商银行,浙商银行已选中')&&
          u.one('#common_view_decp_account_et').label.replace(/\D/g,'')===b.fields.phone&&
          u.one('#transfer_phone_next_btn').attrs.enabled==='true','未核实本行和手机号');
        await u.tap('#transfer_phone_next_btn','手机号转钱',1550);
        await u.until(()=>recipientUnavailable(u)||u.has('收款钱包','立即转钱'),'未收到明确的手机号收款关闭提示，未付款');
      }
      check(recipientUnavailable(u)&&!u.has('立即转钱'),'手机号收款关闭后未明确拦截，未付款');
      s.captureCheckpoint('应用提示在所选机构无钱包或关闭手机号转钱');
      s.evidence='该实名钱包已核实存在，收款关闭后本行明确提示无钱包或关闭手机号转钱，未进入金额页。';
    });
    await s.stage('exercise',async()=>{
      await returnFromScenario(s);u.expectHome(a,before);
      check(!!prior&&await activityBaseline(s,'拦截后的近期交易列表')===prior,'流水有变化');
      s.evidence='拒绝后余额 '+fmt(before)+' 元不变，流水列表逐项一致。';
    });
  }finally{
    if(wasOn!==undefined)await s.stage('restore-phone',async()=>{
      u.read();
      if(!u.has('#ll_pay_and_collect')&&!u.focus.endsWith('PreLoginActivity'))await returnFromScenario(s);
      if(s.target!==b)await trialSwitch(s,b,s.originBalance);
      u.expectHome(b,s.originBalance);
      const state=await receiptPage(u,b);
      if(s.changed&&state.on!==wasOn)await changeReceipt(s,b,wasOn!);
      check(receiptSwitch(u,b.fields.phone).on===wasOn,'手机号收款没有恢复');
      s.captureCheckpoint('复核原开关');await returnFromScenario(s);u.expectHome(b,s.originBalance);
      s.changed=false;s.evidence='收款方余额 '+fmt(s.originBalance)+' 元未变，重进核对原开关一致。';
    });
  }
}

export async function runTransferTrial(s:Session){
  const {ui:u,id}=s,phone=phoneTrial(id),withMemo=memoTrial(id),both=phone||withMemo;
  const a=trialAccount(u,phone?'5486':'6848'),b=trialAccount(u,phone?'6962':'5486');
  const book=new LiveBook(id,s.runId,a.fields.walletId,s.options.previousChecked);
  let before=0,since=0,proof='',serial='',reserved=false,wasEnabled:boolean|undefined,credited=false;
  const verifyOrder=()=>{
    assertTrialDraft(u,a,b,before,phone);
    guard(u.one(field).label==='0.01'&&u.one(next).attrs.enabled==='true'&&u.one(next).label==='立即转钱'&&
      u.one(postscript).label===(withMemo?memoValue:'添加附言'),'立即转钱、金额或附言不符');
  };
  guard(transferTrial(id)&&s.options.confirmBusiness===id&&!s.options.focusRetries&&s.origin===(phone?b:a)&&
    u.calibration.id==='vivo-v2133a-4239'&&/^\d{6}$/.test(a.fields.payPwd)&&a.fields.payPwd===loadConventions().payPwd,
    '仅在本次确认的本行测试钱包进行一笔转账');
  book.check();verifyLayouts(u);
  if(both){u.loginReady(a);u.loginReady(b);}
  try{
    if(phone)await s.stage('receiver',async()=>{
      s.journal.begin(s.runId,id,'SWITCH');
      const state=await receiptPage(u,b);
      wasEnabled=state.on;
      if(id==='CASE-035')return switchReceipt(s,b,true,state.on);
      if(!state.on){
        s.journal.phone(s.runId,b.id);s.changed=true;await changeReceipt(s,b,true);
      }
      s.captureCheckpoint('实名收款方的手机号收款状态');
      await returnFromScenario(s);
      s.evidence=state.on?'原实名钱包已允许手机号收款。':'实名收款方原来关闭手机号收款，临时开启并重进核实。';
    });
    await s.stage('owner',async()=>{
      if(phone)await trialSwitch(s,a);
      before=u.balance();u.expectHome(a,before);
      guard(before>=1,'付款钱包余额不足一分');
      s.evidence='本行 '+a.fields.walletId.slice(-4)+' → '+b.fields.walletId.slice(-4)+'，付款前余额 '+fmt(before)+' 元。';
    });
    await s.stage('entry',async()=>{
      u.expectHome(a,before);
      if(id==='CASE-132')await fromRecent(u,b);
      else if(id==='CASE-134'||id==='CASE-133')await fromBill(s,a,b,phone);
      else {
        await fillRecipient(u,b,!phone,phone,true);
        if(phone)await queryRecipient(u,b.fields.phone);
        else {
          const input=u.one('#common_view_decp_account_et');
          guard(input.attrs.focused==='true'&&input.label.replace(/\D/g,'')===b.fields.walletId&&
            u.one('钱包编号转钱').attrs.selected==='true','钱包编号或焦点不匹配');
          u.tapPoint(u.calibration.funds!.confirm);await u.refresh(1900);
        }
      }
      await u.wait('收款钱包','立即转钱',field);assertTrialDraft(u,a,b,before,phone);
      guard(!u.one(field).label,'预填金额未清空，不继续');
      s.evidence=(phone?'已核对收款方完整手机号、实名状态':'本行专用收款钱包掩码、匿名状态')+'及付款方余额，金额为空。';
    },true);
    await s.stage('amount',async()=>{
      if(id==='CASE-035'){
        // 金额已显示时，支付条件校验可能尚未返回。等到本单按钮就绪，不重复录入。
        assertTrialDraft(u,a,b,before,true);
        guard(!u.one(field).label&&u.one(field).attrs.focused==='true','金额框不是初始状态');
        await u.keys('amount','0.01');await u.refresh(1600);
        await u.until(()=>u.focus.endsWith('TransferEnterAmountActivity')&&u.has(field,next)&&
          u.one(field).label==='0.01'&&u.one(next).attrs.enabled==='true','转账金额或按钮状态不符，未付款',5);
      }else await amountOne(u);
      verifyOrderBeforeMemo();
      if(u.one(field).attrs.focused==='true'){
        guard(u.one(next).bounds[1]>u.calibration.funds!.buttonTop,'未确认键盘收起位置');
        u.tapPoint(u.calibration.funds!.dismiss);await u.refresh(1100);
      }
      verifyOrderBeforeMemo();guard(u.one(field).attrs.focused==='false','输入焦点仍在金额栏，未付款');
    });
    function verifyOrderBeforeMemo(){
      assertTrialDraft(u,a,b,before,phone);
      guard(u.one(field).label==='0.01'&&u.one(postscript).label==='添加附言','初始金额或附言不符');
    }
    if(withMemo)await s.stage('memo',async()=>{
      await memo(u);verifyOrder();
      s.evidence='已回读标签并清空，手输混合字符 19、20 字逐字匹配，超出的第 21 字未写入。';
    },true);
    const auth=()=>{
      transferAuth(u);
      guard(strip(u.one('#transfer_item_payee_wallet_id_tv').label)===(phone?masked(b.fields.phone):mask(b))&&
        u.one(postscript).label===(withMemo?memoValue:'添加附言'),'验密页对象或附言已变化');
    };
    await s.stage('verify',async()=>{
      u.read();verifyOrder();s.captureCheckpoint('提交前核实本次收款方、转账金额和附言');
      book.reserve(before);reserved=true;since=Date.now();
      await u.tap(next,'立即转钱',1450);
      await u.until(()=>u.has('收款人身份确认')||u.has('继续转钱')||u.has('请输入钱包支付密码')||u.has('~人脸识别')||
        u.has('~验证指纹'),'已点击立即转钱，未确认后续页面，不重试');
      const name=u.has('收款人身份确认');
      if(name){guard(phone,'预期为匿名收款人，停止');await confirmName(u,b);}
      if(u.has('继续转钱')){
        const hint=phone?'请再次核对转钱信息':u.has('对方未实名')?'对方未实名':'请再次核对转钱信息';
        guard(u.has(hint)&&!u.has('收款人身份确认'),'核对转账提示不符');
        s.captureCheckpoint('转钱对象确认提示');await u.tap('继续转钱',hint,1350);
      }
      guard(!u.has('~人脸识别')&&!u.has('~验证指纹'),'需要本人完成人脸或指纹验证');
      await u.wait('请输入钱包支付密码');auth();
      s.evidence=(phone?(name?'已按实名登记核对姓名首字。':'未出现姓名首字提示。'):'')+'确认 0.01 元，进入钱包支付密码验证。';
    },true);
    await s.stage('exercise',async()=>{
      u.read();auth();await u.keys('pwd',a.fields.payPwd);await u.refresh(2600);
      await transferResult(u);
      const destination=strip(u.one('#cashier_result_tv_id').label);
      check(u.one('#cashier_result_tv_inst').label===b.fields.bank&&
        (destination===mask(b)||phone&&destination===masked(b.fields.phone)),'成功页的收款方不匹配，先核账');
      s.captureCheckpoint('本次转钱包成功与实际收款方');
      if(id==='CASE-133'||id==='CASE-134'){
        // 从交易详情发起时，“完成”可能直接回到原钱包背面。
        await u.tap('完成','转钱包成功',1450);
        await u.until(()=>u.has('#ll_pay_and_collect')||u.has('更多功能','#main_back_bottom_tv_return_front'),
          '付款后未返回原钱包，先核对本笔，不再提交',5);
        if(u.has('更多功能','#main_back_bottom_tv_return_front'))await u.front();
        await u.waitFront(a);
      }else await finishPayment(u,'转钱包成功');
      await u.until(()=>u.balance()===before-1,'支付后余额未确认，禁止重试');
      u.expectHome(a,before-1);s.targetBalance=before-1;if(!phone)s.expectedEnd=before-1;
      s.evidence='密码验证后成功，余额 '+fmt(before)+' → '+fmt(before-1)+' 元。';
    },true);
    await s.stage('proof',async()=>{
      proof=await receipt(u,a,'转钱包-转给',false,before-1,since);
      if(both)serial=await expandedProof(u,withMemo);
      s.captureCheckpoint(withMemo?'本次支出流水号和完整附言':'本次一分支出凭证');
      await exitReceipt(u);u.expectHome(a,before-1);
      s.evidence='本次支出时间、金额、余额和凭证已核实。'+(withMemo?'附言全文一致。':'');
    });
    if(id==='CASE-132')await s.stage('recent',async()=>{
      await fromRecent(u,b);await u.wait(field,'立即转钱');assertDraft(u,a,b,before-1);
      guard(!u.one(field).label,'重进后仍有原金额');s.captureCheckpoint('再次打开往来列表首项，同一钱包且金额为空');
      await returnFromScenario(s);
    });
    if(both)await s.stage('received',async()=>{
      await trialSwitch(s,b);
      if(phone){u.expectHome(b,s.originBalance+1);s.expectedEnd=s.originBalance+1;credited=true;}
      await receipt(u,b,'转钱包-来自',true,s.targetBalance,since);
      check(!!serial&&await expandedProof(u,withMemo)===serial,'双方流水号不一致');
      s.captureCheckpoint('本次收入方流水号'+(withMemo?'和完整附言':''));
      await exitReceipt(u);u.expectHome(b,s.targetBalance);
      s.evidence='收款方本次收入 0.01 元，余额 '+fmt(s.targetBalance)+' 元。双方流水号一致。'+(withMemo?'双方 20 字附言逐字相同。':'');
    });
  }finally{
    if(!reserved&&s.target&&u.focus.startsWith('cn.gov.pbc.dcep/')&&!u.has('#ll_pay_and_collect')&&!u.focus.endsWith('PreLoginActivity')){
      await returnFromScenario(s);
    }
    if(phone&&wasEnabled!==undefined&&(!reserved||credited))await s.stage('restore-phone',async()=>{
      if(s.target!==b)await trialSwitch(s,b,s.originBalance);
      u.expectHome(b,s.expectedEnd??s.originBalance);
      const state=await receiptPage(u,b);
      if(s.changed&&wasEnabled!==undefined&&wasEnabled!==state.on)await changeReceipt(s,b,wasEnabled);
      check(receiptSwitch(u,b.fields.phone).on===wasEnabled,'手机号收款没有恢复');
      s.captureCheckpoint('实名钱包手机号收款原开关复核');await returnFromScenario(s);
      s.changed=false;s.evidence='重进确认手机号收款已恢复至原状态。';
    });
  }
  guard(!s.changed&&proof&&(!both||serial),'未完成本笔交易核对');
  book.settle(before-1,proof);
  if(id==='CASE-134'||id==='CASE-136'){
    const items=loadData(),owner=items.find(i=>i.id===a.id);
    guard(owner?.verified&&!owner.skip&&owner.fields.walletId===a.fields.walletId&&
      owner.fields.balance===a.fields.balance,'登记的付款钱包已变化，请核对余额');
    owner.fields.balance=fmt(before-1);
    saveData(items);
  }
}
