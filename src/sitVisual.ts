import {spawnSync} from 'node:child_process';
import {deviceScreenshot} from './device.ts';
import {guard,type SitDevice} from './sitDevice.ts';

// 登记机型上有些自绘区域不进控件树。只比较固定区域，不缓存屏幕或输出像素。
export function visualMatch(u:SitDevice,kind:'amount'|'quick'|'empty'|'quota'|'signedVirtual'){
  const {marks,signedVirtual}=u.calibration;
  const page=kind==='quota'?'H5Activity':kind==='amount'?'SendRedPacketActivity':'SubWalletManagerHomeActivity';
  if(kind==='signedVirtual'&&!signedVirtual)return false;
  const regions=kind==='signedVirtual'&&signedVirtual?[marks.heading,signedVirtual.summary,signedVirtual.row]:
    kind==='quota'?[marks.quotaNumbers,marks.quotaDelete]:kind==='amount'?[marks.keypad]:kind==='empty'?[marks.empty]:[marks.heading,marks.available,marks.browse,marks.enable];
  guard(u.focus.endsWith(page)&&u.ctx.activity(true)===u.focus,'画面校验前页面不一致');
  const shot=deviceScreenshot(u.serial);
  guard(shot.ok&&shot.png,'无法读取固定区域');
  try{
    const result=spawnSync('python',['-X','utf8','-c',`import io,json,sys,hashlib
from PIL import Image
im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('L')
def match(r):
    area=im.crop(tuple(r[:4]))
    if r[5:]==['text']: area=area.point(lambda p:255 if p>128 else 0)
    return hashlib.sha256(area.tobytes()).hexdigest()==r[4]
print(int(im.size==(int(sys.argv[2]),int(sys.argv[3])) and all(match(r) for r in json.loads(sys.argv[1]))))`,
      JSON.stringify(regions),String(u.view.width),String(u.view.height)],
      {input:shot.png,timeout:9000,windowsHide:true,encoding:'utf8'});
    guard(result.status===0&&u.ctx.activity(true)===u.focus,'无法校验固定区域，请检查 Python、Pillow 和应用前台');
    return result.stdout.trim()==='1';
  }finally{shot.png.fill(0);}
}
