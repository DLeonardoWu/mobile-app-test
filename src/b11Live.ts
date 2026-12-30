import type {Session} from './sitRun.ts';
import {check,guard} from './sitDevice.ts';
import {bankCredit,isBankTrial} from './b11Plan.ts';
import {LiveBook} from './b04Book.ts';
import {verifyLayouts,enterMoney,cardAuth,moneyPanel,receipt,exitReceipt,finishPayment,checkCard} from './fundsRun.ts';
import {loadConventions} from './data.ts';
import {biometric} from './scenarioBank.ts';
import {confirmChargeChoice,fundScenarios} from './scenarioDraft.ts';
import {returnFromScenario} from './independentRun.ts';

export async function runBankTrial(s:Session) {
  const {ui:u,id,target:a}=s,f=a.fields,charge=bankCredit(id),double=id==='CASE-099';
  const book=new LiveBook(id,s.runId,f.walletId),before=s.targetBalance,after=before+(charge?1:-1);
  const kind=charge?'充钱包':'转银行卡';
  let since=0,proof='',reserved=false;
  let verifyPanel:()=>void=()=>moneyPanel(u,charge,f.cardNo);
  await s.stage('owner',async()=>{
    guard(isBankTrial(id)&&s.options.confirmBusiness===id&&!s.options.focusRetries,'本笔交易需单独确认');
    verifyLayouts(u);book.check();u.expectHome(a,before);
    guard(a.id===(double?'sit-liyu':'sit-huangpeng')&&f.walletId.endsWith(double?'6939':'6962')&&
      f.bank==='浙商银行'&&f.walletLevel==='二类'&&f.boundCardCount===(double?'2':'1')&&/^\d{16,19}$/.test(f.cardNo)&&
      f.payPwd===loadConventions().payPwd&&/^\d{6}$/.test(f.payPwd)&&after>=0,'非指定绑卡测试样本、资料不匹配或余额不足');
    if(!double&&id!=='CASE-113')await checkCard(u,a,before);
    s.evidence='核对浙商钱包 '+f.walletId.slice(-4)+'，登记储蓄卡尾号 '+f.cardNo.slice(-4)+'，交易前余额 '+(before/100).toFixed(2)+' 元。';
  });
  try{
    await s.stage('inspect',async()=>{
      if(double)await fundScenarios[id].inspect(s);
      else if(id==='CASE-113')await checkCard(u,a,before,()=>s.captureCheckpoint('本次转银行卡的唯一已绑卡'));
      else await biometric(s);
    });
    await s.stage('amount',async()=>{
      if(double){
        await fundScenarios[id].exercise(s);
        s.evidence=s.evidence.replace('未确认支付，未制造余额不足。','确认前金额与本人登记卡匹配。');
        verifyPanel=await confirmChargeChoice(s);
      }else{
        if(id!=='CASE-113')await returnFromScenario(s);
        u.expectHome(a,before);await enterMoney(u,charge,a);
      }
      verifyPanel();
    });
    await s.stage('verify',async()=>{
      u.read();verifyPanel();
      if(!charge)guard(u.one('#deposit_et_amount').attrs.focused==='true'&&!u.has('#deposit_pwd_view_input'),'金额输入状态变化');
      s.captureCheckpoint('本次一分'+kind+'的本人储蓄卡与金额');
      book.reserve(before);reserved=true;since=Date.now();
      if(charge)await u.tap('#recharge_confirm_btn_ok','#recharge_confirm_card_name',1400);
      else {u.tapPoint(u.calibration.funds!.confirm);await u.refresh(1450);}
      guard(!u.has('~人脸识别')&&!u.has('~验证指纹')&&!u.has('~短信验证'),'交易要求本人核验，未代办');
      cardAuth(u,charge,a);
      s.captureCheckpoint('本次'+kind+'支付密码页');
      s.evidence=kind+' 0.01 元，出现钱包支付密码框，未以密码验证替代生物验证结论。';
    },true);
    await s.stage('exercise',async()=>{
      u.read();cardAuth(u,charge,a);
      await u.keys('pwd',f.payPwd);await u.refresh(2500);
      await u.until(()=>u.has(kind+'成功')||u.has('~指纹')||u.has('~人脸识别')||u.has('~短信验证'),'本笔结果不明，不重试',6);
      guard(!u.has('~人脸识别')&&!u.has('~短信验证'),'出现机构加验，需要本人配合');
      await finishPayment(u,kind+'成功',()=>s.captureCheckpoint('本笔'+kind+'成功页'));
      await u.until(()=>u.balance()===after,'实测余额与本笔不符，不重复发起');
      u.expectHome(a,after);s.expectedEnd=s.targetBalance=after;
      s.evidence=kind+'成功，钱包余额 '+(before/100).toFixed(2)+' → '+(after/100).toFixed(2)+' 元。'+
        (double?'未见首卡余额不足拒付。':id==='CASE-113'?'未出现机构短信或人脸加验。':'本次为密码验证。');
    },true);
    await s.stage('proof',async()=>{
      proof=await receipt(u,a,kind+'-浙商银行('+f.cardNo.slice(-4)+')',charge,after,since,true);
      s.captureCheckpoint('本次'+kind+'的流水和凭证号');
      await exitReceipt(u);u.expectHome(a,after);
      s.evidence='已核对本笔'+(charge?'收入':'支出')+' 0.01 元、时间、金额、余额、卡尾及凭证号。';
    });
    book.settle(after,proof);
  }catch(err){
    if(!reserved)await returnFromScenario(s);
    throw err;
  }
}
