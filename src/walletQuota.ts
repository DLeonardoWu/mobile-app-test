import {payEntry,leavePay,picker} from './paySettings.ts';
import {viaSettings} from './sitPlan.ts';
import type { Session } from './sitRun.ts';
import { SitDevice, guard, check, walletMatches } from './sitDevice.ts';
import { loadConventions } from './data.ts';

type Quota=[number,number,number];
const spending:Quota=[20000,20000,500000];
const transfer:Quota=[5000,20000,500000];
export function lowerOnly(before:Quota,after:Quota) {
  return after.every((v,i)=>Number.isSafeInteger(v)&&v>0&&v<before[i]&&(!i||v>=after[i-1]));
}
const equal=(a:Quota,b:Quota)=>a.every((n,i)=>n===b[i]);
const show=(q:Quota)=>q.join(' / ')+' 元';
export async function openQuotaTab(s:Session,name:string,settings=viaSettings(s.id)) {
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
  await u.until(()=>u.has('钱包限额','消费','转钱包')&&onQuotaTab(u),'未找到消费或转钱包限额页签',5);
  if(!u.has('调整'+name+'限额'))await u.tap(name,'钱包限额');
  await u.wait('~'+name+'单笔限额','调整'+name+'限额');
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
      const m=row.label.slice(t.length).match(/^ ([\d,]+)元,(\s*剩余可用 [\d,.]+元)?$/);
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
  await u.keys('pwd',a.fields.payPwd);await u.refresh(1950);
  await u.until(()=>u.has('限额设置成功','完成'),'保存结果未确认，不重复验密',6);
  s.evidence=(restore?'恢复':'下调')+'成功，预期单笔 / 日 / 年为 '+show(values)+'。随后重新进入限额页核对。';
}
async function backToTab(s:Session,name:string){
  const u=s.ui;
  if(u.has('限额设置成功','完成'))await u.tap('完成','限额设置成功',1550);
  await u.until(()=>u.has('更多功能')||u.has(picker)||onQuotaTab(u)||u.has('#ll_pay_and_collect'),
    '保存后未回到限额或钱包页');
  if(u.has('调整消费限额')||u.has('调整转钱包限额'))await u.tap('返回','钱包限额',1200);
  await openQuotaTab(s,name);
}
async function exitTab(s:Session) {
  const u=s.ui;
  if(u.has('钱包限额','返回')&&onQuotaTab(u))await u.tap('返回','钱包限额',1250);
  if(viaSettings(s.id)&&u.has(picker))await leavePay(s);
  if(u.has('更多功能','#main_back_bottom_tv_return_front'))await u.front();
  u.expectHome(s.origin,s.originBalance);
}

export async function runQuota(s:Session) {
  const {ui:u}=s;
  const expense=s.id==='CASE-060'||s.id==='CASE-021',name=expense?'消费':'转钱包';
  const original=expense?spending:transfer;
  const target:Quota=[expense?5000:1000,7000,90000];
  let readback=false;
  try{
    await s.stage('baseline',async()=>{
      await openQuotaTab(s,name);
      const values=quotas(u,name,'info');
      guard(equal(values,original),'原额度非本机已验证的上限组合，未改变设置');
      s.evidence='初始单笔 / 日 / 年为 '+show(values)+'。';
    });
    await s.stage('edit',()=>edit(u,name,original,target,false));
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
  }finally{
    if(s.changed){
      await s.stage('restore',async()=>{
        u.read();
        guard(!u.has('输入钱包支付密码'),'验密结果未明确，保留现场');
        if(!readback)await backToTab(s,name);
        const actual=quotas(u,name,'info');
        if(equal(actual,original)){
          s.evidence='当前已经是原始基线，未重复保存。';return;
        }
        guard(equal(actual,target),'当前三项与本次临时值不符，保留现场核查');
        await edit(u,name,original,target,true);
        await submit(s,name,original,true);
      });
      await s.stage('verify',async()=>{
        await backToTab(s,name);
        check(equal(quotas(u,name,'info'),original),'限额未恢复为原始值');
        await exitTab(s);
        s.changed=false;
        s.evidence='复核单笔 / 日 / 年 '+show(original)+'，原钱包及余额不变。没有发起交易。';
      });
    } else if(!s.journal.started){
      if(u.has('调整限额','关闭'))await u.tap('关闭','调整限额');
      if(onQuotaTab(u)||u.has(picker))await exitTab(s);
    }
  }
}
