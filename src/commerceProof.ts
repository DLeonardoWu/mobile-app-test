import type {DataItem} from './data.ts';

type Fields=DataItem['fields'];
type Rule={name:string;tags:Fields;refund?:'全额'|'部分';discount?:'营销活动'|'消费红包'};
const scan={mode:'主扫'},code={mode:'被扫'},tap={mode:'碰付'},domestic='本行',external='他行';
const rule=(name:string,tags:Fields,discount?:Rule['discount'],refund?:Rule['refund']):Rule=>({name,tags,discount,refund});
const channel=(mode:Fields,route:string,acquirer?:string)=>({...mode,channel:route,...(acquirer?{acquirer}:{})});

// 收单方为原单属性。交易钱包始终必须是当前已登记的浙商银行钱包。
export const purchaseRules:Record<string,Rule>={
  'CASE-034':rule('收银台开启随用随充',{mode:'收银台',topupBefore:'全部关闭',topupAfter:'已开启',funding:'随用随充',auth:'支付密码'}),
  'CASE-039':rule('付款生物验密',{auth:'生物验证',authResult:'通过'}),
  'CASE-040':rule('生物验密改密码',{firstAuth:'生物验证',auth:'支付密码',authResult:'通过'}),
  'CASE-041':rule('付款结果引导开启生物支付',{entry:'支付结果页',bioBefore:'未开启',bioAfter:'已开启'}),
  'CASE-119':rule('本行卡兑出消费',{mode:'兑出支付',funding:'银行卡'}),
  'CASE-120':rule('余额不足拉掌银兑出消费',{mode:'兑出支付',funding:'浙商银行手机银行'}),
  'CASE-153':rule('本行静态码',channel(scan,'静态码',domestic)),
  'CASE-154':rule('他行商户静态码',channel(scan,'静态码',external)),
  'CASE-155':rule('本行直连 POS',channel(scan,'直连POS',domestic)),
  'CASE-156':rule('他行直连 POS',channel(scan,'直连POS',external)),
  'CASE-157':rule('本行间联资和信',channel(scan,'间联资和信',domestic)),
  'CASE-158':rule('他行间联资和信',channel(scan,'间联资和信',external)),
  'CASE-159':rule('主扫营销余额全退',{...scan,funding:'余额'},'营销活动','全额'),
  'CASE-160':rule('本行主扫红包余额部分退',{...scan,acquirer:domestic,funding:'余额'},'消费红包','部分'),
  'CASE-161':rule('他行商户主扫红包银行卡全退',{...scan,acquirer:external,funding:'银行卡'},'消费红包','全额'),
  'CASE-162':rule('主扫机构加验',{...scan,auth:'机构加验'}),
  'CASE-163':rule('碰标签支付',channel(tap,'标签')),
  'CASE-164':rule('境外钱包主扫红包余额',{...scan,region:'境外',funding:'余额'},'消费红包'),
  'CASE-165':rule('境外钱包主扫境外卡',{...scan,region:'境外',funding:'境外卡随用随充'}),
  'CASE-166':rule('主扫银标',channel(scan,'银标')),
  'CASE-167':rule('主扫聚合码',channel(scan,'聚合码')),
  'CASE-168':rule('主扫微信码',channel(scan,'微信码')),
  'CASE-169':rule('主扫支付宝码',channel(scan,'支付宝码')),
  'CASE-170':rule('被扫免密',{...code,auth:'免密'}),
  'CASE-171':rule('被扫密码',{...code,auth:'支付密码'}),
  'CASE-172':rule('被扫生物验证',{...code,auth:'生物验证'}),
  'CASE-173':rule('被扫本行 POS',channel(code,'POS',domestic)),
  'CASE-174':rule('被扫他行 POS',channel(code,'POS',external)),
  'CASE-175':rule('被扫红包随用随充全退',{...code,funding:'随用随充'},'消费红包','全额'),
  'CASE-176':rule('被扫机构加验',{...code,auth:'机构加验'}),
  'CASE-177':rule('碰 POS',channel(tap,'POS')),
  'CASE-178':rule('境外钱包被扫',{...code,region:'境外'}),
  'CASE-179':rule('消费红包四处金额',{display:'四处展示'},'消费红包'),
  'CASE-180':rule('营销活动四处金额',{display:'四处展示'},'营销活动'),
  'CASE-181':rule('消费红包核销',{redemption:'已核销'},'消费红包'),
  'CASE-225':rule('管理员党费',{mode:'党费',role:'管理员'}),
  'CASE-226':rule('党员本人党费',{mode:'党费',role:'党员本人'}),
  'CASE-227':rule('党费代缴',{mode:'党费',role:'代缴'}),
  'CASE-336':rule('工会会费缴纳',{mode:'工会会费',stage:'缴纳'}),
  'CASE-337':rule('工会交纳记录',{mode:'工会会费',stage:'交纳记录'}),
  'CASE-338':rule('工会交纳详情',{mode:'工会会费',stage:'交纳详情'}),
};

export function purchaseNeed(r:Rule){
  return [Object.values(r.tags).join('、'),r.discount,r.refund&&r.refund+'退款'].filter(Boolean).join('、');
}
const ref=(s:string)=>typeof s==='string'&&/^[\w-]{4,64}$/.test(s);
const voucher=(s:string)=>typeof s==='string'&&/^\d{16,48}$/.test(s);
export const minor=(s:string)=>typeof s==='string'&&/^(0|[1-9]\d{0,9})\.\d{2}$/.test(s)?Number(s.replace('.','')):NaN;
export function validMerchant(s:string){
  return typeof s==='string'&&s===s.trim()&&s.length>=2&&s.length<=64&&!/[\r\n,，]|充值|转钱包|转银行卡|凭证号|流水号/.test(s);
}
export function usableData(items:DataItem[]){
  return items.filter(a=>a.app==='cn.gov.pbc.dcep'&&a.env==='sit'&&a.verified===true&&!a.skip&&a.fields.bank==='浙商银行');
}

export type OrderProof={payment:Fields;refund?:Fields};
type Result={message:string;proof?:OrderProof};
const stop=(message:string):Result=>({message});
export function purchaseProof(id:string,items:DataItem[],owner?:string):Result{
  const r=purchaseRules[id];
  if(!Object.hasOwn(purchaseRules,id))return stop('未登记交易类型');
  const valid=usableData(items),all=valid.filter(a=>a.kind==='assertion').map(a=>a.fields);
  const records=all.filter(f=>f.business==='商户消费'&&f.caseId===id);
  const original=records.filter(f=>f.source==='checkout'),returns=records.filter(f=>f.source==='refund');
  if(!original.length)return stop('缺少'+r.name+'的已核实消费订单');
  if(original.length!==1||records.length!==1+returns.length||returns.length!==(r.refund?1:0))
    return stop('原消费和关联退款凭证的数量不符');
  const f=original[0],back=returns[0],amount=minor(f.amount);
  const wallets=valid.filter(a=>a.kind==='account'&&a.id===f.ownerRef&&/^\d{16}$/.test(a.fields.walletId));
  if(!f.ownerRef||wallets.length!==1||(owner!==undefined&&owner!==f.ownerRef))return stop('消费凭证未唯一对应当前本行钱包');
  if(r.tags.region&&wallets[0].fields.walletRegion!==r.tags.region)return stop('缺少与消费订单一致的本行境外钱包');
  if(!r.tags.region&&wallets[0].fields.walletLevel!=='二类'&&!(id==='CASE-119'&&wallets[0].fields.walletLevel==='一类'))
    return stop('当前本行钱包等级不满足消费回放条件');
  const individual=(p:Fields)=>p.status==='成功'&&ref(p.orderNo)&&voucher(p.voucher)&&
    all.filter(o=>o.voucher===p.voucher).length===1&&all.filter(o=>o.orderNo===p.orderNo&&o.business==='商户消费').length===1;
  if(!individual(f)||!validMerchant(f.merchant)||!(amount>0))return stop('消费订单号、凭证号、商户、实付金额或成功状态无效或重复');
  if(Object.entries(r.tags).some(([k,v])=>f[k]!==v))return stop('收银台分支与目标不符，要求'+purchaseNeed(r));
  if(id==='CASE-034'&&(!ref(f.activationRef)||!ref(f.initialOrder)||f.initialOrder===f.orderNo||
      f.activationOrder!==f.initialOrder||f.firstStatus!=='成功'))return stop('缺少首次付款、收银台开通和后续扣款的关联证据');
  if((id==='CASE-040'||id==='CASE-041')&&!['指纹','人脸'].includes(f.challenge))return stop('缺少切换或开通的生物验证方式');
  if(id==='CASE-041'&&(!ref(f.activationRef)||f.activationOrder!==f.orderNo))return stop('付款结果页没有对应的开通凭证');
  if(['CASE-119','CASE-120'].includes(id)){
    if(!['一类','二类'].includes(wallets[0].fields.walletLevel)||!ref(f.exchangeOrder)||f.exchangeOrder===f.orderNo||
       f.linkedPayment!==f.orderNo||!(minor(f.exchanged)>0&&minor(f.exchanged)<=amount)||f.exchangeStatus!=='成功')
      return stop('本行钱包等级、兑出单与支付关联或兑出金额不符');
    if(id==='CASE-119'&&!/^\d{4}$/.test(f.cardTail))return stop('缺少本行兑出卡尾号');
    if(id==='CASE-120'&&(!(minor(f.available)<amount)||f.bankReturn!=='成功'))return stop('缺少余额不足证据或掌银回调');
  }
  if(r.tags.auth==='机构加验'&&!['短信','人脸'].includes(f.challenge))return stop('缺少本笔机构短信或人脸加验结果');
  if(r.tags.auth==='生物验证'&&!['指纹','人脸'].includes(f.challenge))return stop('缺少本笔指纹或人脸验密结果');
  if(r.tags.mode==='党费'||r.tags.mode==='工会会费'){
    if(!ref(f.orgRef)||!ref(f.billRef)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(f.period)||minor(f.due)!==amount)
      return stop('缺少缴费所属组织、账期、账单号或应缴金额不一致');
    if(r.tags.role==='代缴'&&(!ref(f.memberRef)||f.memberRef===f.ownerRef))return stop('缺少与付款方不同的被代缴对象');
    if(r.tags.stage==='交纳记录'&&f.listOrder!==f.orderNo)return stop('工会交纳列表未匹配本单');
    if(r.tags.stage==='交纳详情'&&(f.detailOrder!==f.orderNo||f.detailAmount!==f.amount))return stop('工会交纳详情订单或金额不符');
  }
  if(r.discount){
    const saving=minor(f.saving);
    if(f.discount!==r.discount||!(saving>0)||amount+saving!==minor(f.gross)||!ref(f.offerRef))
      return stop('优惠类型、活动编号或原价与实付差额不符');
    if(r.tags.display&&[f.checkoutSaving,f.resultSaving,f.messageSaving,f.detailSaving].some(v=>minor(v)!==saving))
      return stop('收银台、支付结果、消息中心和交易详情的优惠金额未全部匹配');
  }
  if(back){
    const refund=minor(back.amount);
    if(!individual(back)||back.originalOrder!==f.orderNo||back.merchant!==f.merchant||back.ownerRef!==f.ownerRef||
      !(refund>0)||(r.refund==='全额'?refund!==amount:refund>=amount)||minor(back.after)-minor(back.before)!==refund)
      return stop('退款原单、商户、钱包、全额或部分退款金额与入账差额未匹配');
  }
  return {message:'登记字段匹配，仍需真机核对凭证',proof:{payment:f,refund:back}};
}
