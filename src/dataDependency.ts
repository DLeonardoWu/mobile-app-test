import type {DataItem} from './data.ts';

// 仅提供已登记信息的汇总。原表申报等级、卡号存在及未填写的数量都不能作为已核实状态。
export function walletInventory(data:DataItem[]){
  const accounts=data.filter(a=>a.kind==='account'&&a.app==='cn.gov.pbc.dcep'&&a.env==='sit'&&
    a.verified===true&&!a.skip&&a.fields.bank==='浙商银行');
  const valid=accounts.filter(a=>a.id&&/^1\d{10}$/.test(a.fields.phone)&&/^\d{16}$/.test(a.fields.walletId));
  const wallets=valid.filter(a=>valid.filter(b=>a.id===b.id||a.fields.phone===b.fields.phone||
    a.fields.walletId===b.fields.walletId).length===1).map(a=>a.fields);
  const level=(value:string)=>wallets.filter(w=>w.walletLevel===value).length;
  const known=wallets.filter(w=>['一类','二类','三类','四类'].includes(w.walletLevel));
  const bound=(count:string)=>known.filter(w=>w.walletLevel==='二类'&&w.boundCardCount===count&&
    /^\d{16,19}$/.test(w.cardNo)).length;
  return {
    total:wallets.length,excluded:accounts.length-wallets.length,
    first:level('一类'),second:level('二类'),third:level('三类'),fourth:level('四类'),unknown:wallets.length-known.length,
    foreign:wallets.filter(w=>w.walletRegion==='境外').length,
    single:bound('1'),double:bound('2'),
    quickEmpty:wallets.filter(w=>w.quickPayCount==='0').length,
    quickSigned:wallets.filter(w=>/^[1-9]\d*$/.test(w.quickPayCount)).length,
  };
}

type Inventory=ReturnType<typeof walletInventory>;
type Rule={group:string;need:string;inventory?:(w:Inventory)=>string};
const rules=new Map<number,Rule>();
function add(ids:number[],group:string,need:string,inventory?:Rule['inventory']){
  for(const id of ids){
    if(rules.has(id))throw Error('目标重复分配数据条件 '+id);
    rules.set(id,{group,need,inventory});
  }
}
const cards=(w:Inventory)=>'已登记二类单卡 '+w.single+' 个、双卡 '+w.double+' 个';
const signed=(w:Inventory)=>'快付有签约 '+w.quickSigned+' 个、明确为零 '+w.quickEmpty+' 个、未知 '+(w.total-w.quickSigned-w.quickEmpty)+' 个钱包';
const foreign=(w:Inventory)=>'本行境外钱包登记 '+w.foreign+' 个';
const upgrade=(w:Inventory)=>'已核实三类 '+w.third+' 个、四类 '+w.fourth+' 个，另有 '+w.unknown+' 个等级待核实';

add([11],'开户与升级','共建 App 拉起及本行未开户样本');
add([14],'开户与升级','同号柜面开户记录和余额');
add([23,62],'开户与升级','需要可升二类的三类或四类本行钱包及升级前后限额记录',upgrade);
add([15,16,17,18,19,20,70],'商户受理','按资产库「商户 POS 线下支付」配置选择 SIT 商户。按当条授权的分值即时取码并独立核账，碰一碰另验');
add([60],'商户受理','本行消费限额边界的受控商户订单，支持 0.99、1.00、1.01 元');
add([43,45],'开户与升级','可核身、升级并校验限额的专用钱包',upgrade);
add([46,47,48,394],'开户与升级','按题名核实姓名和证件样本，区分特殊姓名与信息不匹配',upgrade);
add([13,49,50],'境外条件','境外开户或回乡证实名升级条件',foreign);
add([56,57,58,59,104,105,106,114,115,116],'境外条件','本行境外钱包及指定卡组织、FPS 或充值流水',foreign);
add([164,165,178,200],'境外条件','境外钱包及对应商户订单或快付回执',foreign);
add([29],'绑卡状态','专用可重置密码且已绑卡的测试钱包',cards);
add([33,34],'绑卡状态','两卡均不足或随用随充全关的受控场景及订单',cards);
add([55,97],'绑卡状态','已登记且尚未绑定的本行储蓄卡',cards);
add([37,38,39,40,41,75,76,108,139,172,395],'生物验证','已配置生物验证的测试设备及本人配合');
add([64],'名称规则','已确认会触发拦截的词条及对应提示');
add([113,140,142,152,162,176],'机构加验','指定加验方式的触发规则、同单回执及核身条件');
add([118,119,120],'兑出支付','本行掌银或银行卡兑出联调订单和对账记录',cards);
add([121],'兑出支付','首卡余额不足、另一张浙商银行卡可用的受控双卡钱包，另需支付额度和收款方到账证据',cards);
add([389],'错误提示','转钱包主动错密一次，核对拒绝提示、取消和余额差。需一个不同的项目收款钱包。每个测试钱包只可输错一次');
add([390],'错误提示','充钱包主动错密一次，核对拒绝提示、取消和余额差。需本人已绑浙商银行卡。每个测试钱包只可输错一次');
add([391],'错误提示','转银行卡主动错密一次，核对拒绝提示、取消和余额差。需本人已绑浙商银行卡。每个测试钱包只可输错一次');
add([124],'跨行限制','当前浙商钱包可转出一分。按完整编号核实兴业收款钱包，不限制对方实名状态');
add([125,127],'跨行限制','原表指定他行收付，项目仅选择浙商银行');
add([153,154,155,156,157,158,166,167,168,169,392],'商户受理','按题名取得主扫受理码与收银台测试订单');
add([163,177],'商户受理','已配置测试标签或碰付 POS 及订单');
add([170,171,173,174,393],'商户受理','被扫受理端和可控验密订单');
add([159,160,161,175,179,180,181],'活动与退款','优惠或红包核销订单，退款场景另需同单入账凭证');
add([183,184,185,186,187,188,189],'账单与缴费','仅在 stable 使用指定缴费账号，准备对应户号或充值号、待付账单及缴费结果');
add([190,191,192,193,194,203],'数字身份','需本人身份证 NFC 读证。按场景准备 DCID 使用记录、第二台设备或重装环境');
add([196,197,198,225,226,227],'党费与工会','党费机构身份、角色、账单或快付签约');
add([336,337,338,339],'党费与工会','工会测试身份、首次协议状态或历史缴费明细');
add([82],'快付签约','已开通钱包快付且登记了签约商户的浙商银行测试钱包',signed);
add([199,218,219,220,221,224],'快付签约','已签商户及对应限额或同单交易凭证',signed);
add([204,208,209,210,211,212,213,214,215],'商户推送','对应平台的推送请求和权限回执',signed);
add([335],'风险通知','机构受控状态变更、专用钱包和变更通知');

export function dataDependency(number:number,w:Inventory){
  const rule=rules.get(number);
  return rule&&{group:rule.group,need:rule.need,snapshot:rule.inventory?.(w)};
}
