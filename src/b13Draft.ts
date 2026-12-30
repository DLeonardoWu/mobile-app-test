import {guard,check,type SitDevice} from './sitDevice.ts';
import type {DataItem} from './data.ts';
import type {Session} from './sitRun.ts';
import {spawnSync} from 'node:child_process';
import {deviceScreenshot} from './device.ts';
import {visualMatch} from './sitVisual.ts';
import {packetParties} from './b13Plan.ts';
import {trialAccount} from './b12Live.ts';

const exclusive='专属红包',phone='#et_exclusive_red_packet_account',amount='#et_exclusive_red_packet_amount';
const total='#tv_exclusive_red_packet_total_amount',send='#btn_send_exclusive_red_packet';
const target=(u:SitDevice,b:DataItem)=>u.one(phone).label.replace(/\D/g,'')===b.fields.phone;

function editor(u:SitDevice){
  guard(u.focus.endsWith('SendRedPacketActivity')&&u.has(phone,amount,total,exclusive,'群红包')&&
    u.one(exclusive).attrs.selected==='true'&&u.one('群红包').attrs.selected!=='true'&&
    u.one(send).label==='塞进红包','未确认专属红包编辑页');
}
export function packetDraft(u:SitDevice,b:DataItem,yuan=false){
  editor(u);
  const value=yuan?'1.00':'0.01';
  guard(target(u,b)&&u.one(amount).label===value&&u.one(total).label===value&&
    u.has('红包总金额'+value+'元')&&u.one(send).attrs.enabled==='true','专属红包的联系人或合计金额不符');
}
export async function packetMinimum(s:Session,yuan=false){
  const u=s.ui,anonymous=s.id==='CASE-151',b=trialAccount(u,packetParties(s.id)[1]);
  const funded=s.id==='CASE-144'&&yuan;
  guard(u.calibration.id==='vivo-v2133a-4239'&&(funded?s.target===trialAccount(u,'6848')&&s.targetBalance>0&&s.targetBalance<100:
    s.target===trialAccount(u,anonymous?'5486':'6848')&&s.targetBalance>=1),
    '需指定的浙商测试钱包与已校准的金额键盘');
  if(u.one(exclusive).attrs.selected!=='true')await u.tap(exclusive,'红包规则',1100);
  editor(u);
  guard(u.one(phone).label==='发给谁'&&u.one(amount).label==='填写金额'&&u.one(total).label==='0.00','红包草稿不为空');
  await u.tap(phone,exclusive,1150);
  // 有最近联系人时，软键盘会把底部按钮顶出可见区。仅在已选中专属红包的空输入框中输入号码。
  guard(u.focus.endsWith('SendRedPacketActivity')&&u.one(exclusive).attrs.selected==='true'&&
    u.one(phone).attrs.focused==='true'&&u.one(phone).label==='发给谁','未确认专属红包手机号焦点');
  u.input('text',b.fields.phone);await u.refresh(1200);
  guard(target(u,b),'输入的手机号与专用账号不符');
  await u.tap(amount,exclusive,1150);editor(u);
  guard(target(u,b)&&u.one(amount).attrs.focused==='true'&&u.one(amount).label==='填写金额'&&
    u.one(send).bounds[3]<u.calibration.amount.top&&visualMatch(u,'amount'),'未确认金额焦点及键盘');
  if(yuan){
    await u.keys('amount','1.00');await u.refresh(1100);packetDraft(u,b,true);
    guard(visualMatch(u,'amount')&&u.one(amount).attrs.focused==='true','无法确认键盘收起位置');
    u.tapPoint(u.calibration.funds!.dismiss);await u.refresh(1100);packetDraft(u,b,true);
    guard(u.one(amount).attrs.focused==='false','金额键盘未收起');
    return;
  }
  await u.keys('amount','0.01');
  // 提示只显示约两秒，不在无障碍树中。先保留原帧，再回读联系人和金额。
  const shot=deviceScreenshot(u.serial);
  guard(shot.ok&&shot.png,'未取得专属红包金额提示原图');
  try{
    await u.refresh(1700);packetDraft(u,b);
    s.captureVerifiedFrame('单人红包金额下限',shot.png);
    check(minimumNotice(shot.png),'未确认单人红包一元下限的提示文字，未发放');
    s.evidence='专属红包草稿 0.01 元，真机提示“单人红包金额不可低于1元”。未发放或领取。';
  }finally{shot.png.fill(0);}
}

// 和 sitVisual 一样，只比较登记机型上文字区域的二值像素，手机号不在校验范围内。
export function minimumNotice(png:Buffer){
  const r=spawnSync('python',['-X','utf8','-c',`import io,sys,hashlib
from PIL import Image
im=Image.open(io.BytesIO(sys.stdin.buffer.read()))
if im.size!=(1080,2376): sys.exit(1)
t=im.crop((290,122,817,211)).convert('L').point(lambda p:255 if p>128 else 0)
print(hashlib.sha256(t.tobytes()).hexdigest())`],{input:png,timeout:9000,windowsHide:true,encoding:'utf8'});
  return r.status===0&&r.stdout.trim()==='11306a4044773c0322f6af856f8fe7f5286c069dd96ef7940fe36d11138b32f4';
}
