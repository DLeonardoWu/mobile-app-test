import {packetPlans,packetTrial,groupCents,groupPlans,groupTrial} from './b13Plan.ts';
import {transferPlans,transferTrial} from './b12Plan.ts';
import {smallPayCents,smallPayPlans} from './b08Plan.ts';
import {boundaryCents,boundaryPlans} from './b09Plan.ts';
import {bankTrials,isBankTrial} from './b11Plan.ts';
import {topupPlans,topupTrial} from './b10Plan.ts';
// B04 的五条主动用例使用当前登录的已核实本行钱包。旧凭证仅用于历史报告。
type Step=[string,string,string];
type Plan={title:string;effect:string;steps:Step[];mode:'change'|'cross'|'reject'|'smallPay'|'boundary'|'bankTrial'|'topupTrial'|'transferTrial'|'packetTrial'|'groupTrial'};
const home:Step=['home','核对当前浙商银行 SIT 钱包和可见余额','匹配登记设备、钱包编号和等级，记录本次实测余额'];
const owner:Step=['owner','核实交易对象及本轮执行资格','付款钱包可用，收款对象或本人银行卡已核实，未重复占用本轮次数'];
const transfer:Step=['inspect','按完整钱包编号查找收款方，输入 0.01 元','付款方为原浙商钱包，收款机构和编号匹配，金额回读为一分'];
const verify:Step=['verify','核对付款对象和支付密码页','确认本单金额、收款方和空密码框，未授权其他渠道'];
const result:Step=['exercise','输入支付密码一次，核对转钱包成功','出现转钱包成功结果，无重复付款'];
const proof:Step=['leave','对照本次余额差及转出流水','原钱包余额减少一分，金额、方向、时间和凭证号匹配'];
const end:Step=['return','核对原登录和最终余额','仍是原登录钱包，交易前后余额差符合场景'];
const reject=(business:string):Plan=>({
  mode:'reject',title:business+' · 错误支付密码拒绝并取消',
  effect:(business==='转钱包'?'将用当前浙商银行测试钱包':'将切到尾号 '+(business==='充钱包'?'6962':'6939')+' 的已绑卡浙商钱包并恢复原登录，')+'发起 0.01 元'+business+'，故意输错一次支付密码后取消。不会再输入正确密码。错误次数可能累计，每个钱包仅可用于一个错密场景。',
  steps:[home,owner,business==='转钱包'?transfer:['inspect','选择本人浙商银行储蓄卡，输入 0.01 元','本行业务入口、登记卡尾号和金额一致'],
    verify,['exercise','只输错一次支付密码并核对拒绝提示','出现支付密码错误，仍停留在本次验证页，未进入成功页'],
    ['cancel','取消支付并返回原钱包','退出未完成订单，未重试密码，余额差为零'],
    ['leave','复核本次余额与交易记录','与操作前的近期收支列表一致，未出现新成交记录'],end]
});
export const pinRound=(id:string)=>['CASE-072-PAY','CASE-073','CASE-074'].includes(id);
export const liveCents=(id:string)=>packetTrial(id)?100:groupCents(id)??boundaryCents(id)??smallPayCents(id)??1;
export const liveLedger=(id:string)=>id==='CASE-182'||groupTrial(id)?'b13-live':packetTrial(id)?'b13-exclusive-live':id==='CASE-035'?'b09-live':transferTrial(id)?'b12-live':isBankTrial(id)?'b11-live':topupTrial(id)?'b10-live':boundaryCents(id)?'b09-live':smallPayCents(id)?'b08-pos-live':pinRound(id)?'b07-live':'b04-live';
export const liveLedgers=['b04-live','b07-live','b08-live','b08-pos-live','b09-live','b10-live','b11-live','b12-live','b13-live','b13-exclusive-live'];
const forgot=(anonymous:boolean):Plan=>({
  mode:'change',title:(anonymous?'匿名':'实名')+'钱包从管理页忘记支付密码并验证新密码',
  effect:'限已登录的浙商'+(anonymous?'四类钱包 5486':'二类钱包 6848')+'。从首页最右进入钱包管理，选择忘记密码并完成同号验证。如需升级、绑卡或人脸则停止。设置不同的新密码，向另一已核实本行专用钱包实付 0.01 元一次，不回转，恢复原支付密码。',
  steps:[home,owner,['original','划过最右卡，从软钱包进入钱包管理 → 支付密码 → 忘记密码','核对钱包编号、等级与同号短信接收对象'],
    ['identity','完成本次忘记密码所需的同号验证','验证完成并明确进入设置新支付密码页'],
    ['change','两次输入相同且不同于原密码的新支付密码','捕获支付密码变更成功提示并返回原钱包'],transfer,verify,
    ['exercise','用新支付密码向专用钱包支付 0.01 元一次','本次转钱包成功，金额和收款人均匹配'],proof,
    ['reset','通过钱包管理验证新密码，改回原支付密码','捕获改回成功提示，原钱包余额减少一分'],end]
});
export const livePlans:Record<string,Plan>={
  ...packetPlans,
  ...groupPlans,
  ...transferPlans,
  ...topupPlans,
  ...bankTrials,
  ...boundaryPlans,
  ...smallPayPlans,
  'CASE-072-PAY':{
    mode:'change',title:'修改支付密码并用新密码转账',
    effect:'在浙商实名测试钱包 6848 从钱包管理修改支付密码，用新密码向项目专用浙商钱包实付 0.01 元。随后改回原密码，转账不回转。如旧密码被禁止复用，须人工恢复后再操作。',
    steps:[home,owner,['original','首页划过最右卡，进入软钱包 → 浙商钱包 → 钱包管理 → 支付密码，验证原密码','核实钱包编号和手机号尾号，进入首次设置支付密码页面'],
      ['change','两次设置同一新支付密码，须与原密码不同','明确显示修改成功，回到原钱包'],transfer,verify,
      ['exercise','用新支付密码转账 0.01 元','转钱包成功，使用的是本次设置的新密码'],proof,
      ['reset','用新密码验证并恢复原支付密码','明确显示改回成功，未留下未确认的密码变更'],end]
  },
  'CASE-073':forgot(true),'CASE-074':forgot(false),
  'CASE-124-CROSS':{
    mode:'cross',title:'浙商钱包向兴业钱包跨行转账',
    effect:'从当前浙商测试钱包向已核对的兴业银行钱包（尾号 0825，未实名）实付 0.01 元，不回转。按跨行转出成功、余额差和流水核对，不要求实名收款。',
    steps:[home,owner,transfer,verify,result,proof,end]
  },
  'CASE-389-TRANSFER':reject('转钱包'),
  'CASE-390-CHARGE':reject('充钱包'),
  'CASE-391-DEPOSIT':reject('转银行卡'),
};
export function livePlan(id:string){return Object.hasOwn(livePlans,id)?livePlans[id]:undefined;}
