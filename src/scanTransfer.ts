import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
import {adbCmd,deviceScreenshot} from './device.ts';
import {runCmdRaw} from './util.ts';
import {sleep} from './executor.ts';
import {flatAll} from './replayRun.ts';
import {guard,check,SitStop,type SitDevice} from './sitDevice.ts';
import type {Session} from './sitRun.ts';
import {loadConventions,loadData,saveData,type DataItem} from './data.ts';
import {LiveBook} from './b04Book.ts';
import {transferResult} from './b04Live.ts';
import {trialAccount,registeredLogin} from './b12Live.ts';
import {scanTrial} from './b12Plan.ts';
import {openCollection,receiptCode,setCollectionCent,leaveCollection,enableVoice,restoreVoice,refreshCheck} from './scenarioCollect.ts';
import {mediaRows} from './notifications.ts';
import {openRecords,exitReceipt,receiptRow,verifyReceiptDetail,transferProof} from './fundsRun.ts';

const picker='com.android.providers.media.module/com.android.providers.media.photopicker.PhotoPickerGetContentActivity';
const format=(n:number)=>(n/100).toFixed(2);
const digest=(buf:Buffer)=>createHash('sha256').update(buf).digest('hex');

// 普通 adb 每次读树都重新启动 UIAutomator，实测 83.7 秒选图已过期。
// 仅从出码到选图连续读前台窗口。关闭后恢复完整窗口读取，验密时需同时校验底层订单。
const reader=String.raw`
import sys,os,random,uuid,json,subprocess
import uiautomator2 as ua
import zxingcpp
from PIL import Image
serial,adb=sys.argv[1:]
path='/data/local/tmp/mtest-qr-'+uuid.uuid4().hex+'.apk'
os.environ['U2_APK_PATH']=path
d=None
try:
 d=ua.connect(serial,port=random.randint(35500,48000))
 print('ready',flush=True)
 for line in sys.stdin:
  if line.strip()!='read': break
  print(json.dumps(d.dump_hierarchy(root_in_active=True)),flush=True)
finally:
 try:
  if d: d.stop_uiautomator()
 finally:
  subprocess.run([adb,'-s',serial,'shell','rm','-f',path],check=True)
`;
export async function withReader(u:SitDevice,task:()=>Promise<void>){
  const proc=spawn('python',['-X','utf8','-u','-c',reader,u.serial,adbCmd()],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
  const exited=new Promise<number|null>(resolve=>{
    proc.once('error',()=>resolve(null));
    proc.once('close',code=>resolve(code));
  });
  proc.stdin.on('error',()=>{}); // 子进程中止时由读端的 EOF 统一停止操作。
  async function next(){
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      const r=await Promise.race([lines.next(),new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(new SitStop('快速读屏超时，未继续扫码')),15000);
      })]);
      guard(!r.done,'无法启动或继续快速读屏，请检查 Python、uiautomator2、Pillow 和 zxingcpp');
      return r.value;
    }finally{clearTimeout(timer);}
  }
  try{
    guard(await next()==='ready','快速读屏未就绪');
    u.fastSnapshot=async()=>{
      proc.stdin.write('read\n');
      const xml=JSON.parse(await next());
      guard(typeof xml==='string'&&xml.includes('<hierarchy')&&xml.length<3200000,'未读到本次前台窗口');
      return xml;
    };
    await task();
  }finally{
    u.fastSnapshot=undefined;
    proc.stdin.end();
    const timer=setTimeout(()=>proc.kill(),12000);
    const code=await exited;clearTimeout(timer);
    guard(code===0,'快速读屏服务未正常结束，未继续付款');
  }
}

const photos=(u:SitDevice,from:number)=>mediaRows(u.shell('content query --uri content://media/external/images/media --projection _id:date_added:width:height:_size --where "date_added>='+from+'"'));
function readPhoto(u:SitDevice,item:ReturnType<typeof mediaRows>[number]){
  const result=runCmdRaw(adbCmd(),['-s',u.serial,'exec-out','content','read','--uri','content://media/external/images/media/'+item.id]);
  guard(result.ok&&result.buffer.length===item.bytes&&item.bytes>1000,'未确认本次新增图片内容');
  return result.buffer;
}
// 仅在原控件区域识别到唯一二维码时生成脱敏证据，不输出码值。
function maskedCollection(buf:Buffer,rect:readonly number[]){
  const result=spawnSync('python',['-c',`import io,sys,zxingcpp
from PIL import Image
im=Image.open(io.BytesIO(sys.stdin.buffer.read()))
codes=zxingcpp.read_barcodes(im)
l,t,r,b=map(int,sys.argv[1:])
if len(codes)!=1 or str(codes[0].format)!='QR Code': sys.exit(1)
p=codes[0].position
if not all(l<=a.x<=r and t<=a.y<=b for a in (p.top_left,p.top_right,p.bottom_left,p.bottom_right)): sys.exit(1)
im.paste('black',(l,t,r,b))
im.save(sys.stdout.buffer,format='PNG')`,...rect.map(String)],{input:buf,windowsHide:true,timeout:5500,maxBuffer:8*1024*1024});
  return result.status===0&&result.stdout.length>1000?result.stdout:undefined;
}
// 控件已经出现时码图仍可能正在加载。先检查内存帧，避免把空白占位图写进相册。
async function readyCode(s:Session,fixed:boolean){
  const u=s.ui;
  for(let i=0;i<4;i++){
    await u.refresh(750);
    const rect=receiptCode(s,fixed);
    const shot=deviceScreenshot(u.serial);
    guard(shot.ok&&shot.png&&u.ctx.activity(true)===u.focus,'收钱页取样失败');
    try{
      const masked=maskedCollection(shot.png,rect);
      if(masked)return {rect,masked};
    }finally{shot.png.fill(0);}
  }
  throw new SitStop('收款二维码未加载完成，未截屏和切号');
}
async function saveCollection(s:Session,fixed:boolean){
  const u=s.ui,{rect}=await readyCode(s,fixed);

  const from=Number(u.shell('date','+%s'));
  guard(Number.isSafeInteger(from)&&Math.abs(Date.now()-from*1000)<7000&&!photos(u,from).length,'手机时间偏差或相册有并发写入');
  const start=Date.now();
  u.input('keyevent','KEYCODE_SYSRQ');
  await sleep(1150);
  let rows=photos(u,from);
  if(!rows[0]?.bytes){await sleep(880);rows=photos(u,from);}
  const item=rows[0];
  guard(rows.length===1&&item.time>=from&&item.width===u.view.width&&item.height===u.view.height,'未确认本次唯一新增的系统截屏');
  const buf=readPhoto(u,item);
  try{
    const masked=maskedCollection(buf,rect);
    guard(masked,'原收钱区域没有唯一可读二维码，未切号');
    s.captureVerifiedFrame('收钱页及金额状态，二维码已遮挡',masked);
    return {start,from,item,hash:digest(buf)};
  }finally{buf.fill(0);}
}
type Saved=Awaited<ReturnType<typeof saveCollection>>;

export function firstPhoto(xml:string,epoch:number,newer?:number):readonly [number,number]{
  const nodes=flatAll(xml).filter(n=>n.node.attrs.package==='com.android.providers.media.module');
  const tiles=nodes.filter(({node:{attrs:a}})=>a.class==='android.widget.FrameLayout'&&a.clickable==='true'&&a['content-desc']?.startsWith('拍摄于'))
    .sort((a,b)=>a.bounds[1]-b.bounds[1]||a.bounds[0]-b.bounds[0]);
  guard(tiles.length&&nodes.some(n=>n.node.attrs.text==='最近'),'不是系统相册最近图片列表');
  if(newer!==undefined){
    firstPhoto(xml,newer);
    guard(newer-epoch>=60&&tiles.length>=2&&tiles[1].bounds[1]===tiles[0].bounds[1]&&
      Math.abs(tiles[1].bounds[0]-tiles[0].bounds[2])<20,'未用旧图与已付款图不是连续的两张截图');
  }
  const {node,bounds:[l,t,r,b]}=tiles[newer===undefined?0:1];
  const time=node.attrs['content-desc'].match(/(\d{4})年(\d{1,2})月(\d{1,2})日\s*(上午|下午|晚上|中午|凌晨|早上)?\s*(\d{1,2}):(\d{2})/);
  guard(time&&(newer!==undefined||l===0)&&t>0&&b<2250&&Math.abs((r-l)-(b-t))<=2,'相册媒体项的类型或位置不符');
  const hour=time[4]?(+time[5]%12+(/下午|晚上|中午/.test(time[4])?12:0)):+time[5];
  const at=Date.UTC(+time[1],+time[2]-1,+time[3],hour-8,+time[6]);
  guard(Math.abs(at-epoch*1000)<62000,'相册图片拍摄时间不匹配');
  return [(l+r)>>1,(t+b)>>1] as const;
}

async function pickSaved(u:SitDevice,saved:Saved,probe?:'repeat'|'expired',newer?:Saved){
  await u.tap('#ll_scan','#ll_pay_and_collect',650);
  guard(u.focus.endsWith('DcepScanActivity')&&u.one('#scan_iv_album').label==='从相册中选择二维码','未确认扫一扫相册入口');
  u.touch(u.one('#scan_iv_album'));await sleep(950);
  guard(u.fastSnapshot&&u.ctx.activity(true)===picker,'未打开已登记的系统相册');
  const point=firstPhoto(await u.fastSnapshot(),saved.item.time,newer?.item.time);
  const rows=photos(u,saved.from).sort((a,b)=>a.time-b.time);
  guard(rows.length===(newer?2:1)&&rows[0].id===saved.item.id&&(!newer||rows[1].id===newer.item.id),
    '保存后图库有其他新增或图片已消失，未选图');
  const buf=readPhoto(u,rows[0]);
  try{guard(digest(buf)===saved.hash,'原收款截图内容已变，未选图');}
  finally{buf.fill(0);}
  guard(u.ctx.activity(true)===picker,'系统相册窗口已变化');
  const elapsed=Date.now()-saved.start;
  u.shell('input','tap',...point.map(String));
  await u.refresh(1800);
  await u.until(()=>u.focus.endsWith('ScanTransferMoneyActivity')||u.has('~已过期'),'未进入扫码转钱包，不重扫',4);
  if(!probe)guard(!u.has('~已过期'),'收钱码已过期，未发起付款');
  return (elapsed/1000).toFixed(1);
}

const editable='#et_transfer_money_editable_amount',locked='#tv_transfer_money_fixed_amount';
export function scanDraft(u:SitDevice,fixed:boolean,typed=false){
  guard(u.focus.endsWith('ScanTransferMoneyActivity')&&u.has('转钱包','已实名','个人钱包','收钱方是浙商银行钱包')&&
    u.one('#tv_transfer_money_wallet_nickname').label==='浙商银行钱包','扫码结果非本行实名个人钱包');
  if(fixed){
    guard(!u.has(editable)&&u.one(locked).label==='0.01'&&u.one('#btn_transfer_money_confirm').label==='确认付钱','未带出固定一分钱金额');
  }else{
    guard(!u.has(locked)&&u.one(editable).attrs.focused==='true'&&u.one(editable).label===(typed?'0.01':'')&&
      u.has(typed?'~正在编辑，0.01元':'正在编辑，请输入金额'),'输入框、金额或焦点不符');
  }
}
export function scanCashier(u:SitDevice,payer:DataItem,before:number,pin=false){
  guard(u.focus.endsWith('CashierMainActivity')&&u.one('#cashier_payee_name').label==='向 浙商银行钱包 付款'&&
    u.one('#cashier_main_amount').label==='0.01'&&u.one('#cashier_tv_payer_wallet_name').label==='浙商银行钱包'&&
    u.one('#cashier_tv_payer_wallet_id').label==='('+payer.fields.phone.slice(-4)+')'&&
    u.one('#cashier_tv_payer_wallet_extra').label.replace(/\s/g,'')==='可用'+format(before)+'元'&&before>=1&&
    !['银行卡','储蓄卡','信用卡','指纹','人脸','错误','剩余次数','过期'].some(t=>u.has('~'+t)),'收款方、金额、付款账号、余额或验证方式不符');
  guard(pin?u.has('请输入钱包支付密码','#cashier_main_cl_pwd_root_view')&&u.one('#cashier_pwd_password_input').label==='密码输入栏'&&
    u.one('#cashier_pwd_amount').label==='0.01':!u.has('~密码')&&u.one('#cashier_main_bt_next').label==='立即转钱','未核实本笔扫码订单的确认状态');
}

// 付款方 H5 的时间轴和流水号有时不在控件树中。以收入详情中可读的流水号为基准，
// 在两张原图比对同一行的完整字形，容许右下角 H5 浮层引入的少量抗锯齿差异。
export function matchSerial(out:Buffer,received:Buffer){
  const result=spawnSync('python',['-c',`from PIL import Image,ImageChops
import io,sys
def row(raw):
 im=Image.open(io.BytesIO(raw))
 if im.size!=(1080,2376): sys.exit(1)
 strip=im.convert('L').crop((460,1380,1020,2210)).point(lambda x:255 if x<75 else 0)
 rows=[]
 top=None
 for y in range(strip.height):
  if strip.crop((0,y,strip.width,y+1)).getbbox():
   if top is None: top=y
  elif top is not None:
   area=strip.crop((0,top,strip.width,y))
   l,_,r,_=area.getbbox()
   if 30<=y-top<=34 and 445<=r-l<=524 and r>=540 and l>15:
    rows.append(area)
   top=None
 if len(rows)!=1: sys.exit(2)
 return rows[0]
data=sys.stdin.buffer.read()
n=int(sys.argv[1])
a,b=row(data[:n]),row(data[n:])
if a.size!=b.size or ImageChops.difference(a,b).histogram()[255]>32: sys.exit(3)
print('match')`,String(out.length)],{input:Buffer.concat([out,received]),encoding:'utf8',windowsHide:true,timeout:6000});
  return result.status===0&&result.stdout.trim()==='match';
}
function detailFrame(u:SitDevice){
  guard(u.focus.endsWith('H5Activity')&&u.has('交易详情')&&u.ctx.activity(true)===u.focus,'非本单交易详情');
  const shot=deviceScreenshot(u.serial);
  guard(shot.ok&&shot.png&&u.ctx.activity(true)===u.focus,'交易凭证取图失败');
  return shot.png;
}
async function recordDetail(u:SitDevice,w:DataItem,balance:number,incoming:boolean,since:number){
  const kind=incoming?'二维码收钱-来自':'扫码付钱-付给';
  u.expectHome(w,balance);
  await openRecords(u,w,true);
  const rows=()=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&receiptRow(n.label,kind,incoming,balance,since));
  await u.until(()=>rows().length>0,'未匹配本笔扫码收支时间、金额和余额');
  const options=rows();
  guard(options.length===1,'本次扫码收支记录不唯一');
  u.touch(options[0]);await u.refresh(1700);
  await u.until(()=>u.has('交易详情','~'+kind,incoming?'~收入':'~支出','~余额'),'扫码交易详情未加载完整',5);
}
async function payerProof(s:Session,before:number,since:number){
  const u=s.ui;
  await recordDetail(u,s.target,before-1,false,since);
  try{
    guard(u.has('~扫码付钱-付给浙商银行钱包')&&u.nodes.some(n=>/^支出0\.01元$/.test(n.label.replace(/\s/g,'').replace('点','.')))&&
      u.nodes.some(n=>/^余额[0-9,.]+元$/.test(n.label.replace(/\s/g,'').replace('点','.'))&&
        Math.round(+n.label.replace(/[\s,余额元]/g,'').replace('点','.')*100)===before-1),'支出详情未匹配收款人、金额和余额');
    await u.swipe(true,'交易详情');
    if(u.has('查看更多'))await u.tap('查看更多','交易详情');
    const img=detailFrame(u);
    s.captureVerifiedFrame('付款方扫码支出凭证及流水号',img);
    s.evidence='唯一扫码支出 0.01 元，交易时间、付款后余额相符。已取流水号画面待双方核对。';
    return img;
  }finally{await exitReceipt(u);u.expectHome(s.target,before-1);}
}
async function receiverProof(s:Session,out:Buffer,since:number){
  const u=s.ui,balance=s.originBalance+1;
  await recordDetail(u,s.origin,balance,true,since);
  try{
    const proof=await verifyReceiptDetail(u,s.origin,'二维码收钱-来自',true,balance,since);
    if(!u.has('查看更多')&&!u.has('~流水号'))await u.swipe(true,'当前状态');
    if(u.has('查看更多'))await u.tap('查看更多','凭证号');
    guard(u.has('~二维码收款','交易成功','~流水号'),'收入未显示二维码收款成功和流水号');
    const tx=transferProof(u.nodes.map(n=>n.label),false);
    const frame=detailFrame(u);
    s.captureVerifiedFrame('二维码收钱收入、交易状态和流水号',frame);
    guard(matchSerial(out,frame),'未核实双方同一流水号，请核对两张原图，禁止补付');
    s.evidence='6848 收入 0.01 元，余额 '+format(s.originBalance)+' → '+format(balance)+' 元。付款与收款详情流水号一致。';
    return digest(Buffer.from(tx+proof));
  }finally{await exitReceipt(u);u.expectHome(s.origin,balance);}
}

// 页面验收和记账均完成才同步专用测试数据。运行期间有人修改同一余额时保留其改动。
function updateBalances(s:Session,payer:DataItem,before:number){
  const items=loadData();
  for(const [account,value] of [[s.origin,s.originBalance+1],[payer,before-1]] as const){
    const item=items.find(a=>a.id===account.id);
    guard(item&&item.verified&&!item.skip&&item.fields.walletId===account.fields.walletId&&
      item.fields.balance===account.fields.balance,'登记资料已变化，无法同步余额');
    item.fields.balance=format(value);
  }
  saveData(items);
}
async function restoreBeforePayment(s:Session){
  const u=s.ui;
  if(u.ctx.activity(true)===picker){u.shell('input','keyevent','KEYCODE_BACK');await u.refresh(1000);}
  else await u.refresh(0);
  if(s.journal.started&&u.focus.endsWith('PreLoginActivity')&&u.has('手机号登录','密码登录')&&
    !u.has('~错误')&&!u.has('~频繁')&&s.target===s.origin){
    // 已经退出，但退出后的读屏中断。只恢复原账号，不再发起付款方登录。
    await registeredLogin(u,s.origin,true);
    u.expectHome(s.origin,s.originBalance);
    return;
  }
  if(u.has('已过期，请提示对方刷新二维码','重新扫码'))await u.tap('重新扫码','已过期，请提示对方刷新二维码');
  if(u.focus.endsWith('CashierMainActivity')&&u.has('立即转钱')&&!u.has('~密码'))await u.tap('#cashier_main_iv_close','立即转钱');
  if(u.focus.endsWith('ScanTransferMoneyActivity')&&u.has('转钱包'))await u.tap('#iv_transfer_money_amount_back','转钱包');
  if(u.focus.endsWith('DcepScanActivity')&&u.has('扫一扫'))await u.tap('#scan_iv_close','扫一扫');
  if(s.id==='CASE-131'&&u.has('#common_view_dialog_fragment_item_cancel')&&
    (u.has('开启收钱到账语音提醒')||u.has('关闭收钱到账语音提醒')))await u.tap('取消','取消');
  if(u.has('收款二维码')||u.focus.endsWith('CollectSetAmountActivity'))await leaveCollection(s);
  if(u.has('软钱包','#nav_home_item'))await u.fromMy();
  if(u.has('退出登录','账号与安全')&&!u.has('取消')){await u.back('退出登录');await u.fromMy();}
}

// 两次复扫只观察结果，付款操作只在 runCollection 的主流程中执行一次。
// 过期验证使用刷新前留下的未付原图，避免把已使用的提示当成超时。
export function expiryNotice(u:SitDevice){
  return u.has('已过期，请提示对方刷新二维码','重新扫码')&&!u.has('转钱包')&&!u.has('立即转钱');
}
async function checkOldCodes(s:Session,original:Saved,paid:Saved){
  const u=s.ui;
  await withReader(u,async()=>{
    for(const key of ['repeat','expired'] as const){
      const old=key==='expired',photo=old?original:paid;
      await s.stage(key,async()=>{
        if(old)await sleep(Math.max(0,photo.start+121000-Date.now()));
        await u.refresh(0);u.expectHome(s.target,s.targetBalance);
        const at=await pickSaved(u,photo,key,old?paid:undefined);
        const expired=expiryNotice(u);
        if(!expired)scanDraft(u,false);
        s.captureCheckpoint(expired?'已过期，请提示对方刷新二维码':'已付原图重扫后金额仍为空，未再次付款');
        s.evidence=(old?'未付款的刷新前原图':'已付原图')+'，截屏至本次选图 '+at+' 秒。'+
          (expired?'显示“已过期，请提示对方刷新二维码”和“重新扫码”。':'仍可进入转钱包，未输入金额。');
        await restoreBeforePayment(s);
        await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
        if(old)check(+at>=120&&expired,'未用收钱码已保存 '+at+' 秒，未核实过期提示');
        s.evidence+='未新增扣款。';
      });
    }
  });
}

export async function runCollection(s:Session){
  const {ui:u,id,origin:a}=s,fixed=id==='CASE-129';
  let payer!:DataItem,book!:LiveBook,saved!:Saved,debited!:Buffer;
  let before=0,since=0,proof='';
  let original:Saved|undefined;
  await s.stage('owner',async()=>{
    guard(scanTrial(id)&&s.options.confirmBusiness===id&&!s.options.focusRetries&&
      u.calibration.id==='vivo-v2133a-4239'&&a===trialAccount(u,'6848'),'需单独确认本笔扫码转钱，从 6848 开始');
    payer=trialAccount(u,'6962');
    u.loginReady(a);u.loginReady(payer);
    guard(/^\d{6}$/.test(payer.fields.payPwd)&&payer.fields.payPwd===loadConventions().payPwd,'缺少登记的支付资料');
    book=new LiveBook(id,s.runId,payer.fields.walletId,s.options.previousChecked);book.check();
    u.expectHome(a,s.originBalance);
    s.evidence='收款方 6848 初始余额 '+format(s.originBalance)+' 元。本轮仅允许付款方 6962 扫码转入一分。';
  });
  try{
    if(id==='CASE-130'){
      await s.stage('original',async()=>{
        await openCollection(s);
        original=await saveCollection(s,false);
        s.evidence='记录刷新前未使用的无定额原图，保留在本机相册。';
      },true);
      await s.stage('refresh',async()=>{
        await refreshCheck(s);
        const {masked}=await readyCode(s,false);
        s.captureVerifiedFrame('稳定刷新后的收钱页，二维码已遮挡',masked);
        await leaveCollection(s);u.expectHome(a,s.originBalance);
      },true);
    }
    if(id==='CASE-131')await s.stage('voice',async()=>{
      await openCollection(s);await enableVoice(s);await leaveCollection(s);
      u.expectHome(a,s.originBalance);
    },true);
    await withReader(u,async()=>{
      await s.stage('amount',async()=>{
        await openCollection(s);
        if(fixed)await setCollectionCent(s);
        saved=await saveCollection(s,fixed);
        s.evidence=(fixed?'收款码固定 0.01 元。':'收钱页未指定金额。')+'已核实新截屏中仅有一个二维码，位于本次收钱区域。';
      },true);
      await s.stage('switch',async()=>{
        receiptCode(s,fixed);
        await u.tap('#title_left_ly','收款二维码',1000);
        await u.waitFront(a);u.expectHome(a,s.originBalance);
        if(!s.journal.started)s.journal.begin(s.runId,id,'SWITCH');
        else guard(id==='CASE-131'&&s.voiceWasOn!==undefined,'切号恢复状态不符');
        await u.logout(a);
        s.target=payer;
        await registeredLogin(u,payer,true);
        before=s.targetBalance=u.balance();u.expectHome(payer,before);
        guard(before>=1,'付款钱包不足一分，禁止使用银行卡补足');
        s.evidence='已切至 6962，实测余额 '+format(before)+' 元。';
      },true);
      await s.stage('scan',async()=>{
        const seconds=await pickSaved(u,saved);
        scanDraft(u,fixed);
        s.evidence='媒体编号、时间和图片内容均匹配，截屏至选图 '+seconds+' 秒。'+(fixed?'自动带入固定金额 0.01 元，不可编辑。':'付款方金额框为空且可编辑。');
      });
    });
    await s.stage('entry',async()=>{
      u.read();scanDraft(u,fixed);
      if(fixed)await u.tap('#btn_transfer_money_confirm','转钱包',1400);
      else{
        await u.keys('amount','0.01');await u.refresh(950);scanDraft(u,false,true);
        s.captureCheckpoint('付款方输入一分钱并回读');
        u.tapPoint(u.calibration.points.collectConfirm);await u.refresh(1400);
      }
      await u.wait('#cashier_main_bt_next','#cashier_main_amount');
      scanCashier(u,payer,before);
      s.evidence=(fixed?'付款方未录入金额，定额 0.01 元。':'手动输入一分钱且回读一致。')+'收银台付款钱包、余额及金额相符。';
    });
    await s.stage('verify',async()=>{
      u.read();scanCashier(u,payer,before);
      s.captureCheckpoint('本次扫码转钱的收付款信息及金额');
      book.reserve(before);since=Date.now();
      await u.tap('#cashier_main_bt_next','#cashier_payee_name',1250);
      await u.wait('请输入钱包支付密码');
      scanCashier(u,payer,before,true);
    },true);
    await s.stage('exercise',async()=>{
      u.read();scanCashier(u,payer,before,true);
      await u.keys('pwd',payer.fields.payPwd);await u.refresh(2200);
      await transferResult(u);
      check(u.one('#cashier_result_amount').label==='0.01'&&u.one('#cashier_result_counterparty').label.replace(/\s/g,'')==='转钱给浙商银行钱包','转钱包结果页金额或收款方不一致');
      s.captureCheckpoint('扫码转钱包成功及实际收款方');
      await u.tap('完成','转钱包成功',1450);await u.waitFront(payer);
      await u.until(()=>u.balance()===before-1,'付款后余额不符，禁止补付');
      u.expectHome(payer,before-1);s.targetBalance=before-1;s.expectedEnd=s.originBalance+1;
      s.evidence='验密一次。6962 余额 '+format(before)+' → '+format(before-1)+' 元。';
    },true);
    if(original){
      try{await checkOldCodes(s,original,saved);}
      catch{
        // 重扫结论不明也要优先核对已支付订单。失败步骤保留，整条不得判通过。
        await restoreBeforePayment(s);
        u.expectHome(payer,before-1);
      }
    }
    await s.stage('proof',async()=>{debited=await payerProof(s,before,since);});
    await s.stage('received',async()=>{
      u.expectHome(payer,before-1);
      await u.logout(payer);s.target=a;
      await registeredLogin(u,a,true);
      u.expectHome(a,s.originBalance+1);s.targetBalance=s.originBalance+1;
      proof=await receiverProof(s,debited,since);
      book.settle(before-1,proof);
      updateBalances(s,payer,before);
    });
    if(id==='CASE-131')await s.stage('restore-voice',async()=>{
      await openCollection(s);await restoreVoice(s);await leaveCollection(s);
      u.expectHome(a,s.originBalance+1);
    },true);
    await s.stage('reset',async()=>{
      await openCollection(s);
      const {masked}=await readyCode(s,false);
      s.captureVerifiedFrame('复查未设金额的收钱页，二维码已遮挡',masked);
      await leaveCollection(s);u.expectHome(a,s.originBalance+1);
      s.evidence=id==='CASE-131'?'收钱页无定额，已核实语音恢复。实际播报未验证。':'收钱页已经恢复无定额，未调整语音开关。单机切号未验证到账语音。';
    });
  }finally{
    if(!since)await restoreBeforePayment(s);
    else if(proof&&u.has('收款二维码'))await leaveCollection(s);
  }
}
