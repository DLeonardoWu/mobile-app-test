import { spawnSync } from 'node:child_process';
import { adbCmd } from './device.ts';
import { runCmdRaw } from './util.ts';
import type { Session } from './sitRun.ts';
import { SitDevice, guard, check, masked } from './sitDevice.ts';
import { noticeTemplates,sitApp,historyCardOwner } from './sitPlan.ts';
import { openRecords, exitReceipt, numberIn, oneCent, clockHK, memoValue } from './fundsRun.ts';
import { historyWindow } from './transferDraft.ts';
import { dedicatedWallets, matches } from './transactionBook.ts';
import { parseTx } from './transactionAudit.ts';

export function notificationOwner(u:SitDevice) {
  const list=u.accounts.filter(historyCardOwner);
  guard(list.length===1,'未找到原交易通知对应的 6962 单卡二类钱包');
  return list[0];
}
export function noticeRow(label:string,period:{start:number,end:number}) {
  const row=parseTx(label);
  return !!row&&matches(row,{kind:'转钱包-转给',direction:'支出',amount:1,
    from:period.start+8*3600000,to:period.end+8*3600000});
}
const compact=(t:string)=>t.replace(/\s/g,'');
const digits=(t:string)=>t.replace(/\D/g,'');
function serial(u:SitDevice){
  const lines=u.nodes.filter(n=>n.label.startsWith('流水号')).map(n=>numberIn(n.label)).filter(Boolean);
  guard(lines.length===1,'交易详情缺少唯一流水号');
  return lines[0]!;
}
function preview(u:SitDevice,label:string,phone:string,serialNo:string,alias?:string){
  guard(u.focus.endsWith('TransferMoneyShareActivity')&&u.has('通知收款人','保存'),'通知页状态不符');
  check(u.all(label).some(n=>n.attrs.selected==='true'),'模板未处于选中状态');
  // ViewPager 同时暴露相邻的预加载页，排除屏幕边缘的副本。
  const center=u.nodes.filter(n=>n.bounds[0]>=u.calibration.areas.noticeLeft&&n.bounds[2]<=u.calibration.areas.noticeRight&&n.label);
  const labels=center.map(n=>compact(n.label));
  const main=label==='转钱包详情';
  const name=labels.find(x=>x.startsWith('收款人'))?.match(/SIT[A-Z0-9]{1,7}/)?.[0];
  check(name&&(!alias||alias===name),'模板中收款钱包名称与已核实的测试交易不符');
  check(labels.some(x=>x.startsWith('收款钱包手机号')&&x.includes(masked(phone))),'模板手机掩码不一致');
  check(labels.some(x=>x.startsWith('流水号')&&x.slice(3).replace(/^[：:]/,'')===serialNo),'模板流水号与交易详情不符');
  if(main)check(labels.some(x=>x.startsWith('收款运营机构')&&x.includes('浙商银行')),'预览收款机构不符');
  check(center.some(n=>(main?compact(n.label).startsWith('转钱金额'):n.id==='tv_amount')&&
    oneCent(compact(n.label).replace(/^转钱金额/,''))),'模板预览金额不符');
  return name;
}
export function mediaRows(raw:string) {
  if(/^No result found\.?$/.test(raw))return [];
  const rows=raw.split(/\r?\n/).map(line=>{
    const m=line.match(/_id=(\d+), date_added=(\d+), width=(\d+), height=(\d+), _size=(\d+)$/);
    guard(m,'无法核实通知图片元数据');
    return {id:m[1],time:+m[2],width:+m[3],height:+m[4],bytes:+m[5]};
  });
  return rows;
}
function media(u:SitDevice,from:number) {
  const filter=`owner_package_name='${sitApp}' AND date_added>=${from}`;
  return mediaRows(u.shell(`content query --uri content://media/external/images/media --projection _id:date_added:width:height:_size --where "${filter}"`));
}
async function save(u:SitDevice) {
  guard(u.focus.endsWith('TransferMoneyShareActivity')&&u.all('保存').length===1,'保存入口不唯一');
  const time=()=>Number(u.shell('date','+%s'));
  const start=time();
  guard(Number.isSafeInteger(start)&&Math.abs(start*1000-Date.now())<120000,'设备时间与主机偏差过大');
  const previous=new Set(media(u,start).map(x=>x.id));
  await u.tap('保存','通知收款人',1850);
  const rows=media(u,start).filter(x=>!previous.has(x.id)),end=time();
  check(rows.length===1&&rows[0].time>=start&&rows[0].time<=end&&rows[0].bytes>0&&rows[0].width>0&&
    rows[0].height>0,'未确认唯一新增的本地通知图片，禁止自动重试保存');
  return rows[0];
}

// 只回读本次由本应用新增的媒体项。用解码后的像素比对，忽略文件名和时间戳等元数据。
export function verifyAlbum(data:Buffer,image:{width:number;height:number;bytes:number},seen:Set<string>){
  check(data.length===image.bytes&&data.length>0,'相册原图与媒体库登记大小不符');
  const result=spawnSync('python',['-X','utf8','-c',`import hashlib,io,sys
from PIL import Image
im=Image.open(io.BytesIO(sys.stdin.buffer.read()))
if im.format not in ('JPEG','PNG') or im.size!=(int(sys.argv[1]),int(sys.argv[2])) or im.width*im.height>16777216: sys.exit(1)
rgb=im.convert('RGB')
if all(a==b for a,b in rgb.getextrema()): sys.exit(1)
print(im.format,hashlib.sha256(rgb.tobytes()).hexdigest())`,String(image.width),String(image.height)],
    {input:data,encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:4096});
  const found=result.stdout?.trim().match(/^(JPEG|PNG) ([a-f0-9]{64})$/);
  check(result.status===0&&found,'无法解码相册原图，或尺寸不符、纯色，请核对原图与本机 Pillow');
  check(!seen.has(found[2]),'新文件的图像与前面模板重复，停止继续保存');
  seen.add(found[2]);
  return found[1]==='JPEG'?'jpg' as const:'png' as const;
}
export async function notificationRun(s:Session) {
  const {ui:u,target:a}=s;
  const {owner,peer}=dedicatedWallets(u.accounts);
  guard(peer===a&&peer.fields.bank==='浙商银行'&&owner.fields.bank==='浙商银行','原付款钱包或收款钱包不匹配');
  const phone=owner.fields.phone,period=historyWindow(false);
  let balance=s.targetBalance;
  let proof='',alias='';
  try{
    await s.stage('history',async()=>{
      if(s.id==='CASE-138'){
        const decoder=spawnSync('python',['-c','from PIL import Image'],{windowsHide:true,timeout:5000,stdio:'ignore'});
        guard(decoder.status===0,'核对通知相册原图需要本机 Python 和 Pillow，未保存任何图片');
      }
      if(s.origin!==a){
        s.journal.begin(s.runId,s.id,'SWITCH');
        await u.logout(s.origin);await u.login(a);
        // 仅对已核实的历史付款钱包记录本次只读查询前余额，不覆盖共享台账。
        guard(u.uniqueWallet()===a,'登录的不是原付款钱包');
        balance=s.targetBalance=u.balance();
      }
      u.expectHome(a,balance);
      await openRecords(u,a);
      const rows=()=>u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&noticeRow(n.label,period));
      await u.until(()=>u.nodes.some(n=>parseTx(n.label)),'未读到可核对的交易列表');
      for(let i=0;i<3&&!rows().length;i++)await u.swipe(true,'流水打印');
      guard(rows().length,'前四屏未找到第十三批的支出，不新转账');
      guard(rows().length===1,'同一对账时间内有多笔一分钱支出，无法确认原交易');
      u.touch(rows()[0]);await u.refresh(1300);await u.until(()=>u.has('当前状态','交易详情')&&(u.has('交易成功')||u.has('转钱包成功')),'未读到成功交易状态');
      guard(u.nodes.some(n=>compact(n.label)==='支出0点01元'),'当前不是一分钱支出');
      const times=u.nodes.map(n=>clockHK(n.label)).filter(Number.isFinite);
      check(times.length===1&&times[0]>=period.start-90000&&times[0]<=period.end+90000,'交易详情与独立台账的时间不符');
      const summary=u.one('~收款钱包手机号码');
      guard(digits(summary.label.replace(/\d+个星号/g,''))===phone.slice(0,3)+phone.slice(-2),'历史交易收款号掩码不符');
      u.touch(summary);await u.refresh();
      guard(u.all('~收款钱包手机号码').some(n=>digits(n.label)===phone)||u.nodes.some(n=>compact(n.label)===phone),
        '完整收款号与登记资料不符');
      if(!u.has('查看更多')&&!u.has('流水号'))await u.swipe(true,'当前状态');
      if(u.has('查看更多'))await u.tap('查看更多','凭证号');
      proof=serial(u);
      check(u.has('转钱包附言',memoValue),'原交易附言与第十三批付款记录不一致');
      s.evidence='第十三批已对账支出，交易时间、金额、完整收款手机号、附言与成功状态均已核对。后续预览逐一比对本笔流水号。';
    },true);
    await s.stage('open',async()=>{
      await u.tap('通知收款人','交易详情',1350);await u.wait('通知收款人','保存','转钱包详情');
      alias=preview(u,'转钱包详情',phone,proof);
    });
    const all=s.id==='CASE-138',seen=new Set<string>(),mediaIds=new Set<string>();
    const saveSelection=(key:string,label:string)=>s.stage(key,async()=>{
      u.read();preview(u,label,phone,proof,alias);
      const image=await save(u);
      if(all){
        check(!mediaIds.has(image.id),'相册记录已被前面模板占用');
        mediaIds.add(image.id);
        const raw=runCmdRaw(adbCmd(),['-s',u.serial,'exec-out','content','read','--uri','content://media/external/images/media/'+image.id]);
        check(raw.ok&&raw.buffer.length>0,'新增记录已存在，未读到相册文件，不重复保存');
        const ext=verifyAlbum(raw.buffer,image,seen);
        s.attachAlbum(raw.buffer,ext);
      }
      s.evidence=label+'新增一张通知图，'+image.width+' × '+image.height+' 像素，'+image.bytes+' 字节。已核对应用归属和保存时间。'+
        (all?'已回读并解码相册原图，累计核对 '+seen.size+' 张不同图片。':'');
    });
    if(all)await saveSelection('save-main','转钱包详情');
    for(const [i,label] of noticeTemplates(all).entries()){
      await s.stage('template'+i,async()=>{
        await u.tap(label,'通知收款人',1150);
        preview(u,label,phone,proof,alias);
      });
      await saveSelection(all?'save'+i:'save',label);
    }
  }finally{
    await s.stage('close',async()=>{
      u.read();
      if(u.focus.endsWith('TransferMoneyShareActivity')&&u.has('通知收款人')){
        await u.tap('#title_left_ly','通知收款人');await u.wait('交易详情');
      }
      if(u.has('交易详情','凭证号')){
        if(proof&&!u.has('查看更多')&&!u.has('流水号'))await u.swipe(true,'交易详情');
        if(proof&&u.has('查看更多'))await u.tap('查看更多','交易详情');
        const match=proof&&serial(u)===proof;
        await exitReceipt(u);
        check(match,'未核实原交易流水');
      }else if(u.has('流水打印')){
        await u.back('流水打印');await u.front();throw Error('未读取交易详情');
      }
      u.expectHome(a,balance);
      check(proof,'未验证原交易详情');
    });
  }
}
