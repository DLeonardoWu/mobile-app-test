type Step=[string,string,string];
const amounts:Record<string,number>={
  'CASE-024':101,'CASE-025':99,'CASE-026':100,'CASE-027':101,'CASE-038':1,'CASE-061':100
};
export const boundaryCents=(id:string)=>Object.hasOwn(amounts,id)?amounts[id]:undefined;
export const mayHitLimit=(id:string)=>boundaryCents(id)===101;
function boundaryPlan(id:string){
  const value=(amounts[id]/100).toFixed(2),over=mayHitLimit(id),bio=id==='CASE-038';
  const tab='转钱包',card=id==='CASE-061';
  const via=card?'卡背':'支付设置';
  const title=bio?'未开通指纹时核对转钱包密码验证':
    via+' · '+tab+'单笔限额 1 元，'+(id==='CASE-027'?'超限调额入口与':'')+'实测 '+value+' 元';
  const effect='只用已登录的浙商二类钱包 6848，'+(bio?'确认指纹支付未开启，不改变生物授权。':
    '将'+tab+'单笔改为 1 元，同时调低日、年累计限额，重进复查，测试后恢复。')+
    '向本行专用钱包 5486 发起 '+value+' 元转钱包。'+(over?'应拦截，如实际放行最多付本笔金额。':'')+
    (id==='CASE-027'?'明确拦截后，从提示入口调至 2 元并继续原 1.01 元转账。':'')+
    (card?'先输入 1.01 元，必须拦截且未扣款，再单独验证等额 1 元。':'')+'不回转，不重复付款。';
  const steps:Step[]=[
    ['home','核实设备、浙商二类钱包和可见余额','核对登录钱包编号、等级和实测余额'],
    ['owner','确认本次支付范围和收款钱包','仅允许 6848 向 5486 发起 '+value+' 元转钱包一次']
  ];
  if(bio)steps.push(['bio','支付设置与卡背交叉检查生物支付','两个入口均为未开启状态，未代办本人验证']);
  else steps.push(['baseline','从'+via+'进入'+tab+'限额，核实原始单笔、日、年值','当前为二类钱包，三项均为本次可恢复的上限'],
    ['edit','编辑'+tab+'三项限额，单笔调至 1 元','核实单笔、日累计、年累计顺序、目标值与编辑结果'],
    ['apply','提交本次调低并验密','当前浙商钱包匹配，限额设置成功'],
    ['readback','退出重进限额页复查','重进后三项均为保存值，单笔 1 元']);
  if(card)steps.push(['over','先输入 1.01 元，检查超出单笔限额的提示','原钱包与收款方匹配，显示超限且立即转钱禁用，退出后余额和流水不变']);
  if(over)steps.push(['activity','保存转账前余额和最近流水摘要','从原钱包读取有效交易列表，用于超限核对']);
  steps.push(['amount','回读本行收款人和 '+value+' 元转账金额','收付款方、原余额和金额准确，尚未支付'],
    ['verify','发起转钱包，检查'+(over?'限额拦截或验密':'支付验证方式'),over?'识别本次超限提示、密码页或成功页':'确认本次验密方式与支付对象'],
    ['exercise',over?'核对超限提示和可用操作':'完成本笔转钱包并核对成功页面',over?'核对具体拦截信息，不把余额不足或其他报错计为限额拦截':'成功结果的金额、收款方及本次余额差匹配'],
    ['proof',over?'核对是否扣款及本次流水':'核对本笔支出流水与余额差',over?'核对拦截前后余额与交易列表，若有扣款单独记录':'转出时间、金额、余额和唯一流水凭证一致']);
  if(id==='CASE-027'){
    steps.splice(8,3,
      ['raise','从超限提示入口将单笔限额调高至 2 元','保存成功，原金额和收款钱包不变，立即转钱恢复可用'],
      ['verify','核对原订单并发起本次支付','确认收款钱包、金额和实际验密方式'],
      ['exercise','完成调额后的 1.01 元转账','成功页的金额、收款方与余额差匹配'],
      ['proof','核对本笔支出流水与余额差','支出 1.01 元，凭证号、交易时间和余额一致']);
  }
  if(!bio)steps.push(['restore','恢复原单笔、日和年限额','核实同一钱包及原始三项限额，验密保存'],
    ['restored','退出重进复查原限额','三项设置已恢复，余额符合实测结果']);
  steps.push(['return','核对原登录和最终余额','同一浙商银行钱包，核实最终状态和余额']);
  return {title,effect,steps,mode:'boundary' as const};
}
export const boundaryPlans=Object.fromEntries(Object.keys(amounts).map(id=>[id,boundaryPlan(id)]));
