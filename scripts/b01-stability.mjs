// 先冻结本期名单、资产版本和五轮顺序，再开始首轮。只支持当前登录钱包的 B01 只读项。
// 两个时段之间至少跨过一个完整的半小时时间差，时段不足不会标记达标。
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {deviceList} from '../src/device.ts';
import {runBatch} from '../src/batch.ts';
import {SitDevice,guard,cents} from '../src/sitDevice.ts';
import {pendingRestore,sitApp,sitVersion} from '../src/sitPlan.ts';
import {sampleId} from '../src/team.ts';
import {reportsDir,loadRun} from '../src/record.ts';
import {listRuns} from '../src/caseReports.ts';
import {planReplay} from '../src/replay.ts';
import {checkReplay} from '../src/preflight.ts';
const ids=process.argv.slice(3);
guard(process.argv[2]==='--run'&&ids.length&&new Set(ids).size===ids.length&&
  ids.every(id=>/^CASE-0(79|89|90|91|92|95)$/.test(id)),'须明确提供本轮已复核的只读脚本编号');
const devices=deviceList().devices;
guard(devices.length===1&&devices[0].state==='device','需要唯一的已登记设备');
const serial=devices[0].serial;
const version=()=>{
  const h=createHash('sha256');
  const assets='assets/apps/'+sitApp;
  const files=['b01','navigation','transactionAudit','transactionBook','fields','replayRun','sitDevice','routes','replay','preflight'].map(x=>'src/'+x+'.ts');
  files.push(assets+'/routes.yaml',...ids.flatMap(id=>['cases/'+id.toLowerCase()+'.case.yaml',assets+'/flows/'+id+'.yaml']));
  for(const f of files)h.update(f).update(readFileSync(f));
  return h.digest('hex');
};
const latest=listRuns().sort((a,b)=>b.time.localeCompare(a.time));
for(const id of ids){
  const r=latest.find(r=>r.caseId===id&&r.source==='replay');
  guard(r&&r.result==='pass'&&loadRun(r.runId).steps.some(s=>s.assertions?.some(a=>a.fact==='business_check'&&a.ok)),id+' 还没有通过新版业务核对');
  guard(!checkReplay(planReplay(sitApp,id),{serial,noInput:true}).errors.length,id+' 未通过预检');
}
const initial=new SitDevice(serial,true);
guard(!existsSync(pendingRestore()),'存在尚未恢复的 SIT 任务');
initial.verify();
const owner=initial.uniqueWallet();
guard(sampleId(owner.id)==='SIT-22602A870B28','请使用 B01 样本钱包');
initial.expectHome(owner,cents(owner.fields.balance));
const dir=join(reportsDir(),'b01');
mkdirSync(dir,{recursive:true});
const file=join(dir,'stability-'+Date.now()+'.json');
const rounds=Array.from({length:5},(_,i)=>ids.map(id=>({id,round:i+1,window:i<2?1:2,status:'pending'})));
const plan={ids,app:sitApp,appVersion:sitVersion,sample:sampleId(owner.id),version:version(),created:new Date().toISOString(),rounds};
const save=()=>{writeFileSync(file+'.tmp',JSON.stringify(plan,null,2),{flush:true});renameSync(file+'.tmp',file);};
save();
console.log('计划已冻结',file);
try{
  for(const r of rounds.flat()){
    guard(!existsSync(pendingRestore())&&plan.version===version(),'版本变化或出现恢复记录，停止本期验证');
    guard(!existsSync(file+'.stop'),'已按请求停止，保留所有记录');
    initial.verify();initial.expectHome(owner,cents(owner.fields.balance));
    r.started=new Date().toISOString();r.status='running';save();
    const b=await runBatch({app:sitApp,ids:[r.id],web:true,retries:0},serial);
    const x=b.items[0],detail=x.runId&&loadRun(x.runId);
    Object.assign(r,{batchId:b.batchId,runId:x.runId,status:x.status,finished:b.finishedAt,retries:x.retries});
    if(x.status==='pass'&&(!detail||detail.meta.result!=='pass'||!detail.steps.every(s=>s.status==='pass'&&s.assertions?.every(a=>a.ok))||
       !detail.steps.at(-1)?.assertions?.some(a=>a.fact==='business_check'&&a.ok&&a.value.includes('余额'))||x.retries||plan.version!==version()))r.status='unverified';
    save();
    console.log(r.round,r.id,r.status,r.runId,x.reason||'');
    if(r.status!=='pass'){
      // 失败只允许核实现场，无权修改结果、补跑或在未知状态下继续。
      initial.verify();initial.expectHome(owner,cents(owner.fields.balance));
      guard(!['cancelled','skipped','unverified'].includes(r.status),'本轮停止，保留所有记录');
    }
  }
}finally{
  plan.finished=new Date().toISOString();
  plan.stable=ids.filter(id=>{
    const attempts=rounds.flat().filter(r=>r.id===id);
    return attempts.length===5&&attempts.every(r=>r.status==='pass')&&new Set(attempts.map(r=>r.runId)).size===5&&
      Date.parse(attempts[4].started)-Date.parse(attempts[0].started)>=30*60000;
  });
  save();
  console.log('本期稳定通过',plan.stable);
}
