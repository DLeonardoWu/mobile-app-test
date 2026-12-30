import {reviewPlan} from './reviewPlan.ts';

// 保留原始编号和历史复核映射。121 的旧编号与替代脚本属于同一个目标。
export function disposition(id:string){
  if(/^CASE-18[3-9]$/.test(id))return {group:'temp',reason:'生活缴费（含手机充值）在 SIT 无法验证。切到 stable 并准备指定缴费账号后再执行。'};
  if(/^CASE-19[0-4]$/.test(id)||id==='CASE-203')return {group:'skipped',reason:'数字身份（DCID）需要本人实体身份证及 NFC 读证，当前暂跳。'};
  if(/^CASE-14[6-9]$/.test(id))return {group:'temp',reason:'群红包换号领取和空号预占待核对。保留原订单，不再发放。'};
  if(['CASE-117','CASE-118'].includes(id))return {group:'temp',reason:'银行卡兑出转钱及拉起掌银支付留到下一批。'};
  if(['CASE-001','CASE-023','CASE-042','CASE-043','CASE-044','CASE-045','CASE-062','CASE-102','CASE-112'].includes(id))return {group:'skipped',reason:'钱包升级需本人完成人脸核验，无法自动化，暂跳。'};
  if(['CASE-051','CASE-054','CASE-055'].includes(id))return {group:'temp',reason:'绑卡、移除卡和登记卡转绑定留到下一批。'};
  if(['CASE-096','CASE-107'].includes(id))return {group:'skipped',reason:'需本人通过生物支付验证，暂跳。'};
  if(id==='CASE-139')return {group:'skipped',reason:'转钱必须由本人使用指纹支付。当前无法核实本人指纹，暂跳。'};
  if(id==='CASE-113')return {group:'skipped',reason:'机构加验可能要求本人刷脸，暂跳。'};
  if(/^CASE-0(37|38|75|76)$/.test(id))return {group:'temp',reason:'手机尚未启用指纹，待具备条件后实际切换生物支付并核对状态。'};
  if(/^CASE-0(39|40|41)$/.test(id))return {group:'skipped',reason:'需本人完成生物支付或结果页开通，本轮暂跳。'};
  if(id==='CASE-003')return {group:'temp',reason:'实名找回登录密码需要本人刷脸，暂跳并移至下一批。'};
  if(id==='CASE-121'||id==='CASE-121-C2C')return {group:'temp',reason:'个人钱包转钱移至下一批，保留旧编号和替代脚本。'};
  if(id==='CASE-009')return {group:'skipped',reason:'更换手机号需要人脸核身，本轮跳过。'};
  if(id==='CASE-073')return {group:'skipped',reason:'匿名钱包重置支付密码需要实名并升级到二类，本轮暂跳。'};
  if(id==='CASE-074')return {group:'skipped',reason:'实名钱包重置支付密码需要本人刷脸，本轮暂跳。'};
}
const heldIds=(group:string)=>reviewPlan.batches.flatMap(b=>b.ids)
  .filter(id=>id!=='CASE-121-C2C'&&disposition(id)?.group===group).sort();
export const reviewGroups=[
  ...reviewPlan.batches.map(b=>({...b,ids:b.ids.filter(id=>!disposition(id))})),
  {id:'temp',title:'下一批',goal:'生活缴费需 stable 指定账号。其他待核实核身、指纹、银行卡、转钱及群红包。保留原有脚本与历史报告。',ids:heldIds('temp')},
  {id:'skipped',title:'暂跳',goal:'需要身份证 NFC、本人核身、指纹验证或升级钱包，本轮暂跳。',ids:heldIds('skipped')},
];

// 原始脚本审计仍保留两个编号各自的文件和证据，面向目标的列表只展示一次。
export const auditGroups=reviewGroups.map(b=>b.id==='temp'?{...b,ids:[...b.ids,'CASE-121-C2C']}:b);
