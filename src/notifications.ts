import type { Session } from './sitRun.ts';
import { SitDevice, guard, check, masked } from './sitDevice.ts';
import { nameAccount,sitApp } from './sitPlan.ts';
import { openRecords, exitReceipt, numberIn, oneCent } from './fundsRun.ts';

export function notificationOwner(u:SitDevice) {
  const list=u.accounts.filter(a=>a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='1'&&a.fields.cardNo);
  guard(list.length===1,'未找到唯一的一卡浙商银行二类测试钱包');
  return list[0];
}
function receiverPhone(u:SitDevice) {
  const list=u.accounts.filter(a=>a.id===nameAccount&&a.fields.walletLevel==='四类'&&a.fields.walletState==='正常');
  guard(list.length===1,'未找到唯一的匿名收款钱包');
  return list[0].fields.phone;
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

export async function notificationRun(s:Session) {
  const {ui:u,target:a,targetBalance:balance}=s;
  const phone=receiverPhone(u);
  let proof='',alias='';
  try{
    await s.stage('history',async()=>{
      if(s.origin!==a){
        s.journal.begin(s.runId,s.id,'SWITCH');
        await u.logout(s.origin);await u.login(a);
      }
      u.expectHome(a,balance);
      await openRecords(u,a);
      const row=u.nodes.find(n=>n.attrs.class==='android.widget.Button'&&
        /^转钱包-转给.*支出0点01元/.test(compact(n.label)));
      guard(row,'首屏无匹配的一分钱支出流水，不自动转账');
      u.touch(row);await u.refresh(1300);await u.until(()=>u.has('当前状态','交易详情')&&(u.has('交易成功')||u.has('转钱包成功')),'未读到成功交易状态');
      guard(u.nodes.some(n=>compact(n.label)==='支出0点01元'),'当前不是一分钱支出');
      const summary=u.one('~收款钱包手机号码');
      guard(digits(summary.label.replace(/\d+个星号/g,''))===phone.slice(0,3)+phone.slice(-2),'最近交易收款号掩码不符');
      u.touch(summary);await u.refresh();
      guard(u.all('~收款钱包手机号码').some(n=>digits(n.label)===phone)||u.nodes.some(n=>compact(n.label)===phone),
        '完整收款号与登记资料不符');
      if(!u.has('查看更多')&&!u.has('流水号'))await u.swipe(true,'当前状态');
      if(u.has('查看更多'))await u.tap('查看更多','凭证号');
      proof=serial(u);
    },true);
    await s.stage('open',async()=>{
      await u.tap('通知收款人','交易详情',1350);await u.wait('通知收款人','保存','转钱包详情');
      alias=preview(u,'转钱包详情',phone,proof);
    });
    await s.stage('templates',async()=>{
      for(const label of s.id==='CASE-138'?['生日快乐','平安喜乐','步步高升','幸福美满']:['幸福美满']){
        await u.tap(label,'通知收款人',1150);
        preview(u,label,phone,proof,alias);
      }
    });
    await s.stage('save',async()=>{
      u.read();preview(u,'幸福美满',phone,proof,alias);
      const image=await save(u);
      s.evidence='新增一张本机通知图，'+image.width+' × '+image.height+' 像素，'+image.bytes+' 字节。应用归属和保存时间一致。';
    });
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
