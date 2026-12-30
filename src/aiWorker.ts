import {existsSync} from 'node:fs';
import {jobById,persistCandidate,saveJob} from './aiJobs.ts';
import {compile,DeskError,requireDesk} from './aiPlan.ts';
import {BatchError,withDevice} from './batch.ts';
import {deviceList} from './device.ts';
import {SitDevice,SitStop,cents} from './sitDevice.ts';
import {sitApp,pendingRestore} from './sitPlan.ts';
import {runPlannedReplay} from './replayRun.ts';
import {sampleId} from './team.ts';

process.once('message',async (id:string)=>{
  const job=jobById(id);
  try{
    const devices=deviceList().devices.filter(d=>d.state==='device');
    requireDesk(devices.length===1,'请连接唯一登记的 SIT 手机，并将浙商银行钱包正面置于前台。');
    const serial=devices[0].serial;
    const result=await withDevice(serial,async()=>{
      requireDesk(!existsSync(pendingRestore()),'存在未恢复的 SIT 任务，请先处理。');
      const {plan,hash,preview}=compile(job.recipe);
      requireDesk(hash===job.hash&&preview.knowledge.version===job.version,'计划已变化，请重新质检。');
      const u=new SitDevice(serial);
      u.verify();
      const actor=u.uniqueWallet(),balance=u.balance();
      requireDesk(!job.recipe.sample||job.recipe.sample===sampleId(actor.id),'当前登录钱包与团队样本不符，请核对数据代号。');
      requireDesk(job.recipe.level==='不限'||actor.fields.walletLevel===job.recipe.level,'登录钱包等级不符，请核对用例条件。');
      if(actor.fields.balance)requireDesk(cents(actor.fields.balance)===balance,'当前余额与登记不一致，请先核实数据。');
      return await runPlannedReplay(sitApp,job.caseId,serial,plan,{
        knowledge:preview.knowledge,noInput:true,sediment:false,screenshotsOnly:true,
        onStep(runId,index,intent){job.runId=runId;job.step=index+1;job.feedback=intent;saveJob(job);},
        verifyEnd:async()=>{await u.refresh(200);u.expectHome(actor,balance);}
      });
    });
    job.runId=result.runId;
    job.status=result.ok?'pass':result.blocked?'blocked':'fail';
    const prefix=job.step?'第 '+job.step+' 步 · ':'';
    if(result.ok){
      try{
        persistCandidate(job);
        job.feedback='所列断言通过，已回到原钱包并核对余额。候选已保存，仍需复核业务范围和连续回归。';
      }catch{job.feedback='执行通过，候选保存失败，请检查步骤证据、资产版本及目录权限。';}
    }else if(result.failureKind==='assertion'){
      const missing=result.steps.flatMap(s=>s.assertions||[]).find(a=>!a.ok);
      job.feedback=prefix+'未满足预期 '+(missing?.fact||'')+'。请比对步骤图和预期文字，核对样本是否符合筛选条件，调整后再试。';
    }else if(result.failureKind==='environment'||result.failureKind==='device'){
      job.feedback=prefix+'环境或原钱包未能确认，请核对前台页面、登录状态与原余额后再试。';
    }else job.feedback=prefix+'页面路径或前置条件不匹配，请核对步骤图，回到钱包首页后拆为单个检查再试。';
  }catch(e){
    job.status='blocked';
    job.feedback=(e instanceof BatchError||e instanceof SitStop||e instanceof DeskError)?e.message:'运行中断，请检查设备、团队占用和报告目录。';
  }finally{
    saveJob(job);
    if(process.connected)process.disconnect?.();
  }
});
