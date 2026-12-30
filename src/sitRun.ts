import {scanTrial} from './b12Plan.ts';
import {runCollection} from './scanTransfer.ts';
import {openCollection,restoreVoice,leaveCollection} from './scenarioCollect.ts';
import {posCents} from './b08Plan.ts';
import {privateCashier} from './pos.ts';
import {businessToken} from './limitRetest.ts';
import {runPosPayment,runTransferCheck} from './b08Live.ts';
import {identityForm,faceRequired} from './sitIdentityInput.ts';
import {disposition} from './caseDisposition.ts';
import {runSessionCase,restoreSessionCase} from './sessionCases.ts';
import {isSessionCase} from './sitPlan.ts';
import {livePlan} from './b04Plan.ts';
import {runBankTrial} from './b11Live.ts';
import {runGroup} from './groupPacket.ts';
import {runPacketTrial} from './b13Live.ts';
import {runTransferTrial,registeredLogin,runReceiptOff,preparePacketLogin} from './b12Live.ts';
import {runLive} from './b04Live.ts';
import { independentCase } from './independentPlan.ts';
import { runIndependent } from './independentRun.ts';
import { notificationRun, notificationOwner } from './notifications.ts';
import { jointLoss,lostGroup } from './accountProtection.ts';
import { runFresh,restoreFresh,enterFocusedPin } from './walletLifecycle.ts';
import { runQuota } from './walletQuota.ts';
import { payEntry, leavePay, picker, waitSmallPay, smallPayOn } from './paySettings.ts';
import { isNotification, isProtection, isFresh, isQuota, isSwitch } from './sitPlan.ts';
import { openCards,cardListPage,unboundCardPage } from './cardOrder.ts';
import { writeFileSync, unlinkSync, readFileSync, renameSync } from 'node:fs';
import { SitDevice, SitStop, check, guard, masked, cents } from './sitDevice.ts';
import { nameAccount, realLossRecord, pendingRestore, sitSpec, sitApp } from './sitPlan.ts';
import { loadConventions, type DataItem } from './data.ts';
import {sitKeyboard} from './sitKeyboard.ts';
import { addStep, startRun, finishRun, loadRun } from './record.ts';
import { documentStatus, stepImage, type RunOptions, type RunResult } from './replayRun.ts';
import { sleep } from './executor.ts';

function reason(e:unknown) {return e instanceof SitStop ? e.message : '设备或本地证据异常，未重复提交';}

// 先预留恢复记录，只有恢复值及登录身份均已回读后才解锁。
export class RestoreJournal {
  path:string;
  started=false;
  accountRef='';
  constructor(path:string) { this.path=path; }
  begin(runId:string,id:string,baseline:string) {
    guard(!this.started && /^[A-Z0-9]{1,10}$/.test(baseline),'恢复记录无法创建');
    writeFileSync(this.path,JSON.stringify({runId,id,baseline,originRef:this.accountRef,time:new Date().toISOString()}),{flag:'wx',mode:0o600});
    this.started=true;
  }
  phone(runId:string,receiverRef:string,wasOn=false) {
    guard(this.started&&!!receiverRef,'未预留收款方恢复记录');
    const file=this.path,previous=readFileSync(file,'utf8'),data=JSON.parse(previous);
    guard(data.runId===runId&&['CASE-035','CASE-036','CASE-123','CASE-133'].includes(data.id)&&data.originRef===this.accountRef&&data.baseline==='SWITCH',
      '收款方恢复记录不符');
    const tmp=file+'.phone.tmp';
    writeFileSync(tmp,JSON.stringify({...data,baseline:wasOn?'PHONE1':'PHONE0',receiverRef}),{flag:'wx',mode:0o600,flush:true});
    guard(readFileSync(file,'utf8')===previous,'收款方恢复标记已变化');
    renameSync(tmp,file);
  }
  order(runId:string,position:1|2) {
    guard(this.started,'未保存双卡恢复标记');
    const file=this.path,original=readFileSync(file,'utf8'),data=JSON.parse(original);
    guard(data.runId===runId&&data.id==='CASE-031'&&data.originRef===this.accountRef&&
      ['SWITCH','ORDER'].includes(data.baseline)&&(position===1||position===2),'双卡变更前恢复记录不符');
    const tmp=file+'.order.tmp';
    writeFileSync(tmp,JSON.stringify({...data,baseline:'ORDER'+position}),{flag:'wx',mode:0o600,flush:true});
    guard(readFileSync(file,'utf8')===original,'恢复标记已变化');
    renameSync(tmp,file);
  }
  clear() { if (this.started) { unlinkSync(this.path); this.started=false; } }
}

export class Session {
  ui:SitDevice;
  id:string;
  runId:string;
  options:RunOptions;
  result:RunResult;
  steps:NonNullable<ReturnType<typeof sitSpec>>['steps'];
  journal=new RestoreJournal(pendingRestore());
  origin!:DataItem;
  originBalance=0;
  expectedEnd?:number;
  voiceWasOn?:boolean;
  target!:DataItem;
  targetBalance=0;
  originalName='';
  changed=false;
  evidenceError=false;
  evidence='';
  private album?: {data:Buffer;ext:'jpg'|'png'};
  attachAlbum(data:Buffer,ext:'jpg'|'png') {
    if(this.options.capture!==false)this.album={data,ext};
  }
  private checkpoint?: ReturnType<typeof stepImage> & {label:string; missed?:string; declined?:boolean};
  constructor(id:string,serial:string,opts:RunOptions) {
    const spec=sitSpec(sitApp,id)!;
    this.steps=spec.steps;
    this.id=id;this.options=opts;
    this.ui=new SitDevice(serial,!livePlan(id)&&independentCase(id)?.actor==='current');
    this.runId=startRun(spec.title,sitApp,id,'replay',opts.batchId);
    this.result={ok:false,flowId:id,totalMs:0,steps:[],assertions:[],runId:this.runId};
  }
  // 有些步骤核验后要返回上一页。离开前保存核验画面，不把返回后的页面当作本步证据。
  captureVerifiedFrame(label:string,png:Buffer) {
    // 瞬时提示的原帧在识别后会清零，保留独立副本用于当前步骤。
    if(this.options.capture!==false)this.checkpoint={label,png:Buffer.from(png),screenshotOnly:true};
  }
  captureCheckpoint(label:string,declined=false) {
    if (this.options.capture===false) return;
    const image=stepImage(this.ui.ctx,sitApp,true,this.ui.focus);
    if(image.png&&posCents(this.id)&&this.ui.focus.endsWith('CashierMainActivity')){
      const close=this.ui.all('#cashier_main_iv_close');
      image.png=close.length===1?privateCashier(image.png,close[0].bounds[1]):undefined;
      if(image.png)label+='，付款码区域已遮挡';
      else image.reason='收银台上方付款码无法安全遮挡，未附图';
    }
    if (!image.png && this.checkpoint?.png) {
      this.checkpoint.missed=label+'未取到画面，'+image.reason;
    } else this.checkpoint={...image,label,declined:declined&&['CASE-031','CASE-144'].includes(this.id)&&this.ui.focus.endsWith('CashierResultActivity')};
  }
  // 留下本步的退出现场。仅在同一步的目标页实际截取失败时使用，保留未取到的原因。
  captureExitIfMissing(label:string) {
    const saved=this.checkpoint;
    if(!saved||saved.png||this.options.capture===false)return;
    const image=stepImage(this.ui.ctx,sitApp,true,this.ui.focus);
    if(image.png)this.checkpoint={...image,label,missed:saved.label+'未取到画面，'+saved.reason};
  }
  private stageImage(sensitive:boolean, failed:boolean) {
    if(this.options.capture===false) return {png:undefined,reason:'已关闭截图',caption:''};
    if(scanTrial(this.id)&&(this.ui.has('#main_iv_collect_qr_code')||this.id==='CASE-131'&&this.ui.has('#common_view_dialog_fragment_item_cancel')||!this.ui.focus.startsWith(sitApp+'/')||
      /Login|VerifyCode|PwdActivity|DcepScanActivity/.test(this.ui.focus)||failed&&this.ui.has('~密码'))){
      if(!failed&&this.checkpoint?.png)return {...this.checkpoint,caption:'本步截图为「'+this.checkpoint.label+'」。'};
      return {png:undefined,reason:'收钱码、登录、系统相册及相机预览不留原图',caption:''};
    }
    if(posCents(this.id)&&(this.ui.has('#iv_payment_code_bar_code')||this.ui.has('#iv_payment_code_qr_code')||failed&&!this.ui.focus))return {png:undefined,reason:'付钱码或页面切换期间不保留画面',caption:''};
    if(this.ui.has('Console','Elements','Network'))return {png:undefined,reason:'测试环境调试面板遮挡，未保留日志画面',caption:''};
    const saved=this.checkpoint;
    if(failed&&saved?.declined&&saved.png)return {...saved,caption:'本步截图为同一笔支付失败结果页。'};
    if(!failed && saved){
      const caption=saved.png ? '本步截图为「'+saved.label+'」。'+(saved.missed?saved.missed+'。':'') : '';
      return {...saved,caption,shotFallback:saved.missed};
    }
    if(posCents(this.id)&&(failed||this.ui.focus.endsWith('CashierMainActivity')))
      return {png:undefined,reason:'收银台或未确认的付款页面不保留原图',caption:''};
    const current=stepImage(this.ui.ctx,sitApp,sensitive);
    if(failed&&!current.png&&saved?.png){
      const missed='失败现场未取到画面，'+current.reason;
      return {...saved,caption:'本步截图为「'+saved.label+'」。'+missed+'。',shotFallback:missed};
    }
    return {...current,caption:''};
  }
  async stage(key:string, task:()=>Promise<void>, sensitive=false) {
    const i=this.steps.findIndex(s=>s[0]===key);
    guard(i>=0,'步骤未登记');
    const [,intent,expect]=this.steps[i];
    this.evidence='';
    this.checkpoint=undefined;
    this.album=undefined;
    const started=Date.now();
    // 显示进度失败不应妨碍设备回滚。
    try { this.options.onStep?.(this.runId,i,intent); } catch { /* 恢复优先 */ }
    let failure:SitStop|undefined;
    try { await task(); } catch(e) { failure=e instanceof SitStop ? e : new SitStop(reason(e),false); }
    const status=!failure?'pass':failure.blocked?'blocked':'fail';
    const sensitiveForm=this.id==='CASE-195'&&(key==='submit'||!!failure&&['leave','return'].includes(key))||['CASE-002','CASE-003','CASE-068','CASE-074'].includes(this.id)&&
      (this.ui.has('输入本人身份证信息')||this.ui.has('#user_activity_set_pwd_et_pwd')||this.ui.has('#verifyLoginPwd')||faceRequired(this.ui)||this.ui.focus.endsWith('ZFaceGroupActivity'));
    const shot=sensitiveForm?{png:undefined,caption:'',shotFallback:undefined,reason:'实名核验、查询结果或口令输入页不保留画面'}:this.stageImage(sensitive,!!failure);
    this.checkpoint=undefined;
    const assertions=[{fact:'sit_check',value:expect,ok:!failure}];
    const ms=Date.now()-started;
    this.result.steps.push({seq:i+1,intent,ok:!failure,blocked:failure?.blocked,ms,action:'sit',assertions,message:failure?.message});
    try {
      const note=[failure?.message??(this.evidence||expect),shot.caption].filter(Boolean).join(' ');
      addStep(this.runId,intent,status,shot.png,note,{ms,action:'sit',assertions,shotReason:shot.reason,
        shotFallback:'shotFallback' in shot?shot.shotFallback:undefined},this.album?{album:this.album}:undefined);
      if(this.album&&!loadRun(this.runId)?.steps.at(-1)?.detailShot)this.evidenceError=true;
      this.album=undefined;
    } catch {
      // 变更已发出后，即使证据盘写满也要沿已核实的页面继续恢复。
      this.evidenceError=true;
      if (!this.changed) throw new SitStop('证据未能写入，请核对本机报告目录',false);
    }
    if(failure) throw failure;
  }
  async initial() {
    const u=this.ui;
    u.verify();
    if(this.id==='CASE-068'){
      const a=u.accounts.find(x=>x.id==='sit-yujianping');
      guard(realLossRecord()&&a&&a.fields.walletId.endsWith('6848')&&a.fields.walletLevel==='二类'&&
        a.fields.payPwd===loadConventions().payPwd,'没有匹配的二类挂失样本');
      this.origin=this.target=a;
      this.originBalance=this.targetBalance=cents(a.fields.balance);
      this.originalName='浙商银行钱包';
      this.changed=true;
      this.journal.accountRef=a.id;
      this.journal.started=true;
      verifyGroup(this,true);
      return;
    }
    this.origin=u.uniqueWallet();
    this.journal.accountRef=this.origin.id;
    this.originBalance=u.balance();
    if (!livePlan(this.id)&&this.origin.fields.balance!==undefined) {
      const amount=Number(this.origin.fields.balance);
      guard(Number.isFinite(amount)&&Math.round(amount*100)===this.originBalance,'当前钱包余额与登记值不符');
    }
    this.target=this.origin; this.targetBalance=this.originBalance;
    if(isSessionCase(this.id)){u.loginReady(this.origin);return;}
    if(this.id==='CASE-036'||livePlan(this.id)||independentCase(this.id)&&!isFresh(this.id))return;
    if(isFresh(this.id)){
      u.loginReady(this.origin);
      const kb=sitKeyboard(u.calibration,'pwd',[...'0123456789']);
      guard(kb,'开通专用键盘校准缺失');
    }else if(isNotification(this.id)){
      this.target=notificationOwner(u);
      this.targetBalance=cents(this.target.fields.balance);
      if(this.origin!==this.target){u.loginReady(this.origin);u.loginReady(this.target);}
    }else if(isQuota(this.id)||isSwitch(this.id)||this.id==='CASE-017'||this.id==='CASE-070'||this.id==='CASE-052') {
      guard(this.origin.fields.walletLevel==='二类'&&this.origin.fields.payPwd===loadConventions().payPwd
        &&/^\d{6}$/.test(this.origin.fields.payPwd),'需已登记支付密码的二类钱包');
      const kb=sitKeyboard(u.calibration,'pwd',[...'0123456789']);
      guard(kb,'支付密码键盘配置不完整');
    } else {
      const target=u.accounts.filter(a=>a.id===nameAccount&&a.fields.walletLevel==='四类'&&a.fields.walletState==='正常');
      guard(target.length===1,'无法确认唯一专用测试号');
      this.target=target[0];this.targetBalance=0;
      u.loginReady(this.origin);u.loginReady(this.target);
      if (isProtection(this.id)||this.id==='CASE-067'||this.id==='CASE-069') {
        const kb=sitKeyboard(u.calibration,'pwd',[...'0123456789']);
        guard(this.target.fields.payPwd===loadConventions().payPwd&&/^\d{6}$/.test(this.target.fields.payPwd)&&
          kb,'解挂凭据和键盘配置未就绪');
      }
    }
  }
  async switchToTarget() {
    const u=this.ui;
    if(this.origin!==this.target) {
      this.journal.begin(this.runId,this.id,'SWITCH');
      await u.logout(this.origin);await u.login(this.target);
    }
    u.expectHome(this.target,0);
    await u.my(this.target);
    guard(u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1','专用测试号需唯一软钱包');
    await u.fromMy();u.expectHome(this.target,0);
    const names=u.nodes.filter(n=>n.attrs.class==='android.view.View'&&/^SIT[A-Z0-9]{1,7}$/.test(n.label));
    guard(names.length===1,'专用钱包原名须为可准确恢复的测试名称');
    this.originalName=names[0].label;
  }
  async returnHome() {
    if(this.id==='CASE-066'&&this.changed){
      await this.ui.refresh(0);verifyGroup(this,true);
      guard(realLossRecord()===this.runId,'挂失交接记录不符');
      return;
    }
    if(isSessionCase(this.id))return restoreSessionCase(this);
    if(this.id==='CASE-068')guard(!this.changed,'未核实解挂结果，须本人完成核身并重查软钱包列表');
    if(['CASE-002','CASE-003'].includes(this.id))guard(!this.changed,'登录凭据恢复待确认，禁止尝试原凭据');
    if(this.id==='CASE-005')guard(!this.changed,'新号挂失未确认恢复，保留现场');
    if(isFresh(this.id))return restoreFresh(this);
    // 在账号和钱包分别恢复之前，不可覆盖尚未处理的解挂入口。
    if(isProtection(this.id))guard(!this.changed,'账号或钱包尚未确认解挂，已保留现场');
    const u=this.ui;
    await u.refresh(0);
    const usePassword=this.id==='CASE-036'||(this.id!=='CASE-136'&&['transferTrial','packetTrial','groupTrial'].includes(livePlan(this.id)?.mode??''));
    const loginOrigin=()=>usePassword?registeredLogin(u,this.origin,this.id==='CASE-035'):u.login(this.origin);
    if (this.origin!==this.target && u.focus.endsWith('PreLoginActivity')) await loginOrigin();
    if (u.has('更多功能','#main_back_bottom_tv_return_front')) await u.front();
    if (u.has('#ll_pay_and_collect'))await u.waitFront();
    if(this.id==='CASE-151'&&u.has('打开红包','领取说明'))guard(false,'原账号存在待领红包，须核实标记、到账和余额后再结束恢复');
    if (this.origin!==this.target && u.uniqueWallet()===this.target) {
      guard(!this.changed,'尚未确认业务恢复，保留专用账号现场');
      u.expectHome(this.target,this.targetBalance);
      await u.logout(this.target);await preparePacketLogin(this);await loginOrigin();
    }
    u.expectHome(this.origin,this.expectedEnd??this.originBalance);
    if(this.id==='CASE-131'&&this.voiceWasOn!==undefined){
      this.target=this.origin;this.targetBalance=u.balance();
      await openCollection(this);
      await restoreVoice(this);
      await leaveCollection(this);
      u.expectHome(this.origin,this.expectedEnd??this.originBalance);
    }
    guard(!this.changed,'业务恢复尚未确认');
    if(this.id==='CASE-068')guard(realLossRecord(this.runId),'解挂记录异常');
    if(scanTrial(this.id))this.evidence='已恢复收款账号 6848 登录，核实当前余额 '+(u.balance()/100).toFixed(2)+' 元。';
    this.journal.clear();
  }
  async run() {
    const started=Date.now();
    let fault:unknown;
    try {
      await this.stage('home',()=>this.initial());
      if(isSessionCase(this.id))await runSessionCase(this);
      else if(posCents(this.id))await runPosPayment(this,limits);
      else if(['boundary','topupTrial'].includes(livePlan(this.id)?.mode??''))await runTransferCheck(this);
      else if(livePlan(this.id)?.mode==='groupTrial')await runGroup(this);
      else if(livePlan(this.id)?.mode==='packetTrial')await runPacketTrial(this);
      else if(this.id==='CASE-036')await runReceiptOff(this);
      else if(scanTrial(this.id))await runCollection(this);
      else if(livePlan(this.id)?.mode==='transferTrial')await runTransferTrial(this);
      else if(livePlan(this.id)?.mode==='bankTrial')await runBankTrial(this);
      else if(livePlan(this.id))await runLive(this);
      else if(this.id==='CASE-005'){await runFresh(this);await jointLoss(this);await restoreLostWallet(this);}
      else if(this.id==='CASE-066')await lossCycle(this);
      else if(this.id==='CASE-068')await restoreLostWallet(this);
      else if(independentCase(this.id))await runIndependent(this);
      else if(isFresh(this.id))await runFresh(this);
      else if(isProtection(this.id)) {
        await jointLoss(this);
        await restoreLostWallet(this);
      }
      else if(isNotification(this.id)) await notificationRun(this);
      else if(isQuota(this.id)) await runQuota(this);
      else if(this.id==='CASE-052') await agreements(this);
      else if(this.id==='CASE-067'||this.id==='CASE-069') await lossCycle(this);
      else if(this.id==='CASE-063'||this.id==='CASE-065') await rename(this);
      else throw new SitStop('专用流程未实现');
    } catch(e) { fault=e; }
    finally {
      if(this.origin && this.target && (!fault || this.journal.started || this.result.steps.length>1)){
        try {await this.stage('return',()=>this.returnHome());}
        catch(e){fault=new SitStop([fault&&reason(fault),'未确认原登录状态或设置恢复',reason(e)].filter(Boolean).join('。'),false);}
      }
    }
    const r=this.result;
    if(this.evidenceError) fault=new SitStop([fault&&reason(fault),'部分步骤证据未写入，不能判定通过'].filter(Boolean).join('。'),false);
    if(!fault && (r.steps.length!==this.steps.length||r.steps.some((v,i)=>v.seq!==i+1||!v.ok))) fault=new SitStop('未核实全部步骤',false);
    const message=fault ? reason(fault)+(this.journal.started?'。请先核对本机 sit-restore.json，未自动重试。':'') : undefined;
    const status=finishRun(this.runId, !fault?'pass':fault instanceof SitStop&&fault.blocked?'blocked':'fail',message);
    return {...r,message,totalMs:Date.now()-started,ok:status==='pass',blocked:status==='blocked',
      failureKind:status==='pass'?undefined:status==='blocked'?'environment' as const:'assertion' as const};
  }
}

export async function runSit(app:string,id:string,serial:string,options:RunOptions): Promise<RunResult> {
  const hold=disposition(id);
  if(hold)throw new SitStop(hold.reason);
  if(id==='CASE-195')guard(options.confirmBusiness===id&&!options.focusRetries,'未确认本次实名钱包查询或配置了自动重试');
  if(livePlan(id)){
    guard(options.confirmBusiness&&options.confirmBusiness===businessToken(id)&&!options.focusRetries,'未确认本次主动业务或配置了重复执行');
    if(!posCents(id))options={...options,previousChecked:options.confirmBusiness.split('@')[1],confirmBusiness:id};
  }
  guard(sitSpec(app,id)&&options.batchId,'仅限预检后的单条批次');
  return new Session(id,serial,options).run();
}

function editBox(u:SitDevice) {
  const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
  guard(u.has('修改钱包名称','确定')&&fields.length===1,'无法确认唯一的钱包名称框');
  return fields[0];
}
async function clearName(u:SitDevice) {
  const box=editBox(u);
  if(box.label && u.has('清除按钮')) await u.tap('清除按钮','修改钱包名称');
  else if(box.label) {
    u.touch(box);await sleep(600);
    u.input('keyevent','KEYCODE_MOVE_END',...Array(16).fill('KEYCODE_DEL'));await u.refresh();
  }
  if(editBox(u).attrs.focused!=='true'){u.touch(editBox(u));await u.refresh();}
  guard(!editBox(u).label&&editBox(u).attrs.focused==='true','名称框未清空或未获得焦点');
}
async function typeName(u:SitDevice,value:string) {
  guard(/^[A-Z0-9]{1,10}$/.test(value)&&editBox(u).attrs.focused==='true','名称字符或焦点不符');
  for(const c of value){u.input('text',c);await sleep(240);}
  await u.refresh();
}
function management(s:Session,name:string) {
  const u=s.ui;
  const card=u.all('~浙商银行').filter(n=>n.label.includes('元'));
  guard(u.has('钱包管理')&&card.length===1,'钱包管理页无法核实唯一钱包');
  const w=s.target.fields.walletId;
  const tail=card[0].label.split('浙商银行').at(-1)!.replace(/\d+个星号/g,'').replace(/\D/g,'');
  guard(tail===w.slice(0,4)+w.slice(-4),'管理页钱包编号不一致');
  check(card[0].label.startsWith(name+','),'钱包管理页名称未正确回显');
}
async function manageName(s:Session,name:string) {
  const u=s.ui;
  u.expectHome(s.target,0);
  check(u.has(name),'首页钱包名称不符');
  await u.openBack(s.target);
  await u.tap('更多功能','浙商银行',1400);await u.wait('钱包管理','~浙商银行');
  management(s,name);
}
async function openEditor(s:Session,name:string) {
  const u=s.ui;
  management(s,name);
  if(!u.has('钱包名称'))await u.swipe(true,'钱包管理');
  await u.tap('钱包名称','钱包管理',1050);await u.wait('修改钱包名称');
  check(editBox(u).label===name,'编辑框名称与原值不一致');
}
async function closeManager(s:Session,name:string) {
  const u=s.ui;
  await u.back('钱包管理');await u.front();u.expectHome(s.target,0);
  check(u.has(name),'首页钱包名称与预期不一致');
}
async function saveName(s:Session,name:string) {
  const u=s.ui;
  if (u.shell('dumpsys','input_method').includes('mInputShown=true')) await u.back('修改钱包名称');
  check(editBox(u).label===name,'提交前名称回读不一致');
  guard(u.one('确定').attrs.enabled==='true','保存按钮不可用');
  await u.tap('确定','修改钱包名称',1600);
  if(u.has('修改钱包名称','确定')) {
    check(editBox(u).label===name,'保存后输入框与预期不符');
    if(u.has('~不符合','确定')||u.has('~违规')||u.has('~敏感'))throw new SitStop('应用提示名称不符合要求，未再次提交',false);
  }
  await u.until(()=>u.has('钱包管理','~浙商银行'),'保存后未回到钱包管理，已停止继续提交');
  management(s,name);
  await closeManager(s,name);
  await manageName(s,name);
}
async function resetName(s:Session,newName:string) {
  const u=s.ui;
  u.read();
  if(u.has('修改支付密码','请输入原支付密码')) await u.back('修改支付密码');
  if(u.has('更多功能','#main_back_bottom_tv_return_front')) await u.front();
  if(u.has('修改钱包名称')) await u.tap('返回','修改钱包名称');
  if(u.has('#ll_pay_and_collect')){
    u.expectHome(s.target,0);
    await manageName(s,u.has(s.originalName)?s.originalName:newName);
  }
  if(!u.has('钱包管理'))throw new SitStop('恢复时页面未知，请检查专用钱包',false);
  const alreadyOriginal=u.all('~浙商银行').some(n=>n.label.startsWith(s.originalName+','));
  if(s.changed&&!alreadyOriginal) {
    await openEditor(s,newName);await clearName(u);await typeName(u,s.originalName);
    await saveName(s,s.originalName);
  }
  await openEditor(s,s.originalName);await u.tap('返回','修改钱包名称');
  await u.wait('钱包管理');await closeManager(s,s.originalName);
  s.changed=false;
}
async function rename(s:Session) {
  const u=s.ui;
  const boundary=s.id==='CASE-065';
  const value=boundary?'SITLAB7Q25':'SITNEW87';
  let opened=false;
  await s.stage('account',()=>s.switchToTarget());
  try {
    await s.stage('name',async()=>{
      guard(value!==s.originalName,'临时名称与原名相同');
      await manageName(s,s.originalName);opened=true;
      await openEditor(s,s.originalName);await clearName(u);await typeName(u,s.originalName);
      guard(editBox(u).label===s.originalName,'原名无法无损输入，未保存');
    },true);
    await s.stage(boundary?'boundary':'edit',async()=>{
      await clearName(u);
      if(boundary){
        await typeName(u,value.slice(0,9));check(editBox(u).label===value.slice(0,9),'第 9 位回读错误');
        await typeName(u,value.slice(-1));check(editBox(u).label===value,'第 10 位回读错误');
        await typeName(u,'6');check(editBox(u).label===value,'第 11 位未被正确限制');
        s.evidence='逐次回读名称长度为 9、10、10。第 11 位未写入，原有 10 位内容保持一致。';
      } else await typeName(u,value);
      check(editBox(u).label===value&&u.one('确定').attrs.enabled==='true','拟提交的名称不正确');
    });
    await s.stage('save',async()=>{
      if(!s.journal.started)s.journal.begin(s.runId,s.id,s.originalName);
      else writeFileSync(s.journal.path,JSON.stringify({id:s.id,runId:s.runId,baseline:s.originalName,originRef:s.origin.id,time:new Date().toISOString()}));
      s.changed=true;
      await saveName(s,value);await closeManager(s,value);
    });
    if(boundary) await s.stage('password',async()=>{
      await u.openBack(s.target);
      await u.tap('支付密码','更多功能',1300);await u.wait('修改支付密码','请输入原支付密码');
      check(u.all('~支付密码').some(n=>n.label.startsWith(value+'(')),'修改支付密码页未显示保存后的名称');
      s.captureCheckpoint('修改支付密码页显示保存后的 10 位钱包名');
      await u.back('修改支付密码');await u.front();
    },true);
  } finally {
    if(opened)await s.stage('reset',()=>resetName(s,value));
  }
}

function limitValue(u:SitDevice) {
  guard(u.focus.endsWith('H5Activity')&&u.has('小额免密',smallPayOn)&&u.all(smallPayOn).length===1&&
    !u.has('调整免密限额')&&!u.has('输入钱包支付密码')&&!u.has('Console'),'免密状态或页面不符');
  const m=u.one('~免密限额 ').label.match(/免密限额\s*(\d+)元/);
  guard(m,'读取免密限额失败');return Number(m[1]);
}
async function openLimit(s:Session) {
  const u=s.ui;
  if(s.id!=='CASE-070'){
    await payEntry(s,'小额免密');
    await waitSmallPay(s);
    await u.wait(smallPayOn,'~免密限额 ');
    return;
  }
  if(u.has('#ll_pay_and_collect')) await u.openBack(s.target);
  guard(u.one('#main_back_iv_top_logo').label==='浙商银行','卡背必须是浙商银行');
  await u.tap('小额免密','更多功能',1400);await waitSmallPay(s);await u.wait(smallPayOn,'~免密限额 ');
}
async function editSmallPay(u:SitDevice,from:number,to:number) {
  guard(limitValue(u)===from&&((from===500&&to===1)||(from===1&&to===500)),'限额与本次预期不符');
  await u.tap('~免密限额 ',smallPayOn);await u.wait('调整免密限额','确认','编辑金额');
  guard(u.has(from+'元','~已打开','可调下限 0元','可调上限 500元')&&u.calibration.id==='vivo-v2133a-4239',
    '免密额度、键盘或上下限不符');
  await u.tap('编辑金额','调整免密限额',950);
  const input=()=>{
    const boxes=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText');
    guard(u.focus.endsWith('H5Activity')&&u.has('调整免密限额','关闭','可调上限 500元')&&
      u.one('可调上限 500元').bounds[1]===1437&&boxes.length===1&&boxes[0].bounds[1]===1149,'编辑金额页面布局不符');
    return boxes[0].label;
  };
  guard(input()===String(from),'原额度回读失败');
  for(const _ of String(from)){u.tapPoint(u.calibration.points.quotaDelete);await sleep(250);}
  await u.refresh(450);
  guard(input()==='0'||input()==='','未清空原限额');
  for(const digit of String(to)){u.tapPoint(u.calibration.quota.digits[Number(digit)]);await sleep(250);}
  await u.refresh(600);
  check(input()===String(to)&&u.has(to+'元'),'金额回读不一致，不提交');
}
async function submitLimit(s:Session,value:number) {
  const u=s.ui;
  guard(u.has('调整免密限额','~已打开',value+'元'),'确认前额度已变化');
  guard(u.one('可调上限 500元').bounds[1]===1437,'金额键盘位置已变化');
  // H5 浮窗会盖住红色确认键的下半部。取与数字 9 同高的上半部，避开浮窗。
  guard(u.calibration.id==='vivo-v2133a-4239'&&!u.has('Console'),'免密金额键盘未确认');
  u.tapPoint([u.calibration.points.quotaDelete[0],u.calibration.quota.digits[9][1]]);
  await u.refresh(1450);
  if(u.has('调整免密限额','编辑金额','确认',value+'元'))await u.tap('确认','调整免密限额',1300);
  await u.until(()=>u.has('输入钱包支付密码')||(!u.has('调整免密限额')&&u.has('~免密限额 '+value+'元')),'未能确认额度提交状态');
  if (u.has('输入钱包支付密码')) {
    const who=u.one('~输入浙商银行钱包').label.replace(/\D/g,'');
    guard(u.focus.endsWith('H5Activity')&&u.has('~当前输入0位')&&who.length===4&&s.target.fields.phone.endsWith(who),
      '支付密码页的业务、机构或号码不符');
    await u.keys('pwd',s.target.fields.payPwd);await u.refresh(1900);
  }
  await u.until(()=>!u.has('调整免密限额')&&!u.has('输入钱包支付密码')&&u.has('~免密限额 '+value+'元'),
    '未确认限额已保存，不重复验密');
  check(limitValue(u)===value,'保存后额度回显不一致');
  await u.back(smallPayOn); await u.wait(s.id==='CASE-070'?'更多功能':picker);await openLimit(s);
  check(limitValue(u)===value,'重进后免密开关或额度不一致');
}
export async function restoreSmallPayLimit(s:Session) {
  const u=s.ui;
  guard(!u.has('输入钱包支付密码')&&!u.has('调整免密限额'),'提交状态未确认，停止重复操作');
  if(limitValue(u)===1){await editSmallPay(u,1,500);await submitLimit(s,500);}
  check(limitValue(u)===500,'原免密额度未恢复');
}
async function limits(s:Session,pay:()=>Promise<void>) {
  const u=s.ui;
  const leave=async()=>{
    if(u.has(smallPayOn)&&!u.has('调整免密限额'))await u.back(smallPayOn);
    if(s.id==='CASE-070')await u.front();else await leavePay(s);
    u.expectHome(s.target,s.targetBalance);
  };
  try{
    await s.stage('open',async()=>{await openLimit(s);guard(limitValue(u)===500,'原免密限额不是 500 元');});
    await s.stage('limit',()=>editSmallPay(u,500,1));
    await s.stage('readback',async()=>{
      s.journal.begin(s.runId,s.id,'500');s.changed=true;
      await submitLimit(s,1);
      s.evidence='重进后限额为 1 元，开关已开启。';
    });
    await leave();
    await pay();
  }finally{
    if(s.changed)await s.stage('reset',async()=>{
      await u.refresh(0);
      if(u.has('#ll_pay_and_collect')||u.has('更多功能')||u.has(picker))await openLimit(s);
      await restoreSmallPayLimit(s);
      s.captureCheckpoint('重进确认免密已开启且限额恢复 500 元');
      await leave();s.changed=false;
    });
    else if(u.has(smallPayOn)){
      if(u.has('调整免密限额'))await u.tap('关闭','调整免密限额');
      await leave();
    }
  }
}

const bindTitle='浙商银行数字人民币钱包绑定银行卡服务协议';
const exchangeTitle='浙商银行绑定银行卡兑换数字人民币业务服务协议';
const quickBind='免输卡号，快捷绑卡';
const importMethod='从浙商银行手机银行导入';
function listOfCards(u:SitDevice) {
  if(unboundCardPage(u))return '未绑定银行卡';
  guard(cardListPage(u),'无法识别银行卡管理页');
  return u.nodes.filter(n=>/银行.*(?:信用卡|借记卡|储蓄卡)/.test(n.label)).map(n=>n.label).sort().join('|');
}
async function agreements(s:Session) {
  const u=s.ui;
  let before='';
  await s.stage('cards',async()=>{
    await openCards(s);
    before=listOfCards(u);
  });
  await s.stage('auth',async()=>{
    if(unboundCardPage(u)){
      u.touch(u.one('绑定银行卡'));await u.refresh(1400);
    }else await u.tap(u.has('绑定银行卡')?'绑定银行卡':'+ 绑定银行卡','银行卡扣款管理',1400);
    await u.wait('请输入钱包支付密码','~当前输入0位');
    const tail=u.one('~浙商银行钱包(').label.replace(/\D/g,'');
    guard(u.focus.endsWith('H5Activity')&&u.has('绑定银行卡')&&tail.length===4&&s.target.fields.phone.endsWith(tail),
      '钱包支付密码页的机构、号码或业务不符');
    await u.keys('pwd',s.target.fields.payPwd);await u.refresh(1800);
    await u.wait('绑定银行卡',quickBind,'浙商银行');
  },true);
  await s.stage('choose',async()=>{
    guard(u.all('浙商银行').length===1&&u.one('浙商银行').attrs.class==='android.widget.Button','浙商银行入口不唯一');
    await u.tap('浙商银行',quickBind);await u.wait('选择绑卡方式',importMethod);
    guard(u.all(importMethod).length===1,'手机银行导入方式不唯一');
    await u.tap(importMethod,'选择绑卡方式',1250);await u.wait('银行卡服务协议','同意并继续','取消');
    check(u.has(bindTitle,exchangeTitle),'两份银行协议名称不符');
  });
  let failed=false;
  for(const [key,title] of [['bind',bindTitle],['exchange',exchangeTitle]]) {
    try {
      await s.stage(key,async()=>{
        await u.tap(title,'银行卡服务协议',1200);
        await u.wait('#title_left_ly','#web_view');
        guard(u.focus.endsWith('DcepWebActivity'),'协议页面不符');
        const status=()=>documentStatus(u.nodes.map(n=>n.label),title);
        const deadline=Date.now()+12000;
        while(!status().ok&&Date.now()<deadline){
          await u.refresh(1000);
          guard(u.focus.endsWith('DcepWebActivity')&&u.has('#title_left_ly','#web_view'),'无法确认当前协议页面');
        }
        const report=status();
        check(report.ok,'协议正文检查失败，'+report.detail);
        s.evidence=report.detail;
      });
    } catch(e) {
      if(!(e instanceof SitStop)||e.blocked||!u.focus.endsWith('DcepWebActivity')||!u.has('#title_left_ly','#web_view'))throw e;
      failed=true;
    }
    await u.back('#title_left_ly');await u.wait('银行卡服务协议',bindTitle,exchangeTitle,'取消');
  }
  await s.stage('cancel',async()=>{
    await u.tap('取消','同意并继续');
    if(u.has('选择绑卡方式'))await u.tap('取消','选择绑卡方式');
    await u.wait('绑定银行卡',quickBind,'返回');
    guard(!u.has('同意并继续'),'协议弹层未关闭');
    await u.tap('返回',quickBind);await u.until(()=>cardListPage(u)||unboundCardPage(u),'协议取消后未返回原卡列表');
    check(before===listOfCards(u),'银行卡列表与开始时不同');
    await u.tap('返回','银行卡管理');await u.front();
  });
  if(failed) throw new SitStop('协议正文检查未通过，已取消并复核卡列表',false);
}

// 钱包挂失与账号挂失分离。实名场景限定到单个已核实的二类测试钱包。
function lossItem(s:Session) {
  const wallet=s.target.fields.walletId;
  const rows=s.ui.nodes.filter(n=>n.label.includes('浙商银行')&&n.label.includes((s.targetBalance/100).toFixed(2)+'元')
    &&n.label.replace(/\d+个星号/g,'').replace(/\D/g,'').endsWith(wallet.slice(0,4)+wallet.slice(-4)));
  guard(rows.length===1,'未匹配到唯一的专用浙商银行钱包及余额');
  return rows[0];
}
async function walletVerification(s:Session,business:string) {
  const u=s.ui;
  await u.wait(business,'输入钱包支付密码','~当前输入0位');
  guard(u.focus.endsWith('H5Activity')&&!u.has('账号挂失')&&u.nodes.some(n=>n.label.includes('支付密码')
    &&n.label.replace(/\D/g,'').endsWith(s.target.fields.phone.slice(-4))),'验密页面业务或号码不符');
  if(s.id==='CASE-005'&&business==='钱包解挂'){
    const a=s.target;
    guard(a.fields.freshRun===s.runId&&a.skip&&a.verified&&a.fields.payPwd===loadConventions().payPwd,
      '仅允许本次开通的专用新钱包解挂');
    await enterFocusedPin(u,a,'输入钱包支付密码',()=>u.has(business)&&!u.has('账号挂失')&&
      !u.nodes.some(n=>/密码错误|剩余次数|次机会|已锁定|频繁|超时/.test(n.label))&&
      u.nodes.filter(n=>n.label.includes('支付密码')&&n.label.replace(/\D/g,'').endsWith(a.fields.phone.slice(-4))).length===1);
    return;
  }
  await u.keys('pwd',s.target.fields.payPwd);await u.refresh(1800);
}
async function lossCycle(s:Session) {
  const u=s.ui;
  const real=s.id==='CASE-066';
  await s.stage('account',async()=>{
    if(!real)return s.switchToTarget();
    const a=s.target;
    guard(a.id==='sit-yujianping'&&a.fields.walletId.endsWith('6848')&&a.fields.walletLevel==='二类'&&
      a.fields.payPwd===loadConventions().payPwd&&/^\d{6}$/.test(a.fields.payPwd)&&/^\d{6}$/.test(loadConventions().smsCode)&&
      u.has('浙商银行钱包','实名钱包'),'仅允许已登记的专用二类钱包');
    s.originalName='浙商银行钱包';
    await u.my(a);
    guard(u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1','只允许唯一软钱包');
    await u.tap('#cl_me_wallet_manager','软钱包',1400);await u.wait('已在首页展示');verifyGroup(s,false);
    s.captureCheckpoint('挂失前软钱包列表');
    await u.tap('#iv_overall_back','已在首页展示');await u.fromMy();
  });
  await s.stage('scope',async()=>{
    u.expectHome(s.target,s.targetBalance);
    await u.openBack(s.target);
    await u.tap('更多功能','浙商银行',1350);await u.wait('钱包管理');
    for(let i=0;i<3&&!u.has('钱包挂失');i++) await u.swipe(true,'钱包管理');
    await u.tap('钱包挂失','钱包管理',1400);await u.wait('钱包挂失','挂失钱包','服务提示');
    guard(!u.has('账号挂失')&&lossItem(s).label.startsWith(s.originalName+','),'挂失对象或名称不符');
  });
  await s.stage('loss',async()=>{
    lossItem(s);await u.tap('挂失钱包','钱包挂失',1200);
    if (!s.journal.started) s.journal.begin(s.runId,s.id,real?'REALLOSS':'ACTIVE');
    s.changed=true;
    await walletVerification(s,'钱包挂失');
    await u.wait('钱包挂失成功');
    guard(u.has(real?'二类钱包':'四类钱包','完成')&&u.nodes.some(n=>n.label.includes('钱包编号')&&n.label.replace(/\D/g,'')===s.target.fields.walletId),
      '挂失结果需核对钱包编号和等级');
  },true);
  await s.stage('hidden',async()=>{
    await u.tap('完成','钱包挂失成功',1400);await u.wait('#cl_main_no_wallet','#nav_my_item');
    check(!u.has('#ll_pay_and_collect')&&!u.has('~钱包编号'),'已挂失钱包仍在首页');
    await u.tap('#nav_my_item','#cl_main_no_wallet');await u.wait('软钱包');
    if(!u.has('#tv_me_phone')) await u.swipe(false,'软钱包');
    guard(u.one('#tv_me_phone').label===masked(s.target.fields.phone),'登录手机不符');
    await u.tap('#cl_me_wallet_manager','软钱包',1500);await u.wait('已挂失','未在首页展示');
    verifyGroup(s,true);
  });
  if(!real)await restoreLostWallet(s);
}

// 只认第一条解挂尝试。人脸页或短信中断时保留两份报告，不再发起挂失或解挂。
export function claimRelease(releaseRun:string){
  const file=pendingRestore(),raw=readFileSync(file,'utf8'),entry=JSON.parse(raw);
  const run=loadRun(releaseRun);
  guard(realLossRecord()===entry.runId&&run?.meta.caseId==='CASE-068'&&run.meta.source==='replay'&&
    run.meta.app===sitApp&&run.steps[0]?.status==='pass'&&Date.parse(run.meta.startedAt)>=Date.parse(entry.time),
    '解挂交接记录或挂失前置状态不匹配');
  const tmp=file+'.release.tmp';
  writeFileSync(tmp,JSON.stringify({...entry,releaseRun}),{flag:'wx',mode:0o600,flush:true});
  guard(readFileSync(file,'utf8')===raw,'解挂前恢复记录变化');
  renameSync(tmp,file);
}
export async function restoreLostWallet(s:Session) {
  const u=s.ui;
  await s.stage('release',async()=>{
    verifyGroup(s,true);
    // 解挂用例从重进的已挂失分组开始，不能沿用挂失页的缓存。
    if (s.id==='CASE-068'||s.id==='CASE-069'||s.id==='CASE-008') {
      await u.tap('#iv_overall_back','未在首页展示');
      await u.wait('#nav_home_item','软钱包');
      guard(u.one('#tv_me_phone').label===masked(s.target.fields.phone),'解挂前账号掩码不符');
      if(isProtection(s.id))await lostGroup(s);
      else {
        await u.tap('#cl_me_wallet_manager','软钱包',1400);await u.wait('未在首页展示','已挂失');
      }
      verifyGroup(s,true);
    }
    await u.tap('#tv_overall_nick','已挂失',1300);
    await u.until(()=>u.has('钱包解挂','解除挂失'),'未进入指定钱包解挂页',5);
    const w=s.target.fields.walletId;
    const matching=u.all('~浙商银行').filter(e=>e.label.startsWith(s.originalName+',')&&
      e.label.replace(/\d+个星号/g,'').replace(/\D/g,'').endsWith(w.slice(0,4)+w.slice(-4)));
    guard(matching.length===1,'解挂页面的目标钱包不一致');
    if(s.id==='CASE-068')claimRelease(s.runId);
    await u.tap('解除挂失','钱包解挂',1900);
    await u.until(()=>u.has('钱包解挂','请输入验证码','~验证码已发送至'),'已申请钱包解挂，未等到同号验证页面，不重复发码',7);
    const msg=u.one('~验证码已发送至').label.replace(/\d+个星号/g,'').replace(/\D/g,'');
    const phone=s.target.fields.phone;
    guard(msg===phone.slice(0,3)+phone.slice(-2),'同号解挂的验证对象不符');
  },true);
  await s.stage('sms',async()=>{
    const otp=loadConventions().smsCode;
    const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText'&&n.bounds[1]>u.calibration.areas.inputTop&&n.id!=='common_hidden_edit_text');
    guard(u.has('钱包解挂','请输入验证码')&&/^\d{6}$/.test(otp)&&fields.length===1&&!fields[0].label,'解挂验证码控件或测试数据异常');
    u.touch(fields[0]);await sleep(600);u.input('text',otp);await u.refresh(2100);
    await u.until(()=>u.has('输入钱包支付密码')||u.has('已在首页展示')||
      s.id==='CASE-068'&&(u.has('输入本人身份证信息')||faceRequired(u)),'短信校验结果不明确，不重复提交',5);
    if(s.id==='CASE-068'&&u.has('输入本人身份证信息'))await identityForm(s,'钱包解挂');
    guard(!faceRequired(u),'需本人完成实名钱包解挂的人脸识别');
    if(u.has('输入钱包支付密码')) await walletVerification(s,'钱包解挂');
    await u.until(()=>u.has('软钱包','已在首页展示','#tv_overall_nick','#tv_overall_content'),'钱包解挂后列表信息未加载完整',5);
    verifyGroup(s,false);
  },true);
  await s.stage('reset',async()=>{
    await u.tap('#iv_overall_back','已在首页展示');await u.wait('#nav_home_item','软钱包');
    guard(u.one('#tv_me_phone').label===masked(s.target.fields.phone),'解挂后登录号码不符');
    await u.tap('#cl_me_wallet_manager','软钱包',1200);await u.wait('已在首页展示');verifyGroup(s,false);
    await u.tap('#iv_overall_back','已在首页展示');await u.fromMy();u.expectHome(s.target,s.targetBalance);
    check(u.has(s.originalName),'解挂后的钱包名称变化');
    s.changed=false;
  });
}
function verifyGroup(s:Session,lost:boolean) {
  const u=s.ui,w=s.target.fields.walletId;
  const label=u.one('#tv_overall_content').label;
  guard(u.focus.endsWith('WalletOverallActivity')&&label.startsWith('浙商银行')&&
    label.replace(/\D/g,'')===w.slice(0,4)+w.slice(-4)&&u.one('#tv_overall_nick').label===s.originalName,
    '软钱包中无法确认专用钱包');
  check(u.has(lost?'未在首页展示':'已在首页展示')&&u.has('已挂失')===lost,'软钱包的分组或挂失标记与预期不符');
}
