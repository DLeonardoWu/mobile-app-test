// 受控 SIT 历史查询。--dedicated 只选第六批专用钱包，绝不回退到共享钱包。
// 不进入收付款操作，不写资金台账，恢复失败时保留原有的 SIT 恢复标记。
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {deviceList} from '../src/device.ts';
import {withDevice} from '../src/batch.ts';
import {RestoreJournal} from '../src/sitRun.ts';
import {SitDevice,SitStop,guard,cents} from '../src/sitDevice.ts';
import {runReplay} from '../src/replayRun.ts';
import {loadRun,reportsDir,runDir} from '../src/record.ts';
import {shotSummary} from '../src/shotEvidence.ts';
import {sitApp,pendingRestore} from '../src/sitPlan.ts';
import {dedicatedBook,dedicatedWallets,settledBook} from '../src/transactionBook.ts';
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
  const dedicated=process.argv[3]==='--dedicated';
  const ids=process.argv.slice(dedicated?4:3);
  guard(process.argv[2]==='--switch-and-restore'&&ids.length&&new Set(ids).size===ids.length&&
    ids.every(id=>id==='CASE-087'||id==='CASE-088'||(dedicated&&id==='CASE-089')),
    '参数需为 --switch-and-restore [--dedicated] CASE-087 CASE-088，专用钱包另支持 CASE-089');
  const devices=deviceList().devices;
  guard(devices.length===1&&devices[0].state==='device','需要唯一在线设备');
  const serial=devices[0].serial;
  await withDevice(serial,async()=>{
    guard(!existsSync(pendingRestore()),'尚有未恢复的 SIT 任务');
    const book=settledBook();
    if(dedicated)dedicatedBook(book);
    for(const id of ids)guard(!checkReplay(planReplay(sitApp,id),{serial,noInput:true}).errors.length,'预检未通过');
    const u=new SitDevice(serial);
    u.verify();
    const origin=u.uniqueWallet(),balance=u.balance();
    const people=dedicated?[dedicatedWallets(u.accounts).owner]:
      u.accounts.filter(a=>a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='1'&&a.fields.cardNo);
    guard(people.length===1,'找不到唯一对应的台账样本');
    const owner=people[0],registered=dedicated?0:cents(owner.fields.balance);
    u.expectHome(origin,origin===owner?registered:cents(origin.fields.balance));
    let targetBalance;
    u.loginReady(owner);u.loginReady(origin);
    const journal=new RestoreJournal(pendingRestore());
    const lease=randomUUID(),folder=join(reportsDir(),'b01');
    mkdirSync(folder,{recursive:true});
    const events=join(folder,'switch-'+lease+'.jsonl');
    const log=(event,fields={})=>writeFileSync(events,JSON.stringify({at:new Date().toISOString(),event,...fields})+'\n',{flag:'a',flush:true});
    log('origin-verified',{sample:dedicated?'round6':'historical'});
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
      guard(!dedicated||targetBalance===0,'专用钱包已偏离零余额基线，未执行用例');
      for(const id of ids){
        const r=await runReplay(sitApp,id,serial,{capture:true,screenshotsOnly:true,sediment:false,noInput:true,b01Switch:lease});
        const result=r.ok?'pass':r.blocked?'blocked':'fail';
        const shots=r.runId?shotSummary(runDir(r.runId),loadRun(r.runId)?.steps??[],id==='CASE-087'?4:3):undefined;
        console.log(id,result,r.runId,shots?'截图 '+shots.shots+'/'+shots.steps:'无报告',r.message?.slice(0,120)||'');
        log('replay',{caseId:id,runId:r.runId,result,shots});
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
