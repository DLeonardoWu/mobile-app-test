import type {Scenario} from './independentRun.ts';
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
async function open(s:Session){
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
async function setAmount(s:Session){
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
  await u.tap(button,code,1100);await u.wait('设置金额',code);
  receiptCode(s);created.delete(s);
  s.evidence='固定收款金额回显 0.01 元，清除后回到未指定金额状态。无人扫码，未收款。';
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
async function refreshCheck(s:Session){
  const u=s.ui;
  const startTime=Date.now(),first=pattern(s);
  await sleep(1250);check(first===pattern(s),'首屏收款码未稳定');
  const at=async(seconds:number)=>{
    await sleep(Math.max(0,startTime+seconds*1000-Date.now()));
    await u.refresh(0);return pattern(s);
  };
  const before=await at(40);
  guard(Date.now()-startTime<58000&&before===first,'刷新前画面已变化或取样超时');
  const after=await at(62);
  check(after!==before,'超过一分钟收款码画面仍未变化');
  await sleep(1300);check(pattern(s)===after,'刷新后画面未稳定');
  s.evidence='前 40 秒两次采样一致，约一分钟后码区图案变化且复读稳定。未验证旧码过期或重扫。';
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
export async function voiceCheck(s:Session){
  const u=s.ui;
  const wasOn=await readVoice(s);
  if(wasOn){
    await u.tap(cancel,stop);await u.wait(code);
    check(await readVoice(s),'未再次读到已开启的收钱提醒');
    await u.tap(cancel,stop);await u.wait(code);
    s.evidence='收钱到账语音提醒已开启，重进状态一致，未修改。未验证到账声音。';
    return;
  }
  guard(!s.journal.started&&s.origin===s.target,'语音设置只在当前登记的实名钱包验证');
  s.journal.begin(s.runId,s.id,'VOICE0');
  s.changed=true;
  try{
    await u.tap(start,cancel,1450);
    await u.wait(code);
    check(await readVoice(s),'开启后未显示关闭语音提醒入口');
  }finally{
    u.read();
    if(await readVoice(s)){
      await u.tap(stop,cancel,1400);await u.wait(code);
      check(!(await readVoice(s)),'收钱到账语音提醒未恢复为关闭');
    }
    guard(!voiceMenu(u),'未确认原始语音状态');
    await u.tap(cancel,start);await u.wait(code);
    receiptCode(s);s.changed=false;
  }
  s.evidence='开启收钱到账语音提醒，重进核实，关闭后再次确认原状态。未扫码或验证实际播报。';
}
const collect:Scenario={
  sensitive:['inspect','exercise'],
  inspect:open,
  async exercise(s){
    if(s.id==='CASE-128'){
      await close(s);await open(s);
      s.evidence='两次打开的收钱页均为原浙商银行钱包，未指定金额，可设置金额并查看收款记录，未扫码收款。';
    }else if(s.id==='CASE-129')await setAmount(s);
    else if(s.id==='CASE-130')await refreshCheck(s);
    else if(s.id==='CASE-131')await voiceCheck(s);
    else guard(false,'未登记收钱用例');
    await close(s);
  }
};
export const collectionScenarios:Record<string,Scenario>={
  'CASE-128':collect,'CASE-129':collect,'CASE-130':collect,'CASE-131':collect
};
