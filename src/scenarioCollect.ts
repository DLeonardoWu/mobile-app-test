import type {Session} from './sitRun.ts';
import {guard,check,SitDevice} from './sitDevice.ts';
import {amountLayout} from './transferDraft.ts';
import {sleep} from './executor.ts';
import {deviceScreenshot} from './device.ts';
import {spawnSync} from 'node:child_process';

const code='#main_cv_qr_code', qr='#main_iv_collect_qr_code', button='#main_btn_set_collect_amount';
const field='#main_collect_et_amount', amount='#main_tv_collect_amount', more='#title_right_ly';
const start='开启收钱到账语音提醒',stop='关闭收钱到账语音提醒';
export function receiptCode(s:Session,withAmount=false){
  const u=s.ui;
  guard(u.focus.endsWith('MainActivity')&&u.has('收钱','收款记录','~向我付钱',code,qr,'关闭收钱')&&
    u.one(code).label==='收款二维码'&&u.one(more).label==='更多','未确认收钱页，不能将付款码当作收款码');
  const wallet=u.one('#main_tv_collect_nickname').label;
  guard(wallet.startsWith('浙商银行')&&wallet.replace(/\D/g,'')===s.target.fields.phone.slice(-4),
    '收款钱包机构或手机尾号不匹配');
  const frame=u.one(code).bounds;
  const rect=u.one(qr).bounds;
  guard(rect[2]-rect[0]>=u.calibration.areas.qrMin&&rect[2]-rect[0]===rect[3]-rect[1]&&rect.every((v,i)=>i<2?v>=frame[i]:v<=frame[i]),
    '收款码区域未正常显示');
  if(withAmount)check(u.one(button).label==='清除金额'&&/^[¥￥]0\.01$/.test(u.one(amount).label.replace(/\s/g,'')),
    '固定金额收款码未准确显示一分钱');
  else guard(u.one(button).label==='设置金额'&&!u.has(amount),'不是无金额收款码，不清除外部预设');
  return rect;
}
export async function openCollection(s:Session){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);
  await u.swipe(false,'#main_front_iv_top_org_bg');await u.wait(code,qr,'收款记录');
  receiptCode(s);
}
async function close(s:Session){
  const u=s.ui;
  receiptCode(s);
  await u.tap('#title_left_ly',code,1100);
  await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
}
export async function leaveCollection(s:Session){
  const u=s.ui;
  if(u.focus.endsWith('CollectSetAmountActivity')&&u.has(field,'收款金额','返回')){
    await u.tap('#title_left_ly',field,1250);await u.wait(code);
  }
  if(u.has('收款二维码',code,'关闭收钱')){
    // 只清除本条成功设置的草稿，外部已有金额一律保留。
    if(created.has(s)&&u.has('清除金额')){
      receiptCode(s,true);await u.tap(button,code,1100);await u.wait('设置金额',code);
      receiptCode(s);created.delete(s);
    }
    if(!s.changed){
      await u.tap('#title_left_ly',code,1100);await u.waitFront(s.target);
    }
  }
}
const created=new WeakSet<Session>();
export async function setCollectionCent(s:Session){
  const u=s.ui;
  amountLayout(u);receiptCode(s);
  await u.tap(button,code,1150);await u.wait(field,'设置金额','收款金额');
  guard(u.focus.endsWith('CollectSetAmountActivity')&&u.has('正在编辑，请输入金额')&&
    u.one(field).attrs.focused==='true'&&!u.one(field).label,'未确认空白收款金额编辑器');
  await u.keys('amount','0.01');await u.refresh(650);
  guard(u.focus.endsWith('CollectSetAmountActivity')&&u.one(field).label==='0.01'&&
    u.has('设置金额','收款金额','~正在编辑，0.01元','清除文本按钮')&&!u.has('确认付款'),
    '没有核对到 0.01 元收款草稿，未点击键盘确认');
  // 仅用于已确认的收款金额编辑页。
  u.tapPoint(u.calibration.points.collectConfirm);created.add(s);
  await u.refresh(1300);await u.wait(code,'清除金额',amount);
  receiptCode(s,true);
}
// 只比较收钱页内同一矩形的黑白图案，不解码，不保存图片或指纹。
function pattern(s:Session){
  const u=s.ui,rect=receiptCode(s);
  guard(u.ctx.activity(true)===u.focus,'收钱页已切换');
  const image=deviceScreenshot(u.serial);
  guard(image.ok&&image.png,'当前设备不提供可比较画面');
  try{
    guard(u.ctx.activity(true)===u.focus,'取样时已离开收钱页');
    const r=spawnSync('python',['-c',`from PIL import Image
import hashlib,io,sys
im=Image.open(io.BytesIO(sys.stdin.buffer.read()))
assert im.size==tuple(map(int,sys.argv[1:3]))
g=im.crop(tuple(map(int,sys.argv[3:]))).convert('L')
hist=g.histogram()
assert min(sum(hist[:125]),sum(hist[215:]))>g.width*g.height*.15
print(hashlib.sha256(g.point(lambda p: 255 if p>170 else 0).tobytes()).hexdigest())`,
      String(u.view.width),String(u.view.height),...rect.map(String)],
      {input:image.png,encoding:'utf8',timeout:8000,windowsHide:true});
    guard(r.status===0&&/^[0-9a-f]{64}$/.test(r.stdout.trim()),'收款区域不可见或无法稳定取样，不判刷新成功');
    return r.stdout.trim();
  } finally {image.png.fill(0);}
}
export async function refreshCheck(s:Session){
  const u=s.ui;
  const startTime=Date.now(),first=pattern(s);
  await sleep(1250);check(first===pattern(s),'首屏收款码未稳定');
  const at=async(seconds:number)=>{
    await sleep(Math.max(0,startTime+seconds*1000-Date.now()));
    await u.refresh(0);return {hash:pattern(s),time:((Date.now()-startTime)/1000).toFixed(1)};
  };
  const before=await at(40);
  guard(Date.now()-startTime<58000&&before.hash===first,'刷新前画面已变化或取样超时');
  const after=await at(62);
  check(after.hash!==before.hash,'超过一分钟收款码画面仍未变化');
  await sleep(1300);check(pattern(s)===after.hash,'刷新后画面未稳定');
  s.evidence=before.time+' 秒采样与初始码一致，'+after.time+' 秒图案变化且再次取样稳定。时间从首次采样起算。';
}
const cancel='#common_view_dialog_fragment_item_cancel';
export function voiceMenu(u:SitDevice){
  guard(u.focus.endsWith('MainActivity')&&u.has(cancel)&&u.one(cancel).label==='取消'&&
    u.all(start).length+u.all(stop).length===1,'无法确认唯一的收钱到账语音提醒选项');
  return u.has(stop);
}
async function readVoice(s:Session){
  const u=s.ui;
  if(!u.has(cancel)){
    receiptCode(s);
    await u.tap(more,code,1150);
  }
  return voiceMenu(u);
}
// 只保留底部菜单，避免将背后的二维码写入报告。
function voiceEvidence(s:Session,label:string){
  const u=s.ui;
  if(s.options?.capture===false)return;
  const y=u.one(voiceMenu(u)?stop:start).bounds[1];
  guard(y>u.view.height*.65&&y<u.one(cancel).bounds[1]&&u.ctx.activity(true)===u.focus,'语音菜单位置不符');
  const frame=deviceScreenshot(u.serial);
  guard(frame.ok&&frame.png,'语音菜单取图失败');
  try{
    const r=spawnSync('python',['-c',`import sys,io
from PIL import Image
im=Image.open(io.BytesIO(sys.stdin.buffer.read()))
im.paste('black',(0,0,im.width,int(sys.argv[1])))
im.save(sys.stdout.buffer,format='PNG')`,String(y)],{input:frame.png,timeout:6000,maxBuffer:6*1024*1024,windowsHide:true});
    guard(r.status===0&&r.stdout.length>1000&&u.ctx.activity(true)===u.focus,'语音菜单取图未确认');
    s.captureVerifiedFrame(label+'，上方码区已遮挡',r.stdout);
  }finally{frame.png.fill(0);}
}
export async function enableVoice(s:Session){
  const u=s.ui;
  guard(s.id==='CASE-131'&&s.origin===s.target&&!s.journal.started,'请使用原收款钱包核对语音');
  const wasOn=await readVoice(s);
  s.journal.begin(s.runId,s.id,wasOn?'VOICE1':'VOICE0');
  s.voiceWasOn=wasOn;
  await u.tap(wasOn?cancel:start,wasOn?stop:cancel,1450);
  await u.wait(code);
  check(await readVoice(s),'重进未确认已开启收钱到账语音提醒');
  voiceEvidence(s,'更多菜单显示关闭收钱到账语音提醒');
  await u.tap(cancel,stop);await u.wait(code);
  receiptCode(s);
  s.evidence=(wasOn?'原已开启，保留。':'原为关闭，临时开启。')+'重进菜单核实已开启。';
}
export async function restoreVoice(s:Session){
  const u=s.ui,wasOn=s.voiceWasOn;
  guard(s.id==='CASE-131'&&s.origin===s.target&&wasOn!==undefined&&s.journal.started,'语音恢复没有原账号或原设置');
  const on=await readVoice(s);
  if(on!==wasOn){
    await u.tap(on?stop:start,cancel,1450);await u.wait(code);
  }else{
    await u.tap(cancel,on?stop:start);await u.wait(code);
  }
  check(await readVoice(s)===wasOn,'收钱语音提醒未恢复原设置');
  voiceEvidence(s,'重进确认语音提醒'+(wasOn?'已开启':'已关闭'));
  await u.tap(cancel,wasOn?stop:start);await u.wait(code);
  receiptCode(s);
  s.voiceWasOn=undefined;
  s.evidence='切回收款号时语音提醒为'+(on?'开启':'关闭')+'，已核实恢复为'+(wasOn?'开启':'关闭')+'。到账时收款号已退出，实际声音未验证。';
}
