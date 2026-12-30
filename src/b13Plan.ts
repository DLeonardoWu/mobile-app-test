const groupNames:Record<string,string>={'CASE-146':'拼手气'};
export const groupTrial=(id:string)=>Object.hasOwn(groupNames,id);
export const groupCents=(id:string)=>groupTrial(id)?2:undefined;
export const groupPlans=Object.fromEntries(Object.entries(groupNames).map(([id,label])=>{
  const sum=groupCents(id)!;
  const steps:[string,string,string][]=[
    ['home','核对当前登录及钱包','已核实浙商 SIT 钱包和余额'],
    ['owner','核实群红包发放方和领取条件','6848 已登录，核实接收测试号及原单状态'],
    ['entry','进入群红包并选择'+label+'场景','确认群红包类型、个数和金额编辑框'],
    ['amount','按最低金额填写并核实红包合计','总计 '+sum+' 分，2 个，金额和类型相符'],
    ['verify','塞进红包并核对收银台','发群红包，付款账号及余额相符，不用银行卡'],
    ['exercise','仅支付一次，核实结果和余额','本次扣款 '+sum+' 分，红包发放成功'],
    ['share','分享给朋友 → 更多，复制原链接','只在本机使用本次红包的分享链接，不发送到社交平台'],
    ['proof','核实发放记录与凭证','同一单支出、发放时间、份额与余额差相符'],
    ['receive','切到另一数币测试号，打开原分享链接领取','核实'+label+'、领取结果和份额'],
    ['income','核对领取收入及原单剩余份数','核实入账、已领份数、未领份额及余额'],
    ['return','恢复并确认原登录和余额','已回到本次原钱包']
  ];
  return [id,{title:'群红包 · '+label+'领取',mode:'groupTrial' as const,steps,
    effect:'确认使用 6848 余额发放 '+sum+' 分群红包。只在本机复制原链接。换到已登记的另一测试号再打开领取。未领份额保留原单，不重复发放。'}];
}));
const titles:Record<string,string>={
  'CASE-141':'余额发放专属红包',
  'CASE-143':'专属红包到期退款 · 留单 24 小时',
  'CASE-144':'余额不足发红包 · 本人绑卡补足差额',
  'CASE-145':'指定手机号领取专属红包',
  'CASE-150':'实名钱包发放红包并领取',
  'CASE-151':'匿名钱包发放红包并领取'
};
export const packetTrial=(id:string)=>Object.hasOwn(titles,id);
export const packetParties=(id:string)=>id==='CASE-151'?['5486','6848'] as const:['CASE-141','CASE-144','CASE-145'].includes(id)?['6848','6962'] as const:['6848','5486'] as const;
export const packetPlans=Object.fromEntries(Object.entries(titles).map(([id,title])=>{
  const [from,to]=packetParties(id);
  const steps:[string,string,string][]=[
    ['home','核对当前登录及钱包','浙商银行登记测试钱包，编号、等级和余额可见'],
    ['owner','检查本次发放方及收款测试号','本行 '+from+' → '+to+'，余额足额，本条尚未使用本次授权'],
    ['entry','进入发红包，核实专属红包页签','指定手机号入口，未填金额和联系人'],
    ['amount','填写登记手机号和 1.00 元','完整手机号、单个金额、合计金额均匹配'],
    ['verify','核实本次专属红包待支付订单','本人浙商银行钱包，余额支付 1.00 元，未选择银行卡'],
    ['exercise','支付一次，核实发放结果','发放结果成功且付款余额减少一元'],
    ['proof','核实本次红包发放支出','本次时间、金额、余额及凭证匹配'],
    ['receive','切到登记收款测试号，核实并领取本次红包','本笔领取成功，到账钱包与登记一致'],
    ['income','核实领取收入和余额','收入一元，收发双方金额匹配'],
    ['return','复核原登录及余额','原登录钱包和最终余额与交易状态一致']
  ];
  if(id==='CASE-144'){
    steps[1]=['owner','核实 6848 本人绑卡及不足一元的余额','浙商二类钱包余额高于零、低于一元，本行本人储蓄卡已绑定并开启随用随充'];
    steps[4]=['verify','核对发专属红包的余额不足和银行卡补足方式','仅同一 1.00 元订单，来源为本人已绑浙商卡，补足金额等于一元减去付款前可用余额'];
    steps[5]=['exercise','验密一次，核实发放结果','专属红包发送成功，钱包补足后支付，余额回到 0.00 元'];
    steps.splice(7,0,['funding','单独核实本次银行卡补足的充值凭证','本人已绑卡实际充值本单差额，卡尾、时间、金额及凭证号匹配']);
  }
  if(id==='CASE-143')steps.splice(7,2,['refund','保留本笔不领取，发放满 24 小时后核对原路退回','原红包状态为超时未领取，原付款钱包有对应退款记录、金额和余额回升证据']);
  return [id,{title:title+' · 1 元',steps,mode:'packetTrial' as const,
    effect:id==='CASE-144'?'6848 本行已绑卡二类钱包，余额应在 0.01 至 0.99 元。发给 6962 一元专属红包，以本人储蓄卡补足差额。分别核对充值、发放及领取凭证，恢复登录。脚本不自动转走余额。':id==='CASE-143'?'仅发 1.00 元给 5486，禁止领取或再次发放。核实支出后暂停，满 24 小时后只查原单退回与付款钱包入账。':(id==='CASE-151'?'从 6848 开始，切换到 5486 发放，使用本单测试标记识别匿名红包，回到 6848 领取。':'')+'仅限登记浙商 SIT 钱包 '+from+' → '+to+'。按本轮授权发送一个 1.00 元专属红包并切换账号领取，恢复原登录。只扣钱包余额，不走银行卡，不对外分享，每条至多发放一次。'}];
}));
