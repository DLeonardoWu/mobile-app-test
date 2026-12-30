// 面板只回读首页，不接收账号、余额或操作指令。只支持独立用例的纯登录切换。
import {existsSync, readFileSync, renameSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {dataFilePath, listData} from './data.ts';
import {livePlan} from './b04Plan.ts';
import {independentCase} from './independentPlan.ts';
import {startRun,addStep,finishRun,loadRun, runDir} from './record.ts';
import {stepImage} from './replayRun.ts';
import {isSessionCase, realLossRecord, pendingRestore, sitApp} from './sitPlan.ts';
import {cents, guard, SitDevice, SitStop} from './sitDevice.ts';

function readPending() {
  const raw=readFileSync(pendingRestore(),'utf8');
  const {id,runId,time,baseline,originRef,releaseRun}=JSON.parse(raw);
  guard(typeof id==='string' && (isSessionCase(id)||/^CASE-\d{3}(?:-[A-Z0-9]+)?$/.test(id)) &&
    typeof runId==='string' && /^run-\d+-\d+-\d+$/.test(runId) &&
    typeof time==='string' && Number.isFinite(Date.parse(time)), '恢复记录无法识别，请核对本机原始记录。');
  const run=loadRun(runId);
  guard(run?.meta.runId===runId && run.meta.caseId===id && run.meta.app===sitApp && run.meta.source==='replay',
    '恢复记录与原始报告不匹配，请先核实记录。');
  const actor=independentCase(id)?.actor;
  // 部分流程即使写着 SWITCH，也可能已经改名、挂失或更改设置。
  const onlySwitch=isSessionCase(id)?baseline==='LOGIN':baseline==='SWITCH' && !!actor && actor!=='current' &&
    !livePlan(id);
  const {meta,steps}=run;
  const home=steps[0];
  const problem=!onlySwitch ? '此任务涉及专项恢复，请按原报告核实业务状态，不能仅凭钱包首页解除。'
    : meta.result==='running' ? '原任务仍在执行，请等待结束。'
    : !['fail','blocked'].includes(meta.result) || !meta.finishedAt ||
      !(Date.parse(meta.startedAt)<=Date.parse(time) && Date.parse(time)<=Date.parse(meta.finishedAt)) ||
      home?.status!=='pass' || !home.assertions?.some(a=>a.fact==='sit_check' && a.ok) ||
      !steps.some(s=>s.name==='恢复测试前登录状态' && s.status!=='pass')
      ? '原始报告缺少起始钱包或恢复失败证据，请人工核实。' : '';
  return {raw,id,runId,time,originRef,releaseRun,problem,startedAt:meta.startedAt};
}

function original(record:ReturnType<typeof readPending>) {
  guard(!record.problem,record.problem);
  // 旧 SWITCH 记录仅存账号引用。初始化时已核对登记余额，登记表变更后不能用新值替代旧基线。
  guard(statSync(dataFilePath()).mtimeMs<=Date.parse(record.startedAt),'测试数据在执行后有改动，请先人工核实原钱包和余额基线。');
  const matches=listData({app:sitApp,kind:'account',env:'sit'}).filter(a=>a.id===record.originRef);
  const a=matches[0];
  guard(matches.length===1 && a.verified && !a.skip && a.app===sitApp && a.fields.bank==='浙商银行' &&
    /^\d{16}$/.test(a.fields.walletId) && ['二类','四类'].includes(a.fields.walletLevel) && !!a.fields.balance,
    '原钱包登记或余额基线不完整，无法自动核对。');
  return {ref:a.id, tail:a.fields.walletId.slice(-4),level:a.fields.walletLevel,amount:cents(a.fields.balance)};
}

function pendingRelease(r:ReturnType<typeof readPending>){
  if(!r.releaseRun||!/^run-\d+-\d+-\d+$/.test(r.releaseRun)||realLossRecord(r.releaseRun)!==r.runId)return false;
  const run=loadRun(r.releaseRun);
  return !!run&&run.meta.caseId==='CASE-068'&&run.meta.app===sitApp&&run.meta.source==='replay'&&
    ['fail','blocked'].includes(run.meta.result)&&run.steps[0]?.status==='pass'&&run.steps[1]?.status==='pass';
}
export function restoreStatus() {
  if(!existsSync(pendingRestore()))return {pending:false};
  try {
    const record=readPending();
    if(pendingRelease(record))return {pending:true,id:'CASE-068',runId:record.releaseRun,time:record.time,
      release:true,prompt:'实名钱包 6848 待确认解挂。请本人在真机完成核身，回到该钱包正面首页并显示余额，再核对软钱包列表。原报告保留，不会再次发起挂失或解挂。'};
    if(realLossRecord())return {pending:true,id:'CASE-066',runId:record.runId,time:record.time,
      problem:'请保留挂失列表，单独执行 CASE-068。其他真机回归已暂停。'};
    const status={pending:true,id:record.id,runId:record.runId,time:record.time};
    try {
      const {tail,level}=original(record);
      return {...status,tail,level};
    } catch(e) {
      return {...status,problem:e instanceof SitStop?e.message:'无法读取原钱包登记，请核实测试数据。'};
    }
  } catch {
    return {pending:true,problem:'恢复记录与原始报告无法核实，请检查本机 sit-restore.json 和对应报告。'};
  }
}

// 调用方持有与回归相同的设备锁。归档保留原记录，不改动失败报告或生成新回放。
export async function confirmRestore(runId:string, serial:string) {
  guard(existsSync(pendingRestore()),'该恢复记录已处理，请刷新页面。');
  const record=readPending();
  if(pendingRelease(record)){
    guard(runId===record.releaseRun,'待解挂记录已变化');
    return confirmRelease(record,serial);
  }
  guard(record.runId===runId,'待恢复任务已变化，请刷新后重新核对。');
  const expected=original(record);
  const u=new SitDevice(serial,true);
  u.verify();
  guard(u.focus.endsWith('MainActivity'),'请打开数字人民币 SIT，停在原浙商银行钱包正面首页。');
  const wallet=u.uniqueWallet();
  guard(wallet.id===expected.ref && wallet.fields.walletId.endsWith(expected.tail) && wallet.fields.walletLevel===expected.level,
    '当前钱包与原钱包不符。请手动切回原账号，展示原钱包及余额后再核对。');
  u.expectHome(wallet,expected.amount);
  guard(readFileSync(pendingRestore(),'utf8')===record.raw,'核对期间恢复记录已变化，请刷新页面。');
  original(record);
  renameSync(pendingRestore(),join(runDir(runId),'sit-restore-confirmed-'+Date.now()+'.json'));
}

async function confirmRelease(record:ReturnType<typeof readPending>,serial:string){
  const u=new SitDevice(serial,true);
  u.verify();
  guard(u.focus.endsWith('MainActivity'),'请先由本人完成核身并回到钱包正面首页');
  const a=u.uniqueWallet(),w=a.fields.walletId;
  guard(a.id===record.originRef&&a.id==='sit-yujianping'&&w.endsWith('6848')&&a.fields.walletLevel==='二类'&&
    u.has('浙商银行钱包','实名钱包')&&statSync(dataFilePath()).mtimeMs<=Date.parse(record.startedAt),
    '原实名钱包、数据版本或当前登录不一致');
  const balance=cents(a.fields.balance);
  u.expectHome(a,balance);
  const supplement=startRun('实名钱包解挂后现场复查',sitApp,'CASE-068','manual');
  try{
    await u.my(a);
    await u.tap('#cl_me_wallet_manager','软钱包',1500);await u.wait('#tv_overall_content','已在首页展示');
    guard(u.focus.endsWith('WalletOverallActivity')&&u.one('#tv_overall_content').label.replace(/\s/g,'')===
      '浙商银行'+w.slice(0,4)+'****'+w.slice(-4)&&u.one('#tv_overall_nick').label==='浙商银行钱包'&&!u.has('已挂失')&&
      !u.has('未在首页展示'),'未确认唯一软钱包恢复展示，保留恢复记录');
    const list=stepImage(u.ctx,sitApp,true,u.focus);
    addStep(supplement,'重进软钱包列表，核实展示分组及已解除挂失','pass',list.png,
      '本人核身后现场复查，对应 '+record.releaseRun+'，不计作独立自动通过。',{shotReason:list.reason});
    await u.tap('#iv_overall_back','已在首页展示');await u.wait('#nav_home_item','软钱包');await u.fromMy();
    u.expectHome(a,balance);
    const home=stepImage(u.ctx,sitApp,true,u.focus);
    addStep(supplement,'重返原实名钱包首页并核实余额','pass',home.png,'原钱包编号和余额未变。',{shotReason:home.reason});
    guard(readFileSync(pendingRestore(),'utf8')===record.raw&&pendingRelease(record),'核对期间恢复记录变化，未归档');
  }catch(e){
    finishRun(supplement,'blocked','未完成现场复查，恢复记录保留');throw e;
  }
  finishRun(supplement,'pass');
  renameSync(pendingRestore(),join(runDir(supplement),'sit-restore-confirmed-'+Date.now()+'.json'));
}
