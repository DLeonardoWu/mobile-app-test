import type {DataItem} from './data.ts';
import {usableData,validMerchant,minor} from './commerceProof.ts';
import {sampleCheck} from './sampleCheck.ts';

export const signingRules:Record<string,string>={
  'CASE-196':'党费快付开通','CASE-197':'党费快付解绑','CASE-198':'党费快付限额设置',
  'CASE-199':'快付消费','CASE-200':'境外钱包正向推送','CASE-203':'支付平台 DCID 授权',
  'CASE-208':'双平台实名不一致正向推送','CASE-209':'商户平台匿名反向推送','CASE-210':'支付平台实名反向推送',
  'CASE-211':'匿名升级反向推送','CASE-212':'双平台实名不一致反向推送','CASE-213':'商户未实名匿名反向推送',
  'CASE-214':'升级后推送','CASE-215':'绑卡后推送','CASE-218':'批量限额与还原',
  'CASE-219':'支付并推送','CASE-220':'解绑后签约状态','CASE-221':'单笔限额与还原','CASE-224':'原消费与退款'
};
export function quickTransaction(id:string){return ['CASE-199','CASE-219','CASE-224'].includes(id);}
type Fields=DataItem['fields'];
export function signingProof(id:string,items:DataItem[],owner?:string):{message:string;proof?:Fields}{
  if(!Object.hasOwn(signingRules,id))return {message:'未识别的快付用例'};
  const state=sampleCheck(Number(id.slice(5)),items);
  if(!state?.matched)return {message:'快付凭证待核对。'+signingRules[id]+'。'+(state?.message??'未登记分支')};
  const data=usableData(items);
  const records=data.filter(x=>x.kind==='assertion'&&x.fields.business==='钱包快付'&&x.fields.caseId===id).map(x=>x.fields);
  const p=records.find(f=>f.source==='platform'),w=records.find(f=>f.source==='wallet');
  if(!p||!w||records.length!==2||!p.ownerRef||!validMerchant(p.merchant)||owner!==undefined&&p.ownerRef!==owner)
    return {message:'快付凭证未关联唯一商户和当前钱包'};
  const a=data.find(x=>x.kind==='account'&&x.id===p.ownerRef&&/^\d{16}$/.test(x.fields.walletId))?.fields;
  if(!a||!['二类','四类'].includes(a.walletLevel)||id==='CASE-200'&&a.walletRegion!=='境外'||
    ['CASE-209','CASE-213'].includes(id)&&a.walletLevel!=='四类'||
    ['CASE-196','CASE-197','CASE-198','CASE-203','CASE-208','CASE-210','CASE-211','CASE-212','CASE-214','CASE-215'].includes(id)&&a.walletLevel!=='二类')
    return {message:'快付凭证的地区或实名等级与目标不符'};
  if(quickTransaction(id)){
    if(!/^\d{16,48}$/.test(w.voucher)||minor(w.amount)<=0||!Number.isFinite(minor(w.amount))||
      data.filter(x=>x.kind==='assertion'&&x.fields.voucher===w.voucher).length!==1)
      return {message:'快付凭证缺少唯一钱包流水号或实付金额不规范'};
    if(id==='CASE-219'&&(!p.permission||p.permission!==w.permission||p.binding!=='已开通'||p.binding!==w.binding))
      return {message:'快付凭证缺少支付后的开通状态和权限'};
  }
  if(id==='CASE-218'&&(!validMerchant(p.secondMerchant)||p.secondMerchant===p.merchant||p.secondMerchant!==w.secondMerchant||
    !['oldLimit','newLimit','restored'].every(k=>minor(w['second_'+k])===minor(w[k]))||
    !['oldLimit','newLimit'].every(k=>minor(p['second_'+k])===minor(w['second_'+k]))))
    return {message:'快付凭证缺少同步调额并还原的第二家商户'};
  return {proof:w,message:'快付凭证基础字段已匹配，待核实本机状态'};
}
