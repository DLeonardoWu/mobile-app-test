import type {Session} from './sitRun.ts';
import {preparePos} from './pos.ts';
import {posTarget} from './knowledge.ts';
import {businessToken} from './limitRetest.ts';
import {posCents} from './b08Plan.ts';
import {boundaryCents,mayHitLimit} from './b09Plan.ts';
import {runQuota,raiseForTransfer} from './walletQuota.ts';
import {statusScenarios} from './scenarioStatus.ts';
import {cardScenarios} from './scenarioCards.ts';
import {cardOrder,orderOwner} from './cardOrder.ts';
import {topupTrial} from './b10Plan.ts';
import {activityBaseline} from './b04Live.ts';
import type {SitDevice} from './sitDevice.ts';
import {LiveBook} from './b04Book.ts';
import {assertDraft,liveRecipient,paymentAmount,transferResult} from './b04Live.ts';
import {loadConventions,type DataItem} from './data.ts';
import {fillRecipient,verifyLayouts,finishPayment,receipt,exitReceipt,openRecords,receiptRow,verifyReceiptDetail} from './fundsRun.ts';
import {check,guard} from './sitDevice.ts';
import {toggleCycle} from './paySettings.ts';
import {returnFromScenario} from './independentRun.ts';

const field='#transfer_item_money_editable_amount_et',next='#transfer_next_bt';
const compact=(v:string)=>v.replace(/\s/g,'');
// 只接受本单的收银台。键盘弹起时底层的「立即付钱」按钮仍在页面层级中。
export function posCashier(u:SitDevice,payee:string,phone:string,value:string,before:number,ordered=false){
  if(!u.focus.endsWith('CashierMainActivity')||!u.has('#cashier_payee_name','#cashier_tv_payer_wallet_name',
    '#cashier_tv_payer_wallet_id','#cashier_main_amount','#cashier_tv_payer_wallet_extra')||
    u.one('#cashier_payee_name').label.match(/^向\s+(.+?)\s+付款$/)?.[1]!==payee||
    u.one('#cashier_tv_payer_wallet_name').label!=='浙商银行钱包'||
    u.one('#cashier_tv_payer_wallet_id').label!=='('+phone.slice(-4)+')'||
    u.one('#cashier_main_amount').label!==value||['~指纹','~人脸','~储蓄卡','~信用卡'].some(x=>u.has(x)))return;
  const balance=compact(u.one('#cashier_tv_payer_wallet_extra').label);
  const exact='可用'+(before/100).toFixed(2)+'元';
  const hint=ordered&&before===0&&value==='0.01'&&balance==='可用0.00元，支持随用随充，从银行卡补足';
  if(ordered?!hint:balance!==exact)return;
  const info='付款钱包浙商银行浙商银行钱包('+phone.slice(-4)+')'+balance;
  if(u.all('~银行卡').some(n=>!hint||!(n.id==='cashier_tv_payer_wallet_extra'||
    n.id==='cashier_cv_payer_info'&&compact(n.label)===info)))return;
  if(u.has('请输入钱包支付密码','#cashier_main_cl_pwd_root_view','#cashier_pwd_password_input','#cashier_pwd_amount')&&
     u.one('#cashier_pwd_password_input').label==='密码输入栏'&&u.one('#cashier_pwd_amount').label===value)return 'pin';
  if(!u.has('~密码')&&!u.has('#cashier_main_cl_pwd_root_view')&&u.has('#cashier_main_bt_next')&&
     u.one('#cashier_main_bt_next').label==='立即付钱')return 'confirm';
}
// 仅处理本笔商户、金额完全匹配的终态。未知错误仍须保留原单待核。
export function cardPaymentDeclined(u:SitDevice,payee:string,value:string){
  return u.focus.endsWith('CashierResultActivity')&&value==='0.01'&&
    u.has('#cashier_result_title','#cashier_result_detail','#cashier_result_amount','#cashier_result_counterparty','#cashier_result_finish')&&
    u.one('#cashier_result_title').label==='支付失败'&&u.one('#cashier_result_detail').label==='交易失败'&&
    u.one('#cashier_result_amount').label===value&&compact(u.one('#cashier_result_counterparty').label)==='付钱给'+compact(payee)&&
    u.one('#cashier_result_finish').label==='完成';
}
// 商户扣款成功与银行补足是两笔不同的账。两者都要核对，卡序本身不能代替实际卡尾。
export async function fundingReceipt(s:Session,since:number,order:string,before=0){
  const packet=s.id==='CASE-144';
  guard(!packet||before>0&&before<100,'原余额与差额不符');
  const value=packet?100-before:1,creditedBalance=before+value;
  const {ui:u,target:a}=s,first=order.split(',')[0];
  u.expectHome(a,0);
  await openRecords(u,a,true);
  try{
    const matches=()=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&
      ['随用随充','充钱包-'].some(kind=>receiptRow(n.label,kind,true,creditedBalance,since,value)));
    await u.until(()=>matches().length>0,'未匹配本次银行卡补足记录，需核对原单');
    const rows=matches();
    guard(rows.length===1,'同金额补足记录不唯一，需核对原单');
    const kind=rows[0].label.startsWith('随用随充')?'随用随充':'充钱包-';
    u.touch(rows[0]);await u.refresh(1500);await u.wait('交易成功','当前状态');
    if(u.has('查看更多'))await u.tap('查看更多','当前状态');
    const proof=await verifyReceiptDetail(u,a,kind,true,creditedBalance,since,false,value);
    s.captureCheckpoint('实际补足金额、银行卡及凭证');
    const tails=u.nodes.map(n=>compact(n.label).match(/^浙商银行(?:储蓄卡)?[(（](\d{4})[)）]$/)?.[1]).filter(Boolean);
    guard(tails.length===1&&order.split(',').includes(tails[0]!),'实际扣款卡不可核实，不推定首卡扣款');
    const position=tails[0]===first?1:2;
    s.evidence=packet?'本人浙商储蓄卡补足 '+(value/100).toFixed(2)+' 元，支付前余额合计 1.00 元。':'本行卡补足 '+(value/100).toFixed(2)+' 元，实际扣款为'+(value===1?'调序后':'当前')+'第 '+position+' 张卡。';
    return {proof,position};
  }finally{
    if(u.has('当前状态','交易详情'))await exitReceipt(u);
    else if(u.has('流水打印')||u.has('筛选','交易记录')){
      await u.back(u.has('流水打印')?'流水打印':'交易记录');await u.front();
    }
  }
}
// 免密按实际消费渠道验证。验密策略不符时仍需先完成原单核账和设置恢复。
export async function runPosPayment(s:Session,limits:(s:Session,pay:()=>Promise<void>)=>Promise<void>){
  const {ui:u,target:a,id,targetBalance:before}=s,amount=posCents(id),target=posTarget();
  guard(amount&&target?.environment==='sit'&&s.options.confirmBusiness===businessToken(id)&&!s.options.focusRetries,
    '未确认当前环境、商户和本笔 POS 消费');
  const ordered=id==='CASE-031';
  let bankProof:string|undefined,position=0,baseline='',declineProof='';
  const value=(amount/100).toFixed(2),after=ordered?0:before-amount,book=new LiveBook(id,s.runId,a.fields.walletId,s.options.confirmBusiness?.split('@')[1]);
  let submit!:ReturnType<typeof preparePos>,proof='',auth=false,since=0;
  const config=()=>guard(posTarget()?.version===target.version,'平台受理对象已变化，请重新核实');
  await s.stage('owner',async()=>{
    book.check();
    const payer=ordered?a===orderOwner(u)&&a.id==='sit-liyu'&&a.fields.walletId.endsWith('6939')&&before===0:
      a.id==='sit-yujianping'&&a.fields.walletId.endsWith('6848')&&before>=amount;
    guard(u.calibration.id==='vivo-v2133a-4239'&&payer&&
      a.fields.walletLevel==='二类'&&a.fields.bank==='浙商银行'&&a.fields.payPwd===loadConventions().payPwd&&
      /^\d{6}$/.test(a.fields.payPwd),ordered?'仅允许本行双卡钱包 6939 零余额实测':'请核实已登记的浙商二类钱包 6848、支付资料与余额');
    submit=preparePos(process.env.MTEST_POS_USER??'',process.env.MTEST_POS_PASSWORD??'',amount,target,'sit',ordered);
    s.evidence='已精确匹配 '+target.environment+' / '+target.merchant+'，浙商 '+a.fields.walletId.slice(-4)+' 支付前余额 '+(before/100).toFixed(2)+' 元。';
  });
  const pay=async(orderOfCards='')=>{
    let order!:Awaited<ReturnType<typeof submit>>;
    let confirmedByQuery=false;
    const codePage=()=>u.focus.endsWith('MainActivity')&&u.has('向商家付钱','#iv_close_pay','#iv_payment_code_qr_code')&&!u.has('~密码')&&!u.has('~人脸');
    const success=()=>u.focus.endsWith('CashierResultActivity')&&u.has('支付成功','#cashier_result_finish')&&
      u.one('#cashier_result_amount').label===value&&compact(u.one('#cashier_result_counterparty').label)==='付钱给'+compact(order.payee);
    const rejected=()=>ordered&&cardPaymentDeclined(u,order.payee,value);
    const cashier=()=>posCashier(u,order.payee,a.fields.phone,value,before,ordered);
    const pin=()=>cashier()==='pin',confirm=()=>cashier()==='confirm';
    await s.stage('amount',async()=>{
      config();book.check();u.read();u.expectHome(a,before);
      if(ordered)baseline=await activityBaseline(s);
      s.evidence=target.merchant+'，数量 1，金额 '+amount+' 分，原余额 '+(before/100).toFixed(2)+' 元。';
    });
    try{
      await s.stage('verify',async()=>{
        order=await submit(u,before,()=>{config();book.reserve(before);since=Date.now();},a.id);
        await u.refresh(650);
        for(let i=0;i<3&&!success()&&!pin()&&!confirm();i++)await u.refresh(850);
        if(confirm()){
          s.captureCheckpoint('本笔消费商户、金额和浙商付款钱包');
          await u.tap('#cashier_main_bt_next','#cashier_payee_name',1200);
          await u.until(()=>success()||pin(),'收银台未确认本单验密方式，请查原单');
        }
        // 本行 SIT 有时已扣款而前台仍是动态码。先按原消息号查询，不再提交。
        if(!success()&&!pin()&&codePage()&&order.accepted&&order.orderNo){
          const status=order.query()??'';
          confirmedByQuery=/状态码[：:]\s*PR00\b/.test(status);
          if(confirmedByQuery){
            u.read();
            if(codePage()){
              await u.tap('#iv_close_pay','向商家付钱',1100);
              await u.waitFront(a);await u.until(()=>u.balance()===after,'POS 原单返回 PR00，仍未读到预期余额，禁止重付');
              u.expectHome(a,after);
            }else confirmedByQuery=false;
          }
        }
        guard(success()||pin()||confirmedByQuery,'未核实本笔 POS 成功状态或同商户验密页，订单尾号 '+order.orderNo.slice(-4)+'，禁止重付');
        auth=pin();
        if(auth)s.captureCheckpoint('同商户与金额的空白支付密码输入栏');
        s.evidence='同帧两码 19 位一致。取图至请求 '+order.captureMs+' 毫秒，消息尾号 '+order.msgId.slice(-4)+
          '，订单尾号 '+order.orderNo.slice(-4)+'。'+(auth?'出现本单支付密码键盘。':confirmedByQuery?'未弹密码键盘，仍显示付钱码。原单 PR00 且余额差匹配。':'直接进入支付成功页，未输入密码。');
      },true);
      await s.stage('exercise',async()=>{
        if(auth){
          u.read();guard(pin(),'密码页账户、商户或金额发生变化，未输入密码');
          await u.keys('pwd',a.fields.payPwd);await u.refresh(1800);
          await u.until(()=>success()||rejected(),'输入一次支付密码后未确认支付结果，请查原单',4);
          if(rejected()){
            s.captureCheckpoint('同一笔商户支付失败结果',true);
            await u.tap('#cashier_result_finish','支付失败',1350);
            if(u.has('向商家付钱','#iv_close_pay'))await u.tap('#iv_close_pay','向商家付钱',950);
            await u.waitFront(a);u.expectHome(a,0);
            const current=await activityBaseline(s);
            guard(baseline&&current===baseline,'支付失败，钱包流水有变化，请查原单');
            declineProof=current;
            check(false,'支付失败／交易失败，钱包仍为零且收支列表未变。未获银行侧原因，无法确认扣款卡。');
          }
        }
        if(!confirmedByQuery){
          guard(success(),'未匹配本笔商户付款成功页');
          s.captureCheckpoint('对应商户和金额的支付成功页');
          await u.tap('#cashier_result_finish','支付成功',1150);
        }
        if(u.has('向商家付钱','#iv_close_pay'))await u.tap('#iv_close_pay','向商家付钱',950);
        await u.waitFront(a);await u.until(()=>u.balance()===after,'支付后余额差不符，禁止再次付款');
        u.expectHome(a,after);s.targetBalance=s.expectedEnd=after;
        s.evidence=order.payee+' '+(auth?'验密':'免密')+'支付 '+value+' 元，余额 '+(before/100).toFixed(2)+' → '+(after/100).toFixed(2)+' 元。';
      },true);
      await s.stage('proof',async()=>{
        let status='';
        try{status=order.query()??'';}catch{/* 即使查单接口不可用，也要核对客户端真实支出。 */}
        await openRecords(u,a,true);
        try{
          const rows=()=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&receiptRow(n.label,compact(order.payee),false,after,since,amount));
          await u.until(()=>rows().length>0,'未匹配本次商户支出流水',4);
          guard(rows().length===1,'存在多条相同金额与余额的候选流水');
          u.touch(rows()[0]);await u.refresh(1400);await u.wait('交易成功','当前状态',order.payee);
          if(u.has('查看更多'))await u.tap('查看更多','交易成功',950);
          guard(u.has('浙商银行钱包('+a.fields.phone.slice(-4)+')','商户全称',order.payee),'详情付款钱包或商户名称不符');
          proof=await verifyReceiptDetail(u,a,compact(order.payee),false,after,since,false,amount);
          s.captureCheckpoint('商户支出、付款钱包、余额和凭证号');
        }finally{
          if(u.has('当前状态','交易详情'))await exitReceipt(u);
          else if(u.has('筛选','交易记录')){await u.back('筛选');await u.front();}
        }
        u.expectHome(a,after);
        guard(order.accepted&&order.orderNo&&(confirmedByQuery||/状态码[：:]\s*PR00\b/.test(status)),'原单受理或查询状态未确认，请核对原单，不重付');
        s.evidence='POS 原单 PR00，'+order.payee+' 支出 '+value+' 元。唯一流水、余额、凭证、成功状态均匹配。';
      });
      if(ordered)await s.stage('funding',async()=>{
        const result=await fundingReceipt(s,since,orderOfCards);
        guard(result.proof!==proof,'补足与支付凭证重复');
        bankProof=result.proof;position=result.position;
      });
    }finally{
      if(!since&&u.has('向商家付钱','#iv_close_pay')){
        await u.tap('#iv_close_pay','向商家付钱',900);await u.waitFront(a);u.expectHome(a,before);
      }
    }
  };
  if(ordered){
    try{await cardOrder(s,pay);}
    finally{
      if(declineProof&&!s.changed){
        u.expectHome(a,0);
        book.closeCardFailure(0,declineProof,s.runId);
      }
    }
  }
  else if(id==='CASE-015'||id==='CASE-016')await toggleCycle(s,pay);
  else await limits(s,pay);
  guard(!s.changed&&proof&&s.expectedEnd===after,'支付或恢复证据不足');
  u.expectHome(a,after);book.settle(after,proof,false,bankProof);
  if(ordered)check(position===1,'发生次卡补足，未确认调序后首卡扣款');
  else if(id!=='CASE-019')check(auth===(id==='CASE-016'||id==='CASE-018'),'POS 消费验密方式与预期不符，原单已核账');
}
export function limitPrompt(u:SitDevice) {
  if(!/Transfer\w*Activity$|CashierResultActivity$/.test(u.focus))return;
  return u.nodes.find(n=>n.label.length<150&&/(超出|超过|超限|已达)/.test(n.label)&&/限额|单笔上限/.test(n.label)&&
    !/余额不足|银行卡限额/.test(n.label))?.label;
}
async function leaveLimitPrompt(s:Session){
  const u=s.ui;
  guard(limitPrompt(u),'超限提示已变化');
  const button=['取消','我知道了','知道了','暂不调整','返回','完成'].find(k=>u.all(k).length===1);
  if(button)await u.tap(button,button,1300);
  else await u.back(limitPrompt(u)!);
  if(u.has('请输入钱包支付密码'))await u.back('请输入钱包支付密码');
  if(u.has('放弃支付','继续支付'))await u.tap('放弃支付','继续支付');
  await returnFromScenario(s);
}
export async function runTransferCheck(s:Session){
  const {ui:u,target:a,id}=s,amount=s.id==='CASE-028'?1:boundaryCents(s.id),before=s.targetBalance;
  guard(amount&&s.options.confirmBusiness===id&&!s.options.focusRetries,'本条转账未单独确认');
  const value=(amount/100).toFixed(2),book=new LiveBook(id,s.runId,a.fields.walletId,s.options.previousChecked);
  let b!:DataItem,since=0,auth=false,proof='',baseline='',limited=false,inline=false;
  const blocked=()=>mayHitLimit(id)?limitPrompt(u):undefined;
  await s.stage('owner',async()=>{
    verifyLayouts(u);book.check();
    const payer=id==='CASE-028'?a.id==='sit-huangpeng'&&a.fields.walletId.endsWith('6962')&&a.fields.boundCardCount==='1':
      a.id==='sit-yujianping'&&a.fields.walletId.endsWith('6848');
    guard(u.calibration.id==='vivo-v2133a-4239'&&payer&&
      a.fields.walletLevel==='二类'&&a.fields.bank==='浙商银行'&&a.fields.payPwd===loadConventions().payPwd&&
      /^\d{6}$/.test(a.fields.payPwd)&&before>=amount,'需要指定二类付款钱包、已核实支付密码和足额余额');
    b=liveRecipient(id,a);
    guard(b.id==='sit-round8-01'&&b.fields.walletId.endsWith('5486'),'未匹配指定的本行收款钱包');
    s.evidence='浙商 '+a.fields.walletId.slice(-4)+' → 浙商 5486，本次 '+value+' 元，付款前余额 '+(before/100).toFixed(2)+' 元。';
  });
  const pay=async()=>{
    if(mayHitLimit(id))await s.stage('activity',async()=>{
      baseline=await activityBaseline(s,'发起转账前的交易记录');
      s.evidence='已取本笔之前的最近收支记录，余额 '+(before/100).toFixed(2)+' 元。';
    });
    const receiver=b.fields.walletId,mask=receiver.slice(0,4)+'********'+receiver.slice(-4);
    const draft=()=>{
      assertDraft(u,a,b,before);
      guard(paymentAmount(u.one(field).label,amount)&&u.one(next).label==='立即转钱'&&u.one(next).attrs.enabled==='true',
        '转账金额或按钮与本条用例不符');
    };
    const openDraft=async()=>{
      u.expectHome(a,before);
      await fillRecipient(u,b,true,false,['CASE-027','CASE-061'].includes(id));
      await u.wait('钱包编号转钱','#common_view_decp_account_et');
      const input=u.one('#common_view_decp_account_et');
      guard(input.attrs.focused==='true'&&u.one('钱包编号转钱').attrs.selected==='true'&&
        input.label.replace(/\D/g,'')===receiver,'收款钱包完整编号回读不一致');
      u.tapPoint(u.calibration.funds!.confirm);await u.refresh(1800);await u.wait('收款钱包','立即转钱',field);
      assertDraft(u,a,b,before);
      guard(!u.one(field).label&&u.one(field).attrs.focused==='true','金额框不是初始状态');
    };
    if(id==='CASE-061')await s.stage('over',async()=>{
      const prior=await activityBaseline(s,'超限前的余额与近期流水');
      try{
        await openDraft();await u.keys('amount','1.01');await u.refresh(1050);
        assertDraft(u,a,b,before);
        check(paymentAmount(u.one(field).label,101)&&limitPrompt(u)?.includes('超出支付限额')&&u.has('调整限额')&&
          u.one(next).attrs.enabled==='false','单笔限额 1 元，1.01 元未出现明确拦截或按钮仍可用，未提交');
        s.captureCheckpoint('1.01 元超出支付限额，立即转钱不可用');
      }finally{await returnFromScenario(s);}
      check(prior===await activityBaseline(s,'超限后的余额与近期流水'),'超限前后交易列表不一致');
      u.expectHome(a,before);
      s.evidence='单笔 1 元，输入 1.01 元提示超出支付限额，付款按钮禁用。余额与近期流水不变。';
    });
    await s.stage('amount',async()=>{
      await openDraft();
      if(amount===99){
        // vivo 转账页数字 9 与编号键盘同位，通用金额表的 9 在此页会落到小数点。
        await u.keys('amount','0.');await u.refresh(500);
        for(const prefix of ['0.','0.9']){
          assertDraft(u,a,b,before);
          guard(u.one(field).attrs.focused==='true'&&u.one(field).label===prefix,'转账小数输入不符，未提交');
          u.tapPoint(u.calibration.recipientDigits[9]);await u.refresh(500);
        }
      }else{
        await u.keys('amount',value);await u.refresh();
      }
      if(blocked()){
        assertDraft(u,a,b,before);
        guard(paymentAmount(u.one(field).label,amount)&&u.one(next).attrs.enabled==='false'&&
          u.has('调整限额')&&blocked()?.includes('超出支付限额'),'转账超限提示、金额或禁用状态与预期不符');
        inline=true;
        s.evidence='回读 '+value+' 元。'+blocked()+'。立即转钱已禁用，显示调整限额入口。';
        return;
      }
      draft();
      if(u.one(field).attrs.focused==='true'){
        guard(u.one(next).bounds[1]>u.calibration.funds!.buttonTop,'金额键盘布局异常');
        u.tapPoint(u.calibration.funds!.dismiss);await u.refresh(1100);draft();
      }
      guard(u.one(field).attrs.focused==='false','金额键盘未收起');
      s.evidence='目标机构、完整钱包编号回读和掩码一致。拟转出 '+value+' 元。';
    }).catch(async error=>{
      // 仅在提交键尚未点击时退出未付款草稿，随后由外层恢复原开关或限额。
      await u.refresh(850);
      if(u.focus.endsWith('TransferMoneyActivity')&&u.has('手机号转钱','钱包编号转钱','#iv_transfer_money_account_back')&&
          u.one('钱包编号转钱').attrs.selected==='true'&&!u.has('立即转钱')){
        await returnFromScenario(s);
      }else if(u.focus.endsWith('TransferEnterAmountActivity')&&!u.has('请输入钱包支付密码')&&!u.has('继续转钱')){
        assertDraft(u,a,b,before);
        await returnFromScenario(s);
      }
      throw error;
    });
    if(id==='CASE-027')await s.stage('raise',async()=>{
      const hint=blocked();
      guard(inline&&hint,'未确认支付前拦截，停止调额');
      await raiseForTransfer(s,hint);
      await u.until(()=>!blocked()&&u.has('立即转钱')&&u.one(next).attrs.enabled==='true','调额后原转账未开放');
      draft();
      if(u.one(field).attrs.focused==='true'){
        guard(u.one(next).bounds[1]>u.calibration.funds!.buttonTop,'金额键盘位置不符');
        u.tapPoint(u.calibration.funds!.dismiss);await u.refresh(1200);draft();
      }
      guard(u.one(field).attrs.focused==='false','未收起键盘');
      inline=false;
      s.captureCheckpoint('调额后原收款钱包、1.01 元金额和可用的立即转钱按钮');
      s.evidence='从原超限提示调高至 2 元，收款方与原 1.01 元金额未变，付款按钮恢复可用。';
    });
    const directly=()=>u.focus.endsWith('CashierResultActivity')&&(u.has('转钱包成功')||u.has('#verification_intro_finish','指纹支付','开启'));
    const password=()=>/Transfer\w*Activity$/.test(u.focus)&&u.has('请输入钱包支付密码','密码输入栏')&&
      paymentAmount(u.one('#common_pwd_tv_pwd_amount').label,amount)&&u.one('#common_pwd_password_input').label==='密码输入栏'&&
      u.one('#transfer_item_payee_wallet_cl').label.startsWith(b.fields.bank)&&compact(u.one('#transfer_item_payee_wallet_id_tv').label)===mask&&
      u.one('#transfer_item_payer_wallet_cl').label.startsWith('浙商银行')&&paymentAmount(u.one(field).label,amount)&&!u.has('继续转钱');
    await s.stage('verify',async()=>{
      u.read();
      if(inline){
        assertDraft(u,a,b,before);
        guard(blocked()&&paymentAmount(u.one(field).label,amount)&&u.one(next).attrs.enabled==='false','未确认原订单限额拦截');
        book.reserve(before);
        s.evidence='输入金额后已拦截。'+blocked()+'。未点击不可用的付款按钮。';
        return;
      }
      draft();
      s.captureCheckpoint('提交前核对转账金额及收款钱包');
      // 免密时首个确认键就可能发生扣款，在此之前占用本条交易。
      book.reserve(before);since=Date.now();
      await u.tap(next,'立即转钱',1450);
      await u.until(()=>!!blocked()||u.has('继续转钱')||u.has('请输入钱包支付密码')||directly(),'提交后状态不明，先核账，不重复发起');
      if(u.has('继续转钱')){
        const hint=u.has('对方未实名')?'对方未实名':'请再次核对转钱信息';
        guard(u.has(hint)&&!u.has('收款人身份确认'),'继续转钱提示不符');
        s.captureCheckpoint('本行钱包转钱确认提示');
        await u.tap('继续转钱',hint,1400);
      }
      await u.until(()=>!!blocked()||u.has('请输入钱包支付密码')||directly(),'没有明确的验密或成功页面，不重试');
      if(blocked()){
        s.captureCheckpoint('本笔转账超限提示');
        s.evidence='验密前已提示超限。'+blocked();return;
      }
      auth=password();
      guard(auth||directly(),'未核对同笔转账的验密方式，停止输入');
      s.captureCheckpoint(auth?'转钱包支付密码键盘':'直接进入转钱包结果页');
      s.evidence='转钱包 '+value+' 元，'+(auth?'弹出支付密码键盘，金额和收款方已核实。':'未输入支付密码，直接进入结果页。');
    },true);
    await s.stage('exercise',async()=>{
      if(auth){
        u.read();guard(password(),'验密页面已变化，未输入密码');
        await u.keys('pwd',a.fields.payPwd);await u.refresh(2300);
      }
      if(mayHitLimit(id)){
        await u.until(()=>!!blocked()||directly(),'未识别到超限提示或明确的成功结果，不重试',5);
        const msg=blocked();
        if(msg){
          limited=true;
          s.captureCheckpoint('本次超出限额的原始提示');
          const actions=u.nodes.filter(n=>/调[整高]|提[高升]|修改限额/.test(n.label)&&n.label.length<=14).map(n=>n.label);
          if(inline)await returnFromScenario(s);
          else await leaveLimitPrompt(s);
          u.expectHome(a,before);
          s.expectedEnd=before;
          s.evidence='转钱包 '+value+' 元被拦截。'+msg+'。'+(actions.length?'可用入口 '+actions.join('、'):'未见调额入口。');
          return;
        }
      }
      await transferResult(u,amount);
      const matched=u.one('#cashier_result_tv_inst').label===b.fields.bank&&compact(u.one('#cashier_result_tv_id').label)===mask;
      s.captureCheckpoint('本笔转钱包成功页');
      await finishPayment(u,'转钱包成功');
      await u.until(()=>u.balance()===before-amount,'余额差与本次转账不匹配，禁止重试');
      u.expectHome(a,before-amount);
      s.expectedEnd=s.targetBalance=before-amount;
      check(matched,'成功页收款方不匹配，请核账');
      s.evidence=(auth?'验密后':'免密')+'转出 '+value+' 元，余额 '+(before/100).toFixed(2)+' → '+(s.targetBalance/100).toFixed(2)+' 元。';
    },true);
    await s.stage('proof',async()=>{
      if(limited){
        const current=await activityBaseline(s,'超限拦截后核对交易列表');
        check(!!baseline&&baseline===current&&u.balance()===before,'拦截后的流水或余额发生变化，须核账');
        proof=current;
        s.evidence='转账被拦截，近期交易列表逐项一致，未新增支出。原余额 '+(before/100).toFixed(2)+' 元。';
        return;
      }
      proof=await receipt(u,a,'转钱包-转给',false,before-amount,since,false,amount);
      s.captureCheckpoint('本笔转出流水与凭证号');
      await exitReceipt(u);u.expectHome(a,before-amount);
      s.evidence='流水支出 '+value+' 元，余额、交易时间、成功状态和凭证号匹配。转钱包'+(auth?'要求验密。':'未要求验密。');
      if(topupTrial(id))s.evidence+='当笔由钱包余额全额支付，未触发银行卡自动补足。';
    });
  };
  if(id==='CASE-028'){
    const task=cardScenarios[id];
    try{
      await s.stage('inspect',()=>task.inspect(s));
      await s.stage('check',()=>task.exercise(s));
    }finally{await returnFromScenario(s);}
    await pay();
  }else if(id==='CASE-038'){
    const status=statusScenarios[id];
    await s.stage('bio',async()=>{
      try{await status.inspect(s);await status.exercise(s);s.captureCheckpoint('两入口核对指纹支付未开启');}
      finally{await returnFromScenario(s);}
    });
    await pay();
  }else if(boundaryCents(id))await runQuota(s,pay);
  else guard(false,'未登记的转账校验');
  const after=limited?before:before-amount;
  guard(!s.changed&&s.expectedEnd===after&&proof,'设置恢复或本次交易证明未完成');
  u.expectHome(a,after);
  book.settle(u.balance(),proof,limited);
  check(!mayHitLimit(id)||id==='CASE-027'||limited,'单笔限额为 1 元时超限交易未被拦截，已核实实际支出');
  check(id!=='CASE-038'||auth,'指纹未开启时未观察到密码验证');
  guard(id!=='CASE-027'||!limited,'已验证拦截，调额后支付尚未完成');
}
