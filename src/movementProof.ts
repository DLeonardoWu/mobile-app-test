import type {DataItem} from './data.ts';
import {minor,usableData} from './commerceProof.ts';
import {sampleCheck} from './sampleCheck.ts';

type Fields=DataItem['fields'];
const credit='充钱包',debit='转银行卡',send='转钱包-转给',receive='转钱包-来自',red='现金红包';
type Rule={title:string;kind:string;tags:Fields;foreign?:boolean};
const rule=(title:string,kind:string,tags:Fields,foreign=false):Rule=>({title,kind,tags,foreign});
export const movementRules:Record<string,Rule>={
  'CASE-097':rule('登记卡充值与支付密码',credit,{cardState:'登记未绑定',auth:'支付密码'}),
  'CASE-104':rule('境外 FPS 充值',credit,{channel:'FPS'},true),
  'CASE-105':rule('境外 Mastercard 充值',credit,{scheme:'Mastercard'},true),
  'CASE-106':rule('境外 Visa 充值',credit,{scheme:'Visa'},true),
  'CASE-108':rule('存银行生物验密改密码',debit,{firstAuth:'生物验证',auth:'支付密码'}),
  'CASE-114':rule('境外 Mastercard 存银行',debit,{scheme:'Mastercard'},true),
  'CASE-115':rule('境外 Visa 存银行',debit,{scheme:'Visa'},true),
  'CASE-116':rule('境外多充一存',debit,{channel:'多充一存'},true),
  'CASE-124-CROSS':rule('本行付他行收实名钱包编号转钱',send,{payer:'本行',recipient:'他行',recipientType:'实名'}),
  'CASE-125':rule('本行付他行收匿名转钱',send,{lookup:'钱包编号',payer:'本行',recipient:'他行',recipientType:'匿名'}),
  'CASE-127':rule('他行付本行收匿名转钱',receive,{lookup:'钱包编号',payer:'他行',recipient:'本行',recipientType:'匿名'}),
  'CASE-140':rule('转钱机构短信加验',send,{challenge:'短信',challengeResult:'通过'}),
  'CASE-142':rule('红包短信加验 07',red,{challenge:'07',challengeResult:'通过'}),
  'CASE-152':rule('转钱机构人脸加验',send,{challenge:'人脸',challengeResult:'通过'})
};
export const incoming=(kind:string)=>kind===credit||kind===receive;
const ref=(v:string)=>typeof v==='string'&&/^[\w-]{4,64}$/.test(v);
export function atHK(v:string){
  if(!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v))return NaN;
  const ms=Date.parse(v.replace(' ','T')+'Z');
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,19).replace('T',' ')===v?ms:NaN;
}
type Result={message:string;proof?:Fields[]};
export function movementProof(id:string,items:DataItem[],owner?:string):Result{
  const rule=movementRules[id];
  if(!Object.hasOwn(movementRules,id))return {message:'未知收支场景'};
  const data=usableData(items),all=data.filter(a=>a.kind==='assertion').map(a=>a.fields);
  const packet=rule.kind===red,multi=id==='CASE-116',cross=id==='CASE-124-CROSS';
  const bill=all.filter(f=>f.caseId===id&&(packet?f.business==='现金红包'&&f.source==='sender':
    f.business==='钱包收支'&&f.source==='wallet'));
  if(!bill.length)return {message:'缺少收支凭证。'+rule.title};
  if(packet&&!sampleCheck(142,items)?.matched)return {message:'收支凭证缺少同笔红包发放和对端入账证据'};
  // 124 标题指定钱包编号，手机号是可选的另一条路径，不能代替编号原单。
  if(cross&&(bill.filter(f=>f.lookup==='钱包编号').length!==1||
      bill.some(f=>!['手机号','钱包编号'].includes(f.lookup))||bill.length>2))
    return {message:'需要一笔按钱包编号转给他行实名钱包的原单及收款回执。手机号原单可另附一笔'};
  if(!cross&&(multi?bill.length<3:bill.length!==1))return {message:'收支凭证笔数不符'};
  bill.sort((a,b)=>atHK(a.occurredAt)-atHK(b.occurredAt));
  const last=bill[bill.length-1];
  const accounts=data.filter(a=>a.kind==='account'&&a.id===last.ownerRef&&/^\d{16}$/.test(a.fields.walletId));
  if(accounts.length!==1||!last.ownerRef||owner!==undefined&&owner!==last.ownerRef)
    return {message:'收支凭证未唯一关联当前本行钱包'};
  const wallet=accounts[0].fields;
  if(cross&&!['一类','二类'].includes(wallet.walletLevel)||rule.foreign&&wallet.walletRegion!=='境外'||id==='CASE-127'&&wallet.walletLevel!=='四类'||
    ['CASE-097','CASE-108','CASE-140','CASE-142','CASE-152'].includes(id)&&wallet.walletLevel!=='二类')
    return {message:'收支凭证的本行钱包等级或地区不符'};
  for(const [i,row] of bill.entries()){
    const kind=multi&&i<bill.length-1?credit:rule.kind;
    const amount=minor(row.amount);
    if(row.kind!==kind||row.ownerRef!==last.ownerRef||row.status!=='成功'||!(amount>0)||
      minor(row.after)-minor(row.before)!==(incoming(kind)?amount:-amount)||
      !ref(row.orderNo)||!/^\d{16,48}$/.test(row.voucher)||!Number.isFinite(atHK(row.occurredAt))||
      all.filter(f=>f.voucher===row.voucher).length!==1||
      all.some(f=>f!==row&&f.orderNo===row.orderNo&&!(packet&&f.caseId===id&&f.source==='receiver'&&f.business==='现金红包'))||
      Object.entries(rule.tags).some(([k,v])=>row[k]!==v))
      return {message:'收支凭证的业务分支、时间、金额、余额变化或编号唯一性不符'};
    if(cross&&(!ref(row.peerRef)||!ref(row.peerOrder)||row.peerOrder===row.orderNo||
      bill.some(other=>other!==row&&other.peerOrder===row.peerOrder)||
      data.some(a=>a.kind==='account'&&a.fields.walletId===row.peerWallet)||
      row.lookup==='手机号'&&!/^1\d{10}$/.test(row.peerPhone)))
      return {message:'请核实他行实名收款对象、独立对端回执及手机号分支的号码'};
    if(multi&&(!ref(row.groupRef)||row.groupRef!==last.groupRef||i>0&&
      (atHK(row.occurredAt)<=atHK(bill[i-1].occurredAt)||minor(row.before)!==minor(bill[i-1].after))))
      return {message:'收支凭证不是连续的同组多充一存'};
    if((rule.tags.scheme||['CASE-097','CASE-108'].includes(id))&&!/^\d{4}$/.test(row.cardTail))
      return {message:'收支凭证缺少目标银行卡尾号'};
    if((kind===send||kind===receive)&&(!/^\d{16}$/.test(row.peerWallet)||row.peerWallet===wallet.walletId||
      !ref(row.peerOrder)||minor(row.peerAfter)-minor(row.peerBefore)!==(kind===send?amount:-amount)))
      return {message:'收支凭证对端编号、回执或到账差额不符'};
  }
  if(multi&&bill.slice(0,-1).reduce((sum,f)=>sum+minor(f.amount),0)!==minor(last.amount))
    return {message:'收支凭证多次充值合计与唯一转出金额不符'};
  return {message:'收支凭证通过基础比对，待核对本行设备流水',proof:bill};
}
