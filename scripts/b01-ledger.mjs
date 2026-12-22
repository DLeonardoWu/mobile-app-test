// 仅限 087/088 的受控 SIT 历史查询。需要操作者显式选择临时切换。
// 不进入收付款操作，不写资金台账，恢复失败时保留原有的 SIT 恢复标记。
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {deviceList} from '../src/device.ts';
import {withDevice} from '../src/batch.ts';
import {RestoreJournal} from '../src/sitRun.ts';
import {SitDevice,SitStop,guard,cents} from '../src/sitDevice.ts';
import {runReplay} from '../src/replayRun.ts';
import {reportsDir} from '../src/record.ts';
import {sitApp,pendingRestore} from '../src/sitPlan.ts';
import {settledBook} from '../src/transactionBook.ts';
import {planReplay} from '../src/replay.ts';
import {checkReplay} from '../src/preflight.ts';

async function toHome(u){
  try{u.read();}
  catch(e){
    if(!u.has('网络连接失败')||!u.focus.endsWith('H5Activity'))throw e;
    await u.back('网络连接失败');
  }
  if(u.has('当前状态','凭证号'))await u.back('当前状态');
  if(u.has('流水打印','筛选'))await u.back('流水打印');
  if(u.has('更多功能','#main_back_bottom_tv_return_front'))await u.front();
  if(u.has('#main_cv_qr_code','#title_left_ly'))await u.tap('#title_left_ly','#main_cv_qr_code');
}
async function main(){
  const ids=process.argv.slice(3);
  guard(process.argv[2]==='--switch-and-restore'&&ids.length&&new Set(ids).size===ids.length&&
    ids.every(id=>id==='CASE-087'||id==='CASE-088'),'参数需为 --switch-and-restore CASE-087 和/或 CASE-088');
  const devices=deviceList().devices;
  guard(devices.length===1&&devices[0].state==='device','需要唯一在线设备');
  const serial=devices[0].serial;
  await withDevice(serial,async()=>{
    guard(!existsSync(pendingRestore()),'尚有未恢复的 SIT 任务');
    settledBook();
    for(const id of ids)guard(!checkReplay(planReplay(sitApp,id),{serial,noInput:true}).errors.length,'预检未通过');
    const u=new SitDevice(serial);
    u.verify();
    const origin=u.uniqueWallet(),balance=u.balance();
    u.expectHome(origin,cents(origin.fields.balance));
    const people=u.accounts.filter(a=>a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='1'&&a.fields.cardNo);
    guard(people.length===1,'找不到台账唯一对应的一卡二类样本');
    const owner=people[0],registered=cents(owner.fields.balance);
    let targetBalance;
    u.loginReady(owner);u.loginReady(origin);
    const journal=new RestoreJournal(pendingRestore());
    const lease=randomUUID(),folder=join(reportsDir(),'b01');
    mkdirSync(folder,{recursive:true});
    const events=join(folder,'switch-'+lease+'.jsonl');
    const log=(event,fields={})=>writeFileSync(events,JSON.stringify({at:new Date().toISOString(),event,...fields})+'\n',{flag:'a',flush:true});
    log('origin-verified');
    if(origin!==owner){
      journal.accountRef=origin.id;
      journal.begin(lease,'B01-LEDGER','SWITCH');
    }
    try{
      if(origin!==owner){await u.logout(origin);await u.login(owner);}
      // 本入口只读，当前余额作为离开该账号时的恢复依据。列表必须能从
      // 台账末笔的登记余额逐笔推到当前余额，否则业务核验会停止。
      guard(u.uniqueWallet()===owner,'台账钱包身份不符');
      targetBalance=u.balance();
      u.expectHome(owner,targetBalance);
      log('target-verified',{registrationMatches:registered===targetBalance});
      for(const id of ids){
        const r=await runReplay(sitApp,id,serial,{screenshotsOnly:true,sediment:false,noInput:true,b01Switch:lease});
        const result=r.ok?'pass':r.blocked?'blocked':'fail';
        console.log(id,result,r.runId,r.message?.slice(0,120)||'');
        log('replay',{caseId:id,runId:r.runId,result});
        if(!r.ok)process.exitCode=1;
        await toHome(u);u.expectHome(owner,targetBalance);
      }
    }finally{
      await toHome(u);
      if(origin!==owner){
        if(u.focus.endsWith('PreLoginActivity'))await u.login(origin);
        else if(u.uniqueWallet()===owner){
          guard(targetBalance!==undefined,'未建立当前账号余额基线，保留恢复记录');
          u.expectHome(owner,targetBalance);
          await u.logout(owner);await u.login(origin);
        }
      }
      u.expectHome(origin,balance);
      log('origin-restored');
      journal.clear();
      console.log('已核对原登录钱包及原余额');
    }
  });
}
main().catch(e=>{
  console.error(e instanceof SitStop?e.message:'台账查询中止，检查预检与设备现场');
  if(existsSync(pendingRestore()))console.error('尚有恢复记录，禁止自动重试。');
  process.exitCode=1;
});
