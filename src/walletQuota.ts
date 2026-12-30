import {payEntry,leavePay,picker} from './paySettings.ts';
import {viaSettings} from './sitPlan.ts';
import type { Session } from './sitRun.ts';
import { SitDevice, guard, check, walletMatches } from './sitDevice.ts';
import { loadConventions } from './data.ts';
import {sleep} from './executor.ts';
import {visualMatch} from './sitVisual.ts';

type Quota=[number,number,number];
const spending:Quota=[20000,20000,500000];
const transfer:Quota=[5000,20000,500000];
export function lowerOnly(before:Quota,after:Quota) {
  return after.every((v,i)=>Number.isSafeInteger(v)&&v>0&&v<before[i]&&(!i||v>=after[i-1]));
}
const equal=(a:Quota,b:Quota)=>a.every((n,i)=>n===b[i]);
const show=(q:Quota)=>q.join(' / ')+' 元';
export async function openQuotaTab(s:Session,name:string,settings=viaSettings(s.id),reopened=false):Promise<void> {
  const u=s.ui;
  if(settings)await payEntry(s,'支付限额');
  else {
    if(u.has('#ll_pay_and_collect')&&!u.has('更多功能')){
      u.expectHome(s.target,s.targetBalance);await u.openBack(s.target);
    }
    guard(u.has('更多功能','钱包限额')&&u.one('#main_back_iv_top_logo').label==='浙商银行'&&
      walletMatches(s.target.fields.walletId,u.one('~钱包编号').label),'限额页入口钱包身份不符');
    await u.tap('钱包限额','更多功能',1500);
  }
  const ready=()=>u.has('钱包限额','消费','转钱包')&&onQuotaTab(u);
  // 从保存结果返回时，部分 WebView 只提供标题和底部按钮。只重开信息页，不重放设置。
  if(!ready()&&!reopened){
    await u.refresh(1350);
    if(!ready()&&u.focus.endsWith('H5Activity')&&u.has('钱包限额','返回','提升限额')&&
       (u.has('调整消费限额')||u.has('调整转钱包限额'))&&!u.has('调整限额')&&!u.has('输入钱包支付密码')){
      await u.back('钱包限额');
      await u.wait(settings?picker:'更多功能');
      return openQuotaTab(s,name,settings,true);
    }
  }
  await u.until(ready,'未找到消费或转钱包限额页签',5);
  const desired=()=>ready()&&u.has('调整'+name+'限额')&&captions(name).every(t=>u.has('~'+t))&&
    (captions(name).every(t=>u.all('~'+t+' ').length===1)||captions(name).every(t=>u.all(t).length===1)&&!captions(name).some(t=>u.has('~'+t+' ')));
  const other=name==='转钱包'?'消费':'转钱包';
  for(let n=0;n<2&&!desired();n++){
    // 限额页初次绘制时点击可能未切换，仅在另一个页签仍然可见时重选。
    await u.refresh(950);
    if(desired())break;
    const canSelect=()=>ready()&&u.has('调整'+other+'限额')&&u.all(name).length===1&&!u.has('编辑金额')&&!u.has('输入钱包支付密码');
    await u.until(()=>desired()||canSelect(),'当前不是可识别的限额信息页',4);
    if(canSelect()&&!desired())await u.tap(name,'钱包限额',1550);
  }
  await u.until(desired,'限额页签未切换至'+name+'，未继续',4);
}

function parseAmount(value:string) {
  const m=value.replace(/[\s,]/g,'').match(/^[¥￥]?(\d+)元?$/);
  guard(m,'限额不是整元');return Number(m[1]);
}
const captions=(kind:string)=>['单笔限额','日累计限额','年累计限额'].map(word=>kind+word);
function onQuotaTab(u:SitDevice) {
  return u.has('调整消费限额','~消费单笔限额')||u.has('调整转钱包限额','~转钱包单笔限额');
}
export function quotas(u:SitDevice,kind:string,page:'info'|'edit'):Quota {
  const layout=u.calibration.quota;
  guard(u.focus.endsWith('H5Activity')&&u.has(page==='info'?'调整'+kind+'限额':'调整限额'),'限额页签或业务标题不符');
  const names=captions(kind);
  // WebView 有时只暴露整行。取第一项设置额，绝不把剩余可用额当作设置额。
  if(page==='info'&&u.nodes.some(n=>names.some(t=>n.label.startsWith(t+' ')))){
    const rows=names.map(t=>u.one('~'+t+' '));
    const inputs=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
    const result=rows.map((row,i)=>{
      const t=names[i],y=row.bounds[1];
      // 转账后无障碍节点会把分读作「点9 8 元」。只从前半行提取设置值。
      const m=row.label.slice(t.length).match(/^ ([\d,]+)元,(?:\s*剩余可用 [\d,]+(?:[.点]\s*\d(?:\s*\d)?)?\s*元)?$/);
      guard(row.label.startsWith(t)&&m&&(!i||y>rows[i-1].bounds[1]+layout.minGap),'限额合并行格式或位置异常');
      const value=parseAmount(m[1]);
      const fields=inputs.filter(n=>Math.abs(n.bounds[1]-y)<layout.rowTolerance);
      guard(fields.length<=1&&fields.every(n=>parseAmount(n.label)===value),'同一行的已设限额读数冲突');
      return value;
    });
    guard(inputs.every(n=>rows.some(r=>Math.abs(n.bounds[1]-r.bounds[1])<layout.rowTolerance)),'限额行和值不能唯一对应');
    return result as Quota;
  }
  const labels=names.map(t=>u.one(t));
  const entries=u.nodes.filter(n=>page==='info'?n.attrs.class==='android.widget.EditText'&&/^[¥￥][\d,]+$/.test(n.label):/^[\d,]+\s*元$/.test(n.label));
  guard(entries.length===3,'读取不到三项已设限额');
  const result=labels.map((label,i)=>{
    const pos=label.bounds[1];
    const actual=entries.filter(n=>page==='edit'?n.bounds[1]>pos&&n.bounds[1]<(labels[i+1]?.bounds[1]??layout.lastBottom)
      :Math.abs(n.bounds[1]-pos)<layout.rowTolerance);
    guard(actual.length===1,'限额行和值不能唯一对应');
    return parseAmount(actual[0].label);
  });
  return result as Quota;
}

export function checkScale(u:SitDevice,base:Quota) {
  const layout=u.calibration.quota;
  const upper=u.all('~可调上限'),lower=u.all('~可调下限');
  guard(u.has('调整限额','编辑金额','确定','关闭')&&u.all('编辑金额').length===3&&upper.length===3&&lower.length===3&&
    lower.every((n,i)=>n.label==='可调下限 0元'&&n.bounds[0]===layout.left&&n.bounds[1]===layout.labelTop+layout.rowStep*i&&
      upper[i].bounds[2]===layout.right&&upper[i].bounds[1]===n.bounds[1]&&
      parseAmount(upper[i].label.replace('可调上限','').trim())===base[i]),'滑杆数量、布局、上下限与校准的二类钱包不一致');
}
async function exactFirst(u:SitDevice,name:string,base:Quota,snapshot:Quota,next:number) {
  checkScale(u,base);
  const {quota,points}=u.calibration,button=u.all('编辑金额')[0];
  guard(u.calibration.id==='vivo-v2133a-4239'&&button.attrs.class==='android.widget.Button'&&button.bounds[1]===quota.editTop&&
    equal(quotas(u,name,'edit'),snapshot)&&[1,2,base[0]].includes(next),'单笔设置起点、目标或编辑入口不符');
  u.touch(button);await u.refresh(1350);
  // 从超限弹框进入时 H5 有时未响应首次编辑。仅当编辑框未出现、仍是原三项时重新点编辑图标。
  if(u.has('调整限额','确定','编辑金额')&&!u.nodes.some(n=>n.attrs.class==='android.widget.EditText')){
    await u.refresh(1000);
    if(u.has('调整限额','确定','编辑金额')&&!u.nodes.some(n=>n.attrs.class==='android.widget.EditText')){
      checkScale(u,base);
      const again=u.all('编辑金额')[0];
      guard(equal(quotas(u,name,'edit'),snapshot)&&again.bounds.every((v,i)=>v===button.bounds[i]),'编辑位置或初值已变');
      u.touch(again);await u.refresh(1650);
    }
  }
  const pad=(value:string)=>{
    const inputs=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
    guard(u.focus.endsWith('H5Activity')&&u.has('调整限额','关闭',name+'单笔限额')&&!u.has('确定')&&
      inputs.length===1&&inputs[0].bounds[1]===quota.fieldTop&&inputs[0].label===value&&visualMatch(u,'quota'),
      '单笔限额输入值或键盘不匹配');
  };
  pad(String(snapshot[0]));
  for(const digit of String(snapshot[0])){u.tapPoint(points.quotaDelete);await sleep(210);}
  await u.refresh(550);pad('0');
  for(const digit of String(next)){u.tapPoint(quota.digits[Number(digit)]);await sleep(210);}
  await u.refresh(660);pad(String(next));
  u.tapPoint(points.quotaCollapse);await u.refresh(1250);await u.wait('调整限额','确定','编辑金额');
  checkScale(u,base);
  check(equal(quotas(u,name,'edit'),[next,snapshot[1],snapshot[2]]),'单笔精确输入或累计限额有误');
}
async function edit(u:SitDevice,name:string,base:Quota,low:Quota,reset:boolean) {
  const snapshot=reset?low:base;
  guard(equal(quotas(u,name,'info'),snapshot)&&lowerOnly(base,low),'准备调整时读数与已校验状态不符');
  await u.tap('调整'+name+'限额','~'+name+'单笔限额',1400);await u.wait('调整限额','确定','编辑金额');
  checkScale(u,base);
  const planned:Quota=[...snapshot];
  guard(equal(quotas(u,name,'edit'),planned)&&u.one('确定').attrs.enabled==='false','编辑页初始值或按钮状态异常');
  // 控件为非线性刻度。只接受从原始上限到已实测的档位及其逆向操作。
  for(const i of reset?[2,1,0]:[0,1,2]){
    checkScale(u,base);
    if(i===0&&[1,2].includes(low[0])){
      await exactFirst(u,name,base,planned,reset?base[0]:1);
      planned[0]=reset?base[0]:1;
      continue;
    }
    const layout=u.calibration.quota;
    const x=reset?[name==='消费'?layout.restoreFirst.spend:layout.restoreFirst.transfer,layout.restoreDaily,
      low[2]===80000?layout.restoreAnnual.lower:layout.restoreAnnual.upper][i]:layout.lowerFrom;
    const y=layout.trackTop+layout.rowStep*i,end=reset?layout.restoreTo:layout.lowerTo[i];
    u.input('swipe',String(x),String(y),String(end),String(y),String(layout.dragMs));
    await u.refresh(650);planned[i]=(reset?base:low)[i];
    const actual=quotas(u,name,'edit');
    // 两个实测年限额档位共享滑动终点。仅接受明确的相邻档，锁定本次读数用于保存及回滚。
    if(!reset&&i===2&&actual[2]===80000&&low[2]===90000){
      planned[2]=80000;
      low[2]=80000;
    }
    check(equal(actual,planned)&&lowerOnly(base,low),'滑杆回读值与校准档位或另一项原值不符，未提交');
  }
  guard(u.one('确定').attrs.enabled==='true','三项限额未全部就绪');
}

async function submit(s:Session,name:string,values:Quota,restore:boolean){
  const {ui:u,origin:a}=s;
  guard(equal(quotas(u,name,'edit'),values)&&u.one('确定').attrs.enabled==='true','提交前限额或按钮发生变化');
  await u.tap('确定','调整限额',1350);
  await u.until(()=>u.has('输入钱包支付密码')||u.has('继续'),'限额确认结果不明确，禁止重复提交',5);
  if(u.has('继续')){
    guard(!restore&&u.nodes.some(n=>n.label.includes('限额')&&/降|低|调整/.test(n.label)),'未核实调低提示');
    await u.tap('继续','继续',1300);
  }
  await u.wait('输入钱包支付密码','~当前输入0位');
  const subject=u.nodes.filter(n=>n.label.includes('浙商银行钱包')&&n.label.endsWith('支付密码'));
  guard(u.focus.endsWith('H5Activity')&&subject.length===1&&subject[0].label.replace(/\D/g,'')===a.fields.phone.slice(-4)
    &&a.fields.payPwd===loadConventions().payPwd&&s.journal.started,'验证业务、机构或号码不符，未输入支付密码');
  if(!restore)s.changed=true;
  // 提额入口的安全键盘可能晚于标题出现。仅录入一次，末位前核对位数和本次钱包。
  const resume=s.id==='CASE-027'&&restore&&name==='转钱包'&&values[0]===2;
  if(resume){
    const same=(count:number)=>u.focus.endsWith('H5Activity')&&u.has('输入钱包支付密码',subject[0].label,'~当前输入'+count+'位')&&
      !u.nodes.some(n=>/加载中|错误|重试|剩余.*次|锁定/.test(n.label));
    await u.refresh(1550);guard(same(0),'调额验密页未稳定，未输入');
    await u.keys('pwd',a.fields.payPwd.slice(0,5));await u.refresh(680);
    guard(same(5),'调额验密输入进度不符，未提交');
    await u.keys('pwd',a.fields.payPwd.slice(5));
  }else await u.keys('pwd',a.fields.payPwd);
  await u.refresh(1950);
  // 从超限入口调额时，保存后也可能直接回到原转账草稿。
  await u.until(()=>u.has('限额设置成功','完成')||resume&&u.focus.endsWith('TransferEnterAmountActivity')&&
    u.has('收款钱包','立即转钱','#transfer_item_money_editable_amount_et'),'保存结果未确认，不重复验密',6);
  if(resume)return;
  s.evidence=(restore?'恢复':'下调')+'成功，预期单笔 / 日 / 年为 '+show(values)+'。随后重新进入限额页核对。';
}
async function backToTab(s:Session,name:string){
  const u=s.ui;
  if(u.has('限额设置成功','完成'))await u.tap('完成','限额设置成功',1550);
  await u.until(()=>u.has('更多功能')||u.has(picker)||onQuotaTab(u)||u.has('#ll_pay_and_collect'),
    '保存后未回到限额或钱包页');
  if(onQuotaTab(u)){
    const outside=()=>u.has('更多功能','钱包限额','#main_back_iv_top_logo','~钱包编号')||u.has(picker)||u.has('#ll_pay_and_collect');
    await u.until(()=>outside()||u.all('返回').length===1&&onQuotaTab(u)&&u.has('钱包限额'),'未读到唯一的限额页返回按钮',4);
    if(!outside())await u.tap('返回','钱包限额',1650);
    // 卡背入口保存后返回按钮偶尔无响应。只在同一信息页重试导航，不重复保存或验密。
    if(!outside()){
      await u.refresh(1300);
      if(!outside()&&onQuotaTab(u)&&u.has('钱包限额','返回')&&!u.has('编辑金额')&&!u.has('输入钱包支付密码'))
        await u.back('钱包限额');
    }
    await u.until(outside,'未离开限额信息页，不能判定重进成功',5);
  }
  await openQuotaTab(s,name);
}
async function exitTab(s:Session) {
  const u=s.ui;
  if(u.has('钱包限额','返回')&&onQuotaTab(u))await u.tap('返回','钱包限额',1250);
  if(viaSettings(s.id)&&u.has(picker))await leavePay(s);
  if(u.has('更多功能','#main_back_bottom_tv_return_front'))await u.front();
  u.expectHome(s.origin,s.expectedEnd??s.originBalance);
}

// 仅从已拦截的转账草稿进入。成功后还要在原页重新核对收款人、余额和金额。
export async function raiseForTransfer(s:Session,prompt:string) {
  const u=s.ui,name='转钱包';
  guard(s.id==='CASE-027'&&s.changed&&s.journal.started&&u.focus.endsWith('TransferEnterAmountActivity')&&
    u.has('调整限额',prompt)&&prompt.includes('超出支付限额'),'未确认本次超限调额入口');
  await u.tap('调整限额',prompt,1750);
  await u.until(()=>u.has('调整转钱包限额')||u.has('调整限额','转钱包单笔限额','编辑金额')||
    u.has('钱包限额','消费','转钱包'),'未进入同钱包的调额页',5);
  if(u.has('钱包限额','转钱包')&&!u.has('调整转钱包限额')&&!u.has('编辑金额'))await u.tap(name,'钱包限额',1250);
  if(u.has('调整转钱包限额')&&!u.has('编辑金额')){
    const current=quotas(u,name,'info');
    guard(current[0]===1&&current[1]===7000&&[80000,90000].includes(current[2]),'调额入口与本条设置不一致');
    await u.tap('调整转钱包限额','~转钱包单笔限额',1400);
  }
  await u.wait('调整限额','转钱包单笔限额','编辑金额');
  const low=quotas(u,name,'edit');
  guard(low[0]===1&&low[1]===7000&&[80000,90000].includes(low[2]),'单笔限额不符');
  await exactFirst(u,name,transfer,low,2);
  await submit(s,name,[2,low[1],low[2]],true);
  if(u.has('限额设置成功','完成')){
    s.captureCheckpoint('从超限提示上调单笔至 2 元成功');
    await u.tap('完成','限额设置成功',1550);
  }
  await u.until(()=>onQuotaTab(u)||u.focus.endsWith('TransferEnterAmountActivity'),'调额完成后未回到限额页或原转账页',5);
  if(onQuotaTab(u)){
    if(!u.has('调整转钱包限额'))await u.tap(name,'钱包限额',1250);
    check(equal(quotas(u,name,'info'),[2,low[1],low[2]]),'单笔限额上调后回读不一致');
    await u.back('钱包限额');
  }
  await u.wait('收款钱包','立即转钱','#transfer_item_money_editable_amount_et');
}

export async function runQuota(s:Session,pay?:()=>Promise<void>) {
  const {ui:u}=s;
  const expense=s.id==='CASE-060'||s.id==='CASE-021',name=expense?'消费':'转钱包';
  const original=expense?spending:transfer;
  const target:Quota=[pay||s.id==='CASE-060'?1:expense?5000:1000,7000,90000];
  let readback=false;
  try{
    await s.stage('baseline',async()=>{
      await openQuotaTab(s,name);
      const values=quotas(u,name,'info');
      guard(equal(values,original),'原额度非本机已验证的上限组合，未改变设置');
      s.evidence='初始单笔 / 日 / 年为 '+show(values)+'。';
    });
    await s.stage('edit',async()=>{
      await edit(u,name,original,target,false);
      s.evidence='提交前回读单笔 / 日 / 年 '+show(target)+'。';
    });
    await s.stage('apply',async()=>{
      s.journal.begin(s.runId,s.id,expense?'QSPEND':'QTRANS');
      await submit(s,name,target,false);
    });
    await s.stage('readback',async()=>{
      await backToTab(s,name);
      check(equal(quotas(u,name,'info'),target),'重进后的限额设置与调低目标不同');
      readback=true;
      s.evidence='重进后单笔 / 日 / 年为 '+show(target)+'。';
    });
    if(pay){await exitTab(s);await pay();}
  }finally{
    if(s.changed){
      await s.stage('restore',async()=>{
        u.read();
        guard(!u.has('输入钱包支付密码'),'验密结果未明确，保留现场');
        if(pay&&readback&&u.has('#ll_pay_and_collect'))await openQuotaTab(s,name);
        if(!readback)await backToTab(s,name);
        const actual=quotas(u,name,'info');
        if(s.id==='CASE-027'&&actual[0]===2)target[0]=2;
        if(equal(actual,original)){
          s.evidence='当前已经是原始基线，未重复保存。';return;
        }
        guard(equal(actual,target),'当前三项与本次临时值不符，保留现场核查');
        await edit(u,name,original,target,true);
        await submit(s,name,original,true);
      });
      await s.stage(pay?'restored':'verify',async()=>{
        await backToTab(s,name);
        check(equal(quotas(u,name,'info'),original),'限额未恢复为原始值');
        s.captureCheckpoint('重进后已恢复的'+name+'单笔、日累计和年累计限额');
        await exitTab(s);
        s.changed=false;
        s.evidence='复核单笔 / 日 / 年 '+show(original)+(pay?'，原钱包及余额符合本次结果。':'，原钱包及余额不变。没有发起交易。');
      });
    } else if(!s.journal.started){
      if(u.has('调整限额','关闭'))await u.tap('关闭','调整限额');
      if(onQuotaTab(u)||u.has(picker))await exitTab(s);
    }
  }
}
