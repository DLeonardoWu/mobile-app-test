import type {Session} from './sitRun.ts';
import type {DataItem} from './data.ts';
import {listData} from './data.ts';
import type {Scenario} from './independentRun.ts';
import {check,guard} from './sitDevice.ts';
import {sitApp} from './sitPlan.ts';
import {movementRules,movementProof,incoming} from './movementProof.ts';
import {minor} from './commerceProof.ts';
import {openRecords} from './fundsRun.ts';
import {leavePurchase} from './scenarioPurchase.ts';

type Fields=DataItem['fields'];
const records=new WeakMap<Session,Fields[]>();
export function prepareMovement(s:Session){
  const result=movementProof(s.id,listData({app:sitApp,env:'sit'}),s.target.id);
  guard(result.proof,result.message);
  records.set(s,result.proof);
  s.evidence='核实当前本行钱包与'+result.proof.length+'笔收支凭证，未选择其他银行。';
}
const clean=(v:string)=>v.replace(/[\s,，]/g,'').replaceAll('点','.');
const direction=(r:Fields)=>incoming(r.kind)?'收入':'支出';
export function movementRow(label:string,f:Fields){
  const t=clean(label);
  const m=t.match(/(收入|支出)(\d+\.\d\d)元(\d{4})年(\d{1,2})月(\d{1,2})日(\d{1,2}):(\d\d)余额(\d+\.\d\d)元$/);
  if(!m||!t.startsWith(f.kind)||m[1]!==direction(f)||minor(m[2])!==minor(f.amount)||minor(m[8])!==minor(f.after))return false;
  const minute=m[3]+'-'+m[4].padStart(2,'0')+'-'+m[5].padStart(2,'0')+' '+m[6].padStart(2,'0')+':'+m[7];
  return f.occurredAt.slice(0,16)===minute;
}
export function movementDetail(labels:string[],f:Fields){
  const text=labels.map(clean).filter(Boolean);
  const refs=text.flatMap((v,i)=>v==='凭证号'?[text[i+1]]:v.startsWith('凭证号')?[v.slice(3)]:[]);
  guard(refs.length===1&&refs[0]===f.voucher,'收支凭证号未匹配本笔明细');
  check((text.includes('交易成功')||f.kind.startsWith('转钱包')&&text.includes('转钱包成功'))&&
    text.some(v=>v.startsWith(f.kind))&&text.includes(direction(f)+f.amount+'元')&&
    text.includes('余额'+f.after+'元')&&labels.includes(f.occurredAt),'同单流水状态、收支方向、金额、余额或时间不一致');
  if(f.caseId==='CASE-124-CROSS'){
    const local=text.some((t,i)=>t==='收款钱包'?text[i+1]?.startsWith('浙商银行'):/^收款钱包[：:]?浙商银行/.test(t));
    check(!local&&!text.some(t=>/未实名|匿名钱包/.test(t)),
      '收款方显示为非实名或浙商银行钱包，与他行实名收款条件冲突');
  }
  if(f.cardTail)guard(text.some(t=>/银行|卡|Visa|Mastercard/i.test(t)&&t.replace(/\D/g,'').endsWith(f.cardTail)),
    '收支凭证未匹配当前银行卡尾号');
  if(f.peerWallet){
    const peer=f.peerWallet,mask=peer.slice(0,4)+'********'+peer.slice(-4);
    if(f.caseId==='CASE-124-CROSS'){
      const payee=text.flatMap((t,i)=>{
        const m=t.match(/^收款(?:方)?钱包编号[：:]?(.*)$/);
        return m?[(m[1]||text[i+1]||'').replace('8个星号','********')]:[];
      });
      guard(payee.length===1&&/^\d{4}(?:\d{8}|\*{8})\d{4}$/.test(payee[0]),
        '未能唯一识别收款钱包编号，不能用付款方、附言或其他位置的编号代替');
      check(payee[0]===peer||payee[0]===mask,'收款钱包编号与转出原单不符');
      return;
    }
    guard(text.some(t=>t===peer||t.replace(/8个星号/g,'*'.repeat(8))===mask||
      t==='收款钱包编号'+mask||t==='付款钱包编号'+mask),'收支凭证未匹配对端钱包');
  }
}
async function locate(s:Session,f:Fields){
  const u=s.ui;
  await openRecords(u,s.target);
  for(let i=0;i<4;i++){
    guard(u.focus.endsWith('H5Activity')&&u.has('流水打印','筛选')&&!u.has('快捷筛选'),'未核实本行流水列表');
    const rows=u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&movementRow(n.label,f));
    guard(rows.length<=1,'同一时间段存在多个相似候选，未打开其他流水');
    if(rows.length){
      guard(rows[0].bounds[1]>u.calibration.areas.transactionTop&&rows[0].bounds[3]<u.calibration.areas.transactionBottom,'目标流水被遮挡，未点击');
      u.touch(rows[0]);await u.refresh(1400);await u.wait('交易详情','当前状态','~凭证号');
      movementDetail(u.nodes.map(n=>n.label),f);
      return;
    }
    if(i<3)await u.swipe(true,'流水打印');
  }
  guard(false,'前四屏未找到匹配的本行收支凭证，未重做原交易');
}
const movement:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    const bill=records.get(s);guard(bill,'收支凭证未就绪');
    await locate(s,bill[0]);
  },
  async exercise(s){
    const u=s.ui,bill=records.get(s);guard(bill,'收支凭证未就绪');
    await u.refresh(720);movementDetail(u.nodes.map(n=>n.label),bill[0]);
    for(const row of bill.slice(1)){
      await leavePurchase(u);await u.front();await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
      await locate(s,row);
    }
    const scope=s.id==='CASE-124-CROSS'?'已核对'+bill.map(row=>row.lookup).join('、')+'转钱。':'';
    s.evidence=scope+'本行设备信息与登记的'+bill.length+'笔收支一致。验密、渠道和对端仅核对历史凭证，未重新发起。';
  }
};
export const movementScenarios:Record<string,Scenario>=Object.fromEntries(Object.keys(movementRules).map(id=>[id,movement]));
