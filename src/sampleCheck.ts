import type {DataItem} from './data.ts';

// 只读原表的联调材料。输出使用固定文案，不把订单、手机号、证件或商户字段复制到报告。
type Fields=DataItem['fields'];
type SampleRule={need:string;tags:Fields};
const rule=(need:string,tags:Fields):SampleRule=>({need,tags});
const packet:Record<number,SampleRule>={
  141:rule('余额发放和收款入账凭证',{funding:'钱包余额'}),
  142:rule('短信加验 07 的发放和领取凭证',{challenge:'07'}),
  143:rule('退款 11 的原红包、退回订单和回补凭证',{refundCode:'11'}),
  144:rule('余额不足、本行卡补款及红包入账凭证',{funding:'浙商银行储蓄卡',balanceState:'余额不足'}),
  145:rule('指定接收人及专属红包领取凭证',{mode:'专属红包'}),
  146:rule('拼手气发放、随机分配及领取凭证',{mode:'拼手气'}),
  147:rule('拼手速发放、领取顺序和分配凭证',{mode:'拼手速'}),
  148:rule('平均金额红包的个数、单价及领取凭证',{mode:'平均金额'}),
  149:rule('群红包预占、同号注册开钱包及领取凭证',{mode:'群红包',reservation:'预占后注册开钱包'}),
  150:rule('实名钱包发出与对端领取的同一红包',{senderType:'实名'}),
  151:rule('匿名钱包发出与对端领取的同一红包',{senderType:'匿名'})
};
const forward='正向',reverse='反向';
export const quick:Record<number,SampleRule>={
  196:rule('党费机构及钱包侧的签约开通记录',{service:'党费',action:'开通'}),
  197:rule('党费快付解绑及机构侧解除记录',{service:'党费',action:'解绑'}),
  198:rule('党费快付限额设置、双方限额及还原记录',{service:'党费',action:'限额设置'}),
  199:rule('快付消费订单和钱包实付记录',{action:'消费'}),
  200:rule('本行境外钱包及平台正向推送记录',{region:'境外',direction:forward}),
  201:rule('商户平台匿名钱包正向推送记录',{platform:'商户平台',walletType:'匿名',direction:forward}),
  202:rule('支付平台实名钱包普通授权推送回执',{platform:'支付平台',walletType:'实名',auth:'非DCID',direction:forward}),
  203:rule('已开通数字身份及 DCID 授权推送回执',{platform:'支付平台',walletType:'实名',auth:'DCID',direction:forward}),
  204:rule('商户平台实名一致的推送回执',{platform:'商户平台',walletType:'实名',identity:'一致',direction:forward}),
  205:rule('支付平台匿名钱包升级和正向推送回执',{platform:'支付平台',upgrade:'匿名升实名',direction:forward}),
  206:rule('商户平台匿名钱包升级和正向推送回执',{platform:'商户平台',upgrade:'匿名升实名',direction:forward}),
  207:rule('双平台实名一致和支付平台权限回执',{platform:'双平台',identity:'一致',permission:'支付平台',direction:forward}),
  208:rule('双平台实名不一致和商户平台权限回执',{platform:'双平台',identity:'不一致',permission:'商户平台',direction:forward}),
  209:rule('商户发起的匿名钱包反向推送回执',{platform:'商户平台',walletType:'匿名',direction:reverse}),
  210:rule('支付平台发起的实名钱包反向推送回执',{platform:'支付平台',walletType:'实名',direction:reverse}),
  211:rule('商户拉起后的匿名钱包升级和反向推送回执',{upgrade:'匿名升实名',direction:reverse}),
  212:rule('双平台实名不一致的反向推送与商户平台权限回执',{platform:'双平台',identity:'不一致',permission:'商户平台',direction:reverse}),
  213:rule('商户未实名、匿名钱包反向推送及商户平台权限回执',{platform:'双平台',identity:'未实名',walletType:'匿名',permission:'商户平台',direction:reverse}),
  214:rule('升级成功后的一键推送回执',{entry:'钱包升级'}),
  215:rule('绑定浙商银行储蓄卡后的一键推送回执',{entry:'银行卡绑卡'}),
  216:rule('从我的发起的一键推送回执及商户签约状态',{entry:'我的'}),
  217:rule('从钱包管理发起的一键推送回执及商户签约状态',{entry:'钱包管理'}),
  218:rule('已签商户批量调额前后限额及还原记录',{action:'一键调额'}),
  219:rule('快付支付订单、入账和推送回执',{action:'支付并推送'}),
  220:rule('已签商户解绑及双方解除记录',{action:'解绑'}),
  221:rule('已签商户单笔限额、设置前后及还原记录',{action:'限额设置'}),
  224:rule('快付原消费订单、退款单和钱包入账记录',{action:'退款'})
};
const ref=(v:string)=>typeof v==='string'&&/^[\w-]{4,64}$/.test(v);
const money=(v:string)=>typeof v==='string'&&/^\d{1,10}\.\d{2}$/.test(v)?Number(v.replace('.','')):NaN;
function packetMismatch(n:number,a:Fields,b:Fields){
  const amount=money(a.amount),received=money(b.amount);
  if(!(amount>0&&received>0&&received<=amount))return '发放与领取或退回的金额缺失或不符';
  if(n===143){
    if(!ref(b.refundNo)||b.refundNo===a.orderNo||b.ownerRef!==a.ownerRef||money(b.after)-money(b.before)!==received)
      return '原付款钱包、独立退款单号或回补金额不符';
  }else{
    if(b.ownerRef===a.ownerRef||b.source!=='receiver'||money(b.after)-money(b.before)!==received)
      return '缺少独立领取钱包或入账差额不符';
    if(n===145&&(a.recipientRef!==b.ownerRef||received!==amount))return '专属接收人与实收金额不符';
    if(n===148&&(!/^[1-9]\d{0,4}$/.test(a.count)||money(a.unit)!==received||received*Number(a.count)!==amount))
      return '平均金额的单价、数量和总额不符';
  }
}
function quickMismatch(n:number,a:Fields,b:Fields){
  if(!a.merchant?.trim()||a.merchant!==b.merchant||a.ownerRef!==b.ownerRef)return '商户或所属钱包不符';
  if([196,197,198].includes(n)&&(!ref(a.orgRef)||a.orgRef!==b.orgRef||a.service!==b.service))return '缺少同一党费机构的双方凭证';
  if([199,219,224].includes(n)){
    const paid=money(a.amount),diff=money(b.after)-money(b.before);
    if(!(paid>0)||paid!==money(b.amount)||diff!==(n===224?paid:-paid))return '快付金额与余额变动不符';
    if(n===224&&(!ref(a.originalOrder)||a.originalOrder===a.orderNo||a.originalOrder!==b.originalOrder))
      return '缺少对应的原消费订单';
  }else if(n===198||n===218||n===221){
    const initial=money(a.oldLimit),next=money(a.newLimit);
    if(!(initial>=0&&next>=0)||initial===next||money(b.oldLimit)!==initial||money(b.newLimit)!==next||
      money(b.restored)!==initial)return '双方限额、调整前后差异或还原值不符';
  }else if(n===197||n===220){
    if(a.binding!=='已解绑'||a.binding!==b.binding)return '商户侧和钱包侧的解绑状态不一致';
  }else if(!a.permission||a.permission!==b.permission||a.binding!=='已开通'||a.binding!==b.binding)
    return '双方的快付签约状态或交易权限不一致';
}

export function sampleCheck(n:number,items:DataItem[]){
  const spec=packet[n]??quick[n];
  if(!spec)return;
  const red=!!packet[n],family=red?'现金红包':'钱包快付';
  const source=red?'sender':'platform',target=red?(n===143?'refund':'receiver'):'wallet';
  const info=(message:string,matched=false)=>({family,need:spec.need,message,matched});
  const rows=items.filter(x=>x.verified&&!x.skip&&x.app==='cn.gov.pbc.dcep'&&x.env==='sit'&&x.fields.bank==='浙商银行');
  const records=rows.filter(x=>x.kind==='assertion'&&x.fields.business===family).map(x=>x.fields);
  const current=records.filter(f=>f.caseId==='CASE-'+n);
  const left=current.filter(f=>f.source===source),right=current.filter(f=>f.source===target);
  if(!left.length||!right.length)return info(!left.length&&!right.length?'暂无已核实的双方凭证':!left.length?
    red?'缺发放方记录':'缺平台回执':red?(n===143?'缺原路退款凭证':'缺领取方记录'):'缺钱包侧记录');
  if(left.length!==1||right.length!==1)return info('同一方向存在多份凭证，需按目标确定唯一一组');
  const a=left[0],b=right[0];
  if(!ref(a.orderNo)||a.orderNo!==b.orderNo||
    records.some(f=>f.caseId!==a.caseId&&f.orderNo===a.orderNo))return info('关联编号缺失、不一致或跨用例复用');
  if(![a,b].every(f=>f.status==='成功'&&rows.filter(x=>x.kind==='account'&&x.id===f.ownerRef&&
    /^\d{16}$/.test(x.fields.walletId)).length===1))return info('缺少成功状态或唯一登记的本行钱包');
  if(Object.entries(spec.tags).some(([k,v])=>a[k]!==v))return info('来源、事件或业务分支不符');
  const issue=red?packetMismatch(n,a,b):quickMismatch(n,a,b);
  return issue?info(issue):info('基础字段已匹配，仍需按原表核验真机结果',true);
}
