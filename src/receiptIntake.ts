// 只生成空表和脱敏预检结果。真机凭证读取仍只认已核实的本地测试数据。
import type {DataItem} from './data.ts';
import {eventRules} from './eventProof.ts';
import {movementRules} from './movementProof.ts';
import {purchaseRules} from './commerceProof.ts';
import {signingRules,quickTransaction} from './signingProof.ts';
import {quick} from './sampleCheck.ts';
import {receiptStatus} from './receiptStatus.ts';

const app='cn.gov.pbc.dcep';
export const receiptIds=Object.keys({...eventRules,...movementRules,...purchaseRules,...signingRules}).sort();
const keys=(tags:DataItem['fields'])=>Object.keys(tags).join(' ');
export function receiptTemplate(id:string){
  if(!receiptIds.includes(id))throw Error('用例不在历史凭证范围内');
  const items:DataItem[]=[];
  function row(business:string,source:string,columns:string){
    const fields:DataItem['fields']={caseId:id,bank:'浙商银行',business,source,ownerRef:'',orderNo:'',status:''};
    for(const k of columns.trim().split(/\s+/))if(k)fields[k]='';
    items.push({id:'proof-'+id.toLowerCase()+'-'+source+'-'+(items.length+1),app,env:'sit',kind:'assertion',
      tags:[],verified:false,fields});
  }
  if(purchaseRules[id]){
    const r=purchaseRules[id],t=r.tags;
    const order='merchant amount voucher ';
    let fields=order+keys(t);
    if(id==='CASE-034')fields+=' activationRef activationOrder initialOrder firstStatus';
    if(id==='CASE-041')fields+=' activationRef activationOrder';
    if(['CASE-040','CASE-041'].includes(id)||['机构加验','生物验证'].includes(t.auth))fields+=' challenge';
    if(['CASE-119','CASE-120'].includes(id))fields+=' exchangeOrder linkedPayment exchanged exchangeStatus '+(id==='CASE-119'?'cardTail':'available bankReturn');
    if(['党费','工会会费'].includes(t.mode)){
      fields+=' orgRef billRef period due';
      if(t.role==='代缴')fields+=' memberRef';
      if(t.stage==='交纳记录')fields+=' listOrder';
      if(t.stage==='交纳详情')fields+=' detailOrder detailAmount';
    }
    if(r.discount)fields+=' discount saving gross offerRef';
    if(r.discount&&t.display)fields+=' checkoutSaving resultSaving messageSaving detailSaving';
    row('商户消费','checkout',fields);
    if(r.refund)row('商户消费','refund',order+'originalOrder before after');
  }else if(eventRules[id]){
    const r=eventRules[id];
    let common='occurredAt action before after',left=keys(r.tags),right='';
    if(r.status==='拒绝')right+=' reason prompt';
    if(id==='CASE-011'){common+=' partnerRef';right+=' callbackRef';}
    if(id==='CASE-046')left+=' glyphCode';
    if(id==='CASE-064')left+=' lexiconRef';
    if(r.page==='银行卡管理')common+=' cardTail scheme cardCount';
    if(r.page==='数字身份'){
      common+=' deviceRef';
      if(id==='CASE-192')common+=' installRef';else left+=' scope';
    }
    if(r.page==='交易记录'){
      common+=' amount '+(id==='CASE-389-TRANSFER'?'peerWallet':r.tags.action==='充钱包'||r.tags.action==='转银行卡'?'cardTail':'merchant');
      left+=' debited';right+=' receipt';
      if(id==='CASE-395')left+=' challenge';else right+=' screen';
    }
    row('钱包事件','institution',common+' '+left);
    row('钱包事件','wallet',common+' '+right);
  }else if(movementRules[id]){
    const r=movementRules[id];
    let fields='kind amount before after voucher occurredAt '+keys(r.tags);
    if(r.tags.scheme||['CASE-097','CASE-108'].includes(id))fields+=' cardTail';
    if(r.kind.startsWith('转钱包'))fields+=' peerWallet peerOrder peerBefore peerAfter';
    if(id==='CASE-142'){
      row('现金红包','sender',fields);row('现金红包','receiver','amount before after');
    }else if(id==='CASE-124-CROSS'){
      row('钱包收支','wallet',fields+' lookup peerRef');
      items[0].fields.lookup='钱包编号';
    }else if(id==='CASE-116'){
      for(let i=0;i<3;i++)row('钱包收支','wallet',fields+' groupRef');
    }else row('钱包收支','wallet',fields);
  }else{
    const n=Number(id.slice(5));
    let common='merchant',left=keys(quick[n].tags),right='';
    if([196,197,198].includes(n))common+=' service orgRef';
    if(quickTransaction(id)){
      common+=' amount';right+=' voucher before after';
      if(n===224)common+=' originalOrder';
      if(n===219)common+=' permission binding';
    }else if([198,218,221].includes(n)){
      common+=' oldLimit newLimit';right+=' restored';
      if(n===218){common+=' secondMerchant second_oldLimit second_newLimit';right+=' second_restored';}
    }else common+=[197,220].includes(n)?' binding':' permission binding';
    row('钱包快付','platform',common+' '+left);
    row('钱包快付','wallet',common+' '+right);
  }
  return items;
}

// 外部文件只能追加 assertion，不能覆盖账号、设备或已有材料。错误消息不得回显文件内容。
export function previewReceipts(raw:unknown,local:DataItem[]){
  if(!Array.isArray(raw)||!raw.length||raw.length>500)throw Error('凭证文件应含 1 到 500 条材料');
  const ids=new Set(local.map(r=>r.id)),cases=new Set<string>();
  for(const r of raw){
    if(!r||r.app!==app||r.env!=='sit'||r.kind!=='assertion'||r.fields?.bank!=='浙商银行'||
      !receiptIds.includes(r.fields.caseId)||typeof r.id!=='string'||!/^[-\w]{1,96}$/.test(r.id)||ids.has(r.id)||
      typeof r.verified!=='boolean'||(r.skip!==undefined&&r.skip!==false)||
      !Object.values(r.fields).every(v=>typeof v==='string'))throw Error('凭证记录格式、范围或唯一性不符');
    ids.add(r.id);cases.add(r.fields.caseId);
  }
  const data=[...local,...raw];
  return [...cases].sort().map(id=>{
    const candidate=raw.filter(r=>r.fields.caseId===id);
    const template=receiptTemplate(id);
    const missing=new Set<string>();
    for(const src of new Set(template.map(t=>t.fields.source))){
      const need=template.filter(t=>t.fields.source===src),found=candidate.filter(r=>r.fields.source===src);
      const max=id==='CASE-116'?Infinity:id==='CASE-124-CROSS'?2:need.length;
      if(found.length<need.length||found.length>max)missing.add(src+' 数量');
      if(id==='CASE-124-CROSS'&&found.some(r=>r.fields.lookup==='手机号'&&!r.fields.peerPhone?.trim()))
        missing.add(src+'.peerPhone');
      for(const field of new Set(need.flatMap(t=>Object.keys(t.fields)))){
        const count=need.filter(t=>Object.hasOwn(t.fields,field)).length;
        if(found.filter(r=>r.fields[field]?.trim()).length<(count===need.length?found.length:count))missing.add(src+'.'+field);
      }
    }
    if(candidate.some(r=>!template.some(t=>t.fields.business===r.fields.business&&t.fields.source===r.fields.source)))
      missing.add('业务或来源');
    if(missing.size)return {id,matched:false,message:'待补或核对 '+[...missing].join('、')};
    if(candidate.some(r=>r.verified!==true))return {id,matched:false,message:'材料尚未核实'};
    const result=receiptStatus(id,data)!;
    return {id,matched:result.matched,message:result.message};
  });
}
