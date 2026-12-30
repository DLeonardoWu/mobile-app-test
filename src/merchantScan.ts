import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {assetsDir} from './assetlib.ts';
import {adbCmd,deviceScreenshot} from './device.ts';
import {runCmd} from './util.ts';
import {guard,type SitDevice} from './sitDevice.ts';
import {sleep} from './executor.ts';
import {withReader} from './scanTransfer.ts';
import {flatAll} from './replayRun.ts';

const name='SIT-Weifutong-Merchant-QR.jpg',dir='/sdcard/Pictures/MTest-SIT';
const original='5bc87d422c0fa3568f09dcb3449268ea2921a4f7a43609432438de46af3ce859';
const picker='com.android.providers.media.module/com.android.providers.media.photopicker.PhotoPickerGetContentActivity';
// 用户指定的静态主扫码。不同于首页短时收钱码或商户 POS 被扫码。
export function installMerchantCode(u:SitDevice){
  const src=join(assetsDir(),'apps','cn.gov.pbc.dcep','merchants',name),dest=dir+'/'+name;
  guard(createHash('sha256').update(readFileSync(src)).digest('hex')===original,'威富通 SIT 商户码原件已变化，须重新登记');
  const args=['-s',u.serial];
  if(u.shell('if [ -e '+dest+' ]; then echo present; else echo absent; fi')==='absent'){
    u.shell('mkdir','-p',dir);
    guard(runCmd(adbCmd(),[...args,'push',src,dest]).ok,'商户码写入相册失败');
  }
  guard(u.shell('sha256sum',dest).split(/\s/)[0]===original,'同名商户码内容不符，未覆盖或选取');
  const indexed=()=>u.shell(`content query --uri content://media/external/images/media --projection _id:_size --where "_display_name='${name}' AND relative_path='Pictures/MTest-SIT/'"`);
  if(!indexed().includes('_id='))u.shell('am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+dest);
  return indexed;
}

// 按缩略图里的二维码内容找图，禁止按“第一张”猜选或在报告里写出码值。
export function merchantPoint(xml:string,png:Buffer){
  const cells=flatAll(xml).filter(({node:{attrs:a}})=>a.package==='com.android.providers.media.module'&&
    a.class==='android.widget.FrameLayout'&&a.clickable==='true'&&a['content-desc']?.startsWith('拍摄于'))
    .map(n=>n.bounds).filter(([l,t,r,b])=>l>=0&&t>0&&Math.abs((r-l)-(b-t))<=2);
  guard(cells.length,'相册无可确认的完整缩略图');
  const scan=spawnSync('python',['-c',`import io,sys,hashlib,json,zxingcpp
from PIL import Image
im=Image.open(io.BytesIO(sys.stdin.buffer.read()))
for i,rect in enumerate(json.loads(sys.argv[1])):
 codes=zxingcpp.read_barcodes(im.crop(rect))
 if len(codes)==1 and str(codes[0].format)=='QR Code' and hashlib.sha256(codes[0].bytes).hexdigest()=='020b33041c85f16fad6375ee4c73e79db512fafa836d1dae636fe88878531d91':print(i)`,JSON.stringify(cells)],
    {input:png,windowsHide:true,encoding:'utf8',timeout:6000});
  guard(scan.status===0&&/^\d+$/.test(scan.stdout.trim()),'未在可见相册中找到唯一的威富通 SIT 商户码，未选择其他图片');
  const [l,t,r,b]=cells[Number(scan.stdout.trim())];
  return [Math.floor((l+r)/2),Math.floor((t+b)/2)] as const;
}

export async function scanWeifutong(u:SitDevice){
  u.uniqueWallet();
  const indexed=installMerchantCode(u);
  await sleep(700);
  guard(/^Row: 0 _id=\d+, _size=604844$/.test(indexed()),'商户码未收录到相册');
  await withReader(u,async()=>{
    await u.tap('#ll_scan','#ll_pay_and_collect',1000);
    guard(u.focus.endsWith('DcepScanActivity')&&u.one('#scan_iv_album').label==='从相册中选择二维码','未进入扫一扫');
    u.touch(u.one('#scan_iv_album'));await sleep(1550);
    guard(u.fastSnapshot&&u.ctx.activity(true)===picker,'未打开系统相册');
    const xml=await u.fastSnapshot(),shot=deviceScreenshot(u.serial);
    guard(shot.ok&&shot.png,'无法核实相册缩略图');
    try{
      const [x,y]=merchantPoint(xml,shot.png);
      guard(u.ctx.activity(true)===picker&&xml===await u.fastSnapshot(),'图库发生变化，未选图');
      u.shell('input','tap',String(x),String(y));
    }finally{shot.png.fill(0);}
    await u.refresh(2200);
  });
  await u.refresh(1200);
}
