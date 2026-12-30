type Step=[string,string,string];
export const isBankTrial=(id:string)=>['CASE-096','CASE-099','CASE-107','CASE-113'].includes(id);
export const bankCredit=(id:string)=>id==='CASE-096'||id==='CASE-099';
function plan(id:string) {
  const incoming=bankCredit(id),switchCard=id==='CASE-099',extra=id==='CASE-113',wallet=switchCard?'6939':'6962';
  const kind=incoming?'充钱包':'转银行卡';
  const reason=switchCard?'核对双卡、选择登记卡充值。仅在有真实失败证据时判定余额不足换卡。':
    extra?'观察机构是否要求加验，遇本人核身即停。':'核实生物支付开关。未开通时记录实际密码路径，不代办生物核验。';
  const title=kind+' · '+(switchCard?'双卡选卡':extra?'机构加验检查':'生物支付状态')+'与实付一分';
  const effect='只允许已登录的浙商二类钱包 '+wallet+' 及本人已核实的浙商储蓄卡，'+kind+' 0.01 元一次。'+reason+'按余额差和本次流水核账，不重复提交。';
  const steps:Step[]=[
    ['home','核对当前登录的浙商二类钱包和实测余额','已登记的 SIT 设备及钱包，余额可见'],
    ['owner','检查本人登记卡及业务执行记录','确认钱包 '+wallet+' 和银行卡登记资料，本条只可执行一次'],
    ['inspect',switchCard?'进入双卡充值页并填入一分':extra?'核实机构加验前的本行收款卡':'从卡背进入生物支付检查指纹状态',
      switchCard?'两张本行卡互异，充值草稿为 0.01 元':extra?'银行卡管理仅有本人登记的浙商储蓄卡':'明确记录指纹支付开启状态，保持不变'],
    ['amount',switchCard?'展开选卡器，确认指定的本人本行储蓄卡':'输入 0.01 元并回读本人银行卡','确认金额、机构、储蓄卡类型及已登记的尾号'],
    ['verify','发起本次'+kind+'并识别实际验密方式','金额和业务一致，若要求本人验证则记录阻塞'],
    ['exercise','验密一次，检查'+kind+'结果','检查是否有额外验证，核实成功页和余额变化'],
    ['proof','核对本笔'+kind+'流水','交易方向、金额、本人卡尾号、时间、余额与凭证号一致'],
    ['return','核对原登录和最终余额','保持原钱包，余额与交易一致']
  ];
  return {mode:'bankTrial' as const,title,effect,steps};
}
export const bankTrials=Object.fromEntries(['CASE-096','CASE-099','CASE-107','CASE-113'].map(id=>[id,plan(id)]));
