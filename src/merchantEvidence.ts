import type {DataItem} from './data.ts';

// 只比对已登记的脱敏商户回执、通知和跳转详情。这里不推断手机已经执行了原表操作。
const events:Record<number,string>={
  325:'消费',326:'退货',327:'充值',328:'二次退卡',329:'注销',330:'退卡失败',
  331:'首次退卡',332:'部分退卡',333:'注销失败',
};
const app='cn.gov.pbc.dcep';
const money=(s:string)=>/^\d{1,10}\.\d{2}$/.test(s)?Number(s.replace('.','')):NaN;
const key=(value:string)=>typeof value==='string'&&/^[A-Za-z0-9_-]{4,64}$/.test(value);
export function merchantEvidence(number:number,items:DataItem[]){
  const event=events[number];
  if(!event)return;
  const id='CASE-'+number;
  const rows=items.filter(x=>x.verified&&!x.skip&&x.env==='sit'&&x.app===app);
  const records=rows.filter(x=>x.kind==='assertion'&&x.fields.bank==='浙商银行').map(x=>x.fields);
  const current=records.filter(f=>f.caseId===id&&f.event===event);
  const receipts=current.filter(f=>f.source==='merchant');
  if(!receipts.length)return '缺少已核实的'+event+'商户回执，不能据此判定通知缺失';
  if(receipts.length!==1)return '同一用例有多笔商户回执，需指定唯一订单';
  const r=receipts[0];
  if(!key(r.orderNo)||!key(r.cardRef)||!r.merchant||!r.ownerRef||
    rows.filter(x=>x.kind==='account'&&x.id===r.ownerRef&&x.fields.bank==='浙商银行').length!==1)
    return '缺少唯一的已核实本行钱包、商户、卡片或订单';
  if(records.some(f=>f.caseId!==id&&f.source==='merchant'&&f.merchant===r.merchant&&f.orderNo===r.orderNo))
    return '商户订单跨用例复用，需核实对应事件';
  const amount=money(r.amount),before=money(r.before),after=money(r.after);
  if(![amount,before,after].every(Number.isSafeInteger))return '缺少按分核实的金额和变更前后余额';
  const failed=number===330||number===333;
  if(r.status!==(failed?'失败':'成功'))return '商户回执状态与目标场景不一致';
  if(failed&&(!r.reason||before!==after||amount!==0))return '失败事件缺少原因或出现余额变动和退款';
  if(!failed&&amount===0)return '成功事件需提供非零金额';
  if(number===325&&before-after!==amount)return '消费扣减与订单实付不符';
  if((number===326||number===328)&&(!key(r.originalOrder)||r.originalOrder===r.orderNo))
    return '缺少独立的原消费或首次退卡订单号';
  if(number===326&&after-before!==amount)return '退款金额与卡片回补不符';
  if(number===327&&(after-before!==amount||money(r.paid)+money(r.discount)!==amount))
    return '充值实付、优惠及入账差额不匹配';
  if([328,329,331,332].includes(number)&&(money(r.refundable)!==amount||
      (number===332&&(after<=0||after>=before))))return '退还金额或剩余卡余额与目标不符';
  const channels=['notice','detail',...([328,329].includes(number)?['refundNotice','refundDetail']:[])];
  for(const source of channels){
    const same=current.filter(f=>f.source===source);
    const name=source==='notice'?'通知':source==='detail'?'跳转详情':source==='refundNotice'?'退款通知':'退款跳转详情';
    if(same.length!==1)return event+'缺少唯一的'+name+'记录';
    const other=same[0];
    if(['ownerRef','merchant','cardRef','orderNo','status'].some(k=>r[k]!==other[k])||
        money(other.amount)!==amount||failed&&other.reason!==r.reason)
      return name+'与商户回执的对象、金额、状态或原因不一致';
  }
  return '已登记的回执、通知与详情字段一致，仍须在真机核验推送和跳转';
}
