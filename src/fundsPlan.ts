import type { CaseFile } from './types.ts';
import type { FlowAsset } from './assetlib.ts';
import { isDeepStrictEqual } from 'node:util';
import { sitApp,sitVersion } from './sitPlan.ts';
import type { Pair } from './pairBook.ts';

export const groups={card:['CASE-100','CASE-109'],phone:['CASE-122']};
type Test = {title:string; stages:[string,string,string][]};
const cardCase=(charge:boolean):Test=>({
  title:charge?'本行浙商银行储蓄卡充钱包 0.01 元':'同一钱包回存原浙商银行储蓄卡 0.01 元',
  stages:[
    ['identity','核对机构、钱包、余额与已绑卡','为唯一已登记的一卡二类测试钱包，银行卡列表仅有一张匹配的浙商银行储蓄卡'],
    ['amount',charge?'输入充钱包金额后核对确认页':'输入回存金额并核实收款卡','业务入口、金额 0.01 元、发卡行、卡种和卡尾与专用样本一致'],
    ['verify','检查验密对象与剩余额度','本次已占用一分，金额和验密页所属业务一致'],
    ['result','验证一次并查看结果',charge?'出现充钱包成功':'出现转银行卡成功'],
    ['balance','返回同一钱包核对余额',charge?'钱包余额比原始余额增加一分':'钱包余额减少一分并精确恢复到充钱包之前'],
    ['receipt','核对本次交易记录和详情','时间、金额、收支方向、卡尾与交易成功状态均匹配，凭证号可读'],
  ],
});
export const fundTests:Record<string,Test>={
  'CASE-100':cardCase(true),
  'CASE-109':cardCase(false),
  'CASE-122':{title:'实名钱包按手机号向本行匿名钱包转钱并核账',stages:[
    ['identity','核实双方登录账号、浙商银行钱包和初始余额','收款方为独立的零余额匿名钱包，付款方为项目登记的二类实名钱包'],
    ['phone','选择手机号转钱并准确录入测试号码','完整手机号逐位回读，收款机构为浙商银行，收款方未实名'],
    ['amount','核实收款对象、金额和付款方式','转账金额 0.01 元，付款方式为当前钱包余额'],
    ['memo','输入混合附言并测试字数边界','选择已核实的标签，回读 19 和 20 位混合附言，第 21 位被拦截，确认后内容一致'],
    ['verify','确认收款方提示并核验支付页','业务、收款对象、金额和当前额度已核实'],
    ['result','验证一次并查看收款结果','页面显示转钱包成功，原钱包余额减少一分'],
    ['receipt','核对双方收入与支出','收款方余额增加一分，双方同一流水号，附言、金额和状态正确'],
    ['reverse','按原钱包完整编号核实回转对象和金额','浙商银行实名钱包、编号及一分钱回转金额一致'],
    ['return','按完整钱包编号回转一分并复核两端','收付双方回转流水一致，原钱包和专用钱包均已恢复初始余额'],
  ]},
};
export function fundsSource(id:string): CaseFile {
  if(!Object.hasOwn(fundTests,id)) throw Error('未登记资金用例');
  const item=fundTests[id];
  return {schemaVersion:'1.0',id,title:item.title,app:sitApp,tags:['target','sit-pair'],
    preconditions:{app:{state:'keep',version:sitVersion},requirements:[
      '隔离 SIT，仅限已登记并核实的一卡二类浙商银行钱包，停在首页并显示余额。不得替换为其他机构。',
      '本轮仅允许固定往返两笔，每笔 0.01 元，总计 0.02 元。未确认的提交禁止重试。',
      id==='CASE-122'?'需已核实专用四类收款钱包，双方均需具备恢复登录条件。':'100 和 109 在同一批次按顺序执行，不能单独扣款。',
    ]},steps:item.stages.map(([id,ai,text])=>({id,ai,expect:[{type:'sitCheck',text}]}))};
}
export function validFunds(c:CaseFile,flow:FlowAsset|null,group:Pair) {
  if (!groups[group].includes(c.id)||!isDeepStrictEqual(c,fundsSource(c.id)))return false;
  const steps=fundTests[c.id].stages.map(([stepId,intent,value])=>({stepId,intent,assertions:[{fact:'sit_check',value}]}));
  return !!flow && flow.app===sitApp&&flow.id===c.id&&flow.title===c.title&&!flow.assertions.length
    &&isDeepStrictEqual(c.preconditions,flow.preconditions)&&isDeepStrictEqual(flow.intent_steps,steps);
}
