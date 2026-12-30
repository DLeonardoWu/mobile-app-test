type Step=[string,string,string];
// 金额固定到用例和分。网页、命令行均不接收任意金额。
const amounts:Record<string,number>={
  'CASE-015':1,'CASE-016':1,'CASE-017':1,'CASE-070':1,
  'CASE-018':101,'CASE-019':100,'CASE-020':99
};
export function smallPayCents(id:string){
  return Object.hasOwn(amounts,id)?amounts[id]:undefined;
}
// 双卡扣款顺序与免密共用商户渠道，只有免密用例进入限额设置。
export const posCents=(id:string)=>id==='CASE-031'?1:smallPayCents(id);
export function smallPayPlan(id:string) {
  const cents=smallPayCents(id);
  if(!cents)return;
  const amount=(cents/100).toFixed(2),enable=id==='CASE-015',disable=id==='CASE-016';
  const entry=id==='CASE-070'?'卡背':'支付设置';
  const action=enable?'重新开启免密':disable?'关闭免密':'将免密限额设为 1 元';
  const edge=cents===101?'高于限额':cents===100?'等于限额':cents===99?'低于限额':'小额验证';
  const auth=disable||cents===101?'需要输入支付密码':cents===100?'记录实际验密方式，标题与预期栏冲突，待人工确认':'无需输入支付密码';
  const payment:Step[]=[
    ['amount','核实 POS 商户、消费金额 '+amount+' 元和付款钱包','商户、支付环境和本条金额 '+cents+' 分一致，余额充足'],
    ['verify','首页上滑打开付钱码，即时提交一笔 POS 消费并观察验密方式','同帧条形码和二维码一致，保持付款页打开。'+auth],
    ['exercise','完成 '+amount+' 元商户付款并核对成交结果','商户名、支付金额及钱包余额差一致，需验密时仅验一次'],
    ['proof','展开消费详情并核对原单','本次消费商户、支出金额、时间、余额、成功状态和凭证号匹配']
  ];
  const steps:Step[]=[
    ['home','核对已登录的浙商银行二类钱包','确认本次测试设备、钱包身份和起始余额'],
    ['owner','登录 POS 测试平台并核对商户','精确匹配当前 SIT 商户，限浙商钱包 6848 消费 '+amount+' 元一次'],
    ['open','从'+entry+'进入小额免密','原开关已打开，免密限额为 500 元']
  ];
  if(enable||disable){
    steps.push(['disable',enable?'先准备关闭状态':'关闭小额免密','同一钱包开关显示已关闭'],
      ['closed','退出重进确认关闭','开关保持关闭且限额入口隐藏']);
    if(disable)steps.push(...payment);
    steps.push(['enable',enable?'验密开启小额免密':'支付后恢复原免密开关','按同号支付密码验证，免密已打开'],
      ['enabled','重进核对免密开关和限额','开关已打开且额度为 500 元']);
    if(enable)steps.push(...payment);
  }else{
    steps.push(['limit','将免密限额编辑为 1 元','编辑后回读准确，免密开关仍开启'],
      ['readback','提交后退出并重进同一钱包','交易前确认免密已开且限额准确为 1 元'],...payment,
      ['reset','恢复免密限额并重进检查','本行钱包免密开关已打开，原限额 500 元已恢复']);
  }
  steps.push(['return','核对原钱包、设置恢复和最终余额','仍为原登录，免密状态已恢复，余额符合本笔消费结果']);
  return {mode:'smallPay' as const,steps,title:entry+' · '+action+'后付钱码消费 '+amount+' 元（'+edge+'）',
    effect:'仅限浙商二类钱包 6848，原免密开启且限额 500 元。'+action+'，向已确认的 SIT 商户发起 POS 线下消费 '+amount+
      ' 元一次，不回转。按页面要求验密、核账并恢复原设置。'+(enable||disable?'开启时验密即同意小额免密支付服务协议及风险提示。':'')+
      '付钱码支付应'+auth+'。'};
}
export const smallPayPlans=Object.fromEntries(Object.keys(amounts).map(id=>[id,smallPayPlan(id)!]));
