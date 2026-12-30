// B02 只读协议。限定单张浙商储蓄卡、未开户两种登记样本，不同意协议，不导入、不开户。
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {deviceList} from '../src/device.ts';
import {listData} from '../src/data.ts';
import {withDevice} from '../src/batch.ts';
import {RestoreJournal} from '../src/sitRun.ts';
import {SitDevice,SitStop,guard,cents,masked} from '../src/sitDevice.ts';
import {runPlannedReplay} from '../src/replayRun.ts';
import {sitApp,pendingRestore} from '../src/sitPlan.ts';
import {planReplay} from '../src/replay.ts';
import {checkReplay} from '../src/preflight.ts';
import {sampleFor} from '../src/team.ts';

// 流程可在管理台修改。切号前逐个核对点击对象与顺序，不允许附加提交步骤。
const button=text=>({text,className:'android.widget.Button'});
const byId=id=>({id:sitApp+':id/'+id});
const clicks={
  'CASE-010':[
    byId('nav_my_item'),{text:'开通/添加钱包'},{textContains:'全部运营机构',className:'android.widget.Button'},
    button('浙商银行'),button('浙商银行数字人民币钱包个人信息保护政策'),button('浙商银行数字人民币钱包用户服务协议'),
    button('取消'),{...button('返回'),index:1},button('返回'),byId('nav_home_item')
  ],
  'CASE-053':[
    byId('main_front_iv_top_org_bg'),{text:'银行卡管理'},{textContains:'浙商银行,储蓄卡,',className:'android.widget.Button'},
    button('浙商银行数字人民币钱包绑定银行卡服务协议'),button('浙商银行绑定银行卡兑换数字人民币业务服务协议'),
    button('返回'),button('返回'),byId('main_back_bottom_tv_return_front')
  ]
};
function readOnlyPlan(id,plan){
  if(!plan.steps.every(s=>s.actions?.length&&!s.input&&!s.action&&s.actions.every(a=>
    a.type==='wait'||['back','swipe','scrollUntil','tap'].includes(a.type)&&a.guard)))return false;
  const targets=plan.steps.flatMap(s=>s.actions.filter(a=>a.type==='tap').map(a=>a.target));
  return isDeepStrictEqual(targets,clicks[id]);
}

async function emptyAccount(u,a){
  guard(u.has('#cl_main_no_wallet','#nav_my_item')&&!u.has('~钱包编号')&&!u.has('#ll_pay_and_collect'),
    '未确认无钱包首页，不继续操作');
  await u.tap('#nav_my_item','#cl_main_no_wallet');
  await u.wait('软钱包','#tv_me_phone','#tv_me_wallet_num');
  guard(u.one('#tv_me_phone').label===masked(a.fields.phone)&&u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='0',
    '无钱包样本登录号或钱包总数变化');
}

async function main(){
  if(process.argv[2]==='--check'){
    for(const id of Object.keys(clicks)){
      const plan=planReplay(sitApp,id);
      guard(plan.ok&&readOnlyPlan(id,plan),id+' 点击路径发生变化');
      console.log(id,'只读路径检查通过');
    }
    return;
  }
  const ids=process.argv.slice(3);
  guard(process.argv[2]==='--switch-and-restore'&&ids.length&&new Set(ids).size===ids.length&&
    ids.every(id=>['CASE-010','CASE-053'].includes(id)),'仅允许 --switch-and-restore CASE-053 和/或 CASE-010');
  const devices=deviceList().devices;
  guard(devices.length===1&&devices[0].state==='device','需要唯一在线设备');
  const serial=devices[0].serial;
  await withDevice(serial,async()=>{
    guard(!existsSync(pendingRestore()),'尚有未恢复的 SIT 任务');
    const u=new SitDevice(serial);
    u.verify();
    const origin=u.uniqueWallet(),balance=cents(origin.fields.balance);
    u.expectHome(origin,balance);u.loginReady(origin);
    const targets=ids.map(id=>{
      const plan=planReplay(sitApp,id);
      guard(plan.ok&&!checkReplay(plan,{serial,noInput:true}).errors.length&&readOnlyPlan(id,plan),
        id+' 只读动作预检未通过');
      const empty=id==='CASE-010';
      const candidates=empty?listData({app:sitApp,kind:'account',env:'sit'}).filter(a=>
        a.id==='sit-round11-01'&&a.app===sitApp&&a.env==='sit'&&a.verified&&!a.skip&&a.fields.walletState==='未开通'&&
        !a.fields.walletId&&!a.fields.bank&&/^1\d{10}$/.test(a.fields.phone)):
        u.accounts.filter(a=>sampleFor(a)==='SIT-344C8697C34C'&&a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='1');
      guard(candidates.length===1&&candidates[0]!==origin,'请从原钱包首页启动，需唯一的协议样本');
      const a=candidates[0];
      if(empty)u.accounts.push(a);
      u.loginReady(a);
      return {id,empty,a,plan};
    });
    const journal=new RestoreJournal(pendingRestore());
    journal.accountRef=origin.id;
    journal.begin(randomUUID(),'B02-READONLY','SWITCH');
    let current,baseline;
    try{
      await u.logout(origin);
      for(const {id,empty,a,plan} of targets){
        current=undefined;baseline=undefined;
        await u.login(a,empty?'empty':'active');
        current=a;
        if(empty){
          await emptyAccount(u,a);
          await u.tap('#nav_home_item','软钱包');await u.wait('#cl_main_no_wallet');
        }else{
          baseline=u.balance();u.expectHome(a,baseline);
        }
        console.log(id,'已核实目标账号');
        const r=await runPlannedReplay(sitApp,id,serial,plan,{capture:true,screenshotsOnly:true,sediment:false,noInput:true});
        console.log(id,r.ok?'pass':r.blocked?'blocked':'fail',r.runId,r.message?.slice(0,125)||'');
        if(!r.ok)process.exitCode=1;
        await u.refresh(300);
        if(empty){
          await emptyAccount(u,a);await u.logoutFromMy(a);
        }else{
          u.expectHome(a,baseline);await u.logout(a);
        }
        current=undefined;
      }
    }finally{
      await u.refresh(250);
      if(current&&u.has('#ll_pay_and_collect')&&baseline!==undefined){
        u.expectHome(current,baseline);await u.logout(current);
      }
      if(u.focus.endsWith('PreLoginActivity'))await u.login(origin);
      u.expectHome(origin,balance);journal.clear();
      console.log('已确认原钱包、余额和登录状态');
    }
  });
}
main().catch(e=>{
  console.error(e instanceof SitStop?e.message:'协议核查中断，需检查现场');
  if(existsSync(pendingRestore()))console.error('保留恢复记录，请先核实设备，禁止重试');
  process.exitCode=1;
});
