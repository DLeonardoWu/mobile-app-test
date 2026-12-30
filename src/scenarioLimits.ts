import {sleep} from './executor.ts';
import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {guard,check,SitDevice} from './sitDevice.ts';
import {openQuotaTab,quotas,checkScale} from './walletQuota.ts';
import {visualMatch} from './sitVisual.ts';

type Limits=[number,number,number];
const snapshot=new WeakMap<Session,Limits>();
const raise='提升限额',heading='钱包限额',adjust='调整限额',expense='消费';
const type=(s:Session)=>s.id==='CASE-062'?'转钱包':expense;
export function validateUpgrade(u:SitDevice){
  guard(u.focus.endsWith('H5Activity')&&u.has('钱包升级','返回','服务提示'),'未确认本行钱包升级页面');
  check(u.has('当前等级：二类钱包')&&u.nodes.some(n=>n.label.includes('升级为一类钱包')&&n.label.includes('浙商银行的营业网点办理')),
    '当前等级、目标等级或办理机构不匹配');
}
async function start(s:Session){
  const u=s.ui,name=type(s);
  guard(s.target.fields.walletLevel==='二类'&&s.target.fields.bank==='浙商银行','需要本行二类钱包');
  await openQuotaTab(s,name,s.id!=='CASE-062');
  const limits=quotas(u,name,'info');
  guard(u.has('~当前钱包为二类钱包',heading,raise)&&limits.every((v,i)=>Number.isSafeInteger(v)&&v>0&&(!i||v>=limits[i-1])),
    '当前等级或单笔、日、年额度不符');
  snapshot.set(s,limits);
  s.evidence=name+'单笔、日和年限额分别为 '+limits.join(' / ')+' 元。';
}
function unchanged(s:Session){
  const original=snapshot.get(s);
  guard(original,'缺少本次限额基线');
  check(quotas(s.ui,type(s),'info').every((v,i)=>v===original[i]),'离开后单笔、日或年限额变化');
}
const promote:Scenario={
  inspect:start,
  async exercise(s){
    const u=s.ui;
    await u.tap(raise,heading,1500);await u.wait('当前等级：二类钱包','服务提示');
    validateUpgrade(u);
    s.captureCheckpoint('二类钱包提升限额的办理机构及升级要求');
    await u.tap('返回','服务提示',1300);await u.wait(heading,'调整'+type(s)+'限额');
    unchanged(s);
    s.evidence='提升限额进入钱包升级。当前二类，升一类需到浙商银行营业网点。返回后三项额度未变，未升级。';
  }
};
const baseline:Limits=[20000,20000,500000];
const values:Record<string,number>={'CASE-024':20001,'CASE-025':19999,'CASE-026':20000,'CASE-027':7000};
export function checkQuotaPreview(u:SitDevice,current:number){
  checkScale(u,baseline);
  const actual=quotas(u,expense,'edit');
  check(actual[0]===current&&actual[1]===baseline[1]&&actual[2]===baseline[2]&&
    u.one('确定').attrs.enabled===String(current!==baseline[0]),'单笔编辑结果、累计限额或确定按钮状态与预期不符');
}
export function singleField(u:SitDevice,expected:string){
  const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
  guard(u.focus.endsWith('H5Activity')&&u.has(adjust,'关闭','消费单笔限额')&&!u.has('确定')&&
    fields.length===1&&fields[0].bounds[1]===u.calibration.quota.fieldTop&&fields[0].label===expected,
    '未确认单笔限额输入行、原金额或键盘状态');
}
async function editSingle(u:SitDevice,current:number,next:number){
  checkQuotaPreview(u,current);
  const edit=u.all('编辑金额')[0];
  const {quota,points}=u.calibration;
  guard(edit.attrs.class==='android.widget.Button'&&edit.bounds[1]===quota.editTop,'未核实单笔限额编辑入口');
  u.touch(edit);await u.refresh(1120);
  const from=String(current),to=String(next);
  guard([20000,5000].includes(current)&&[20001,19999,20000,5000,7000].includes(next),'未登记的限额草稿');
  // 仅使用已核实的自绘键盘数字、删除与收起键。绝不点击键盘确认或页面确定。
  const pad=(v:string)=>{
    singleField(u,v);
    guard(visualMatch(u,'quota'),'未核实限额键盘的数字、删除和收起区域');
  };
  pad(from);
  let keep=0;
  while(keep<Math.min(from.length,to.length)-1&&from[keep]===to[keep])keep++;
  for(let i=keep;i<from.length;i++){u.tapPoint(points.quotaDelete);await sleep(170);}
  await u.refresh(580);pad(from.slice(0,keep)||'0');
  for(const digit of to.slice(keep)){
    u.tapPoint(quota.digits[Number(digit)]);await sleep(175);
  }
  await u.refresh(710);pad(to);
  u.tapPoint(points.quotaCollapse);await u.refresh(1240);await u.wait(adjust,'确定','编辑金额');
  checkQuotaPreview(u,Math.min(next,baseline[0]));
}
const limitsDraft:Scenario={
  async inspect(s){
    const u=s.ui;
    await start(s);
    guard(snapshot.get(s)?.every((v,i)=>v===baseline[i]),'不是已校验的本行二类消费上限，未编辑');
    await u.tap('调整消费限额','消费单笔限额',1250);
    await u.wait(adjust,'确定','编辑金额');checkQuotaPreview(u,baseline[0]);
    if(s.id==='CASE-027'){
      await editSingle(u,baseline[0],5000);s.evidence='未保存草稿为 5000 元，日和年累计不变，确定按钮可用。';
    }
  },
  async exercise(s){
    const next=values[s.id];
    await editSingle(s.ui,s.id==='CASE-027'?5000:baseline[0],next);
    s.captureCheckpoint('消费限额草稿回读，单笔、日与年限额及确定按钮状态');
    await s.ui.tap('关闭',adjust,1300);await s.ui.wait(heading,'调整消费限额');
    unchanged(s);
    s.evidence='输入 '+next+' 元，收起键盘后单笔为 '+Math.min(next,baseline[0])+' 元。关闭草稿后重新核实三项限额均未变化，未保存或付款。';
  }
};
export async function leaveLimit(s:Session){
  const u=s.ui;
  if(!u.focus.endsWith('H5Activity'))return false;
  if(u.has('钱包升级','服务提示','返回')){await u.tap('返回','服务提示',1280);return true;}
  if(u.has(adjust,'关闭','消费单笔限额')){
    await u.tap('关闭',adjust,1310);await u.wait(heading,'调整消费限额');return true;
  }
  if(u.has(heading,'返回',raise)){
    const name=type(s);
    if(snapshot.has(s)){
      if(!u.has('调整'+name+'限额'))await u.tap(name,heading,1190);
      await u.wait('调整'+name+'限额');unchanged(s);
    }
    await u.tap('返回',heading,1300);
    return true;
  }
  return false;
}
export const limitScenarios:Record<string,Scenario>={
  'CASE-023':promote,'CASE-062':promote,'CASE-024':limitsDraft,'CASE-025':limitsDraft,'CASE-026':limitsDraft,'CASE-027':limitsDraft
};
