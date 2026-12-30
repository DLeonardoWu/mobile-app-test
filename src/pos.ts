// 资和信「pos线下支付」。受理对象由业务资产指定，付款钱包、金额及授权由具体用例核验。
import {spawnSync} from 'node:child_process';
import {deviceScreenshot} from './device.ts';
import {checkCapture} from './shotEvidence.ts';
import {guard,type SitDevice} from './sitDevice.ts';
import {posEnvironments,posSite as site,type PosTarget} from './knowledge.ts';

type Form=Record<string,string>;

// vivo 收银台仅占下半屏，上层遮罩仍可识别出付款条码。只保留已核实的收银台面板。
export function privateCashier(png:Buffer,top:number){
  if(process.platform!=='win32'||!Number.isInteger(top)||top<990||top>1300||checkCapture(png)!=='valid'||
    png.readUInt32BE(16)!==1080||png.readUInt32BE(20)!==2376)return;
  const script=`$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$inputStream=[IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($inputStream)
$inputStream.Position=0
$image=[Drawing.Bitmap]::new($inputStream)
$canvas=[Drawing.Graphics]::FromImage($image)
$canvas.FillRectangle([Drawing.Brushes]::Black,0,0,1080,${top})
$canvas.Dispose()
$outputStream=[IO.MemoryStream]::new()
$image.Save($outputStream,[Drawing.Imaging.ImageFormat]::Png)
$outputStream.WriteTo([Console]::OpenStandardOutput())`;
  const out=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {input:png,timeout:6000,windowsHide:true,maxBuffer:8*1024*1024});
  if(out.status===0&&checkCapture(out.stdout)==='valid')return out.stdout;
}

// 使用系统 curl 的证书库。账号、会话、付款码均走 stdin，不跟随重定向或自动重试。
function request(path:string,cookie:string,form?:Form){
  const config=['header = "X-Requested-With: XMLHttpRequest"'];
  if(cookie)config.push('cookie = "'+cookie+'"');
  if(form)config.push('data = "'+new URLSearchParams(form).toString()+'"');
  const response=spawnSync(process.platform==='win32'?'curl.exe':'curl',
    ['--disable','--silent','--include','--max-time','25','--suppress-connect-headers','--config','-',site+path],
    {input:config.join('\n')+'\n',encoding:'utf8',windowsHide:true});
  const parts=response.stdout?.split(/\r?\n\r?\n/);
  guard(response.status===0&&parts?.length>1&&/^HTTP\/\S+ 200\b/.test(parts[0]),'POS 请求未确认 '+path+'，禁止自动重试');
  const headers=parts.shift()!;
  const session=headers.match(/^set-cookie:\s*(JSESSIONID=[a-zA-Z0-9._-]+)(?:;|\s|$)/im)?.[1]??cookie;
  return {session,body:parts.join('\n\n')};
}
function json(body:string){
  // 商户号和订单号保留原字符串精度。解析失败不输出原报文。
  try{return JSON.parse(body.replace(/("(?:zhxMerchNo|payment|outOrderNumber)"\s*:\s*)(\d+)\b/g,'$1"$2"'));}
  catch{throw new Error('POS 响应格式异常，先核对原单');}
}
function selectMerchant(rows:unknown,target:PosTarget){
  guard(Array.isArray(rows)&&posEnvironments.includes(target.environment),'未取得指定环境的商户列表');
  const match=rows.filter(r=>r?.remark+'-'+r?.mrchntNm===target.merchant);
  guard(match.length===1&&/^\d{15}$/.test(match[0].zhxMerchNo)&&typeof match[0].mrchntNm==='string'&&
    match[0].mrchntNm.trim(),'指定商户缺失或不唯一');
  return match[0];
}
export function posForm(html:string,rows:unknown,cents:number,target:PosTarget){
  guard(Number.isSafeInteger(cents)&&cents>0,'金额必须为正整数分');
  const merchant=selectMerchant(rows,target);
  const page=html.replace(/<!--[\s\S]*?-->/g,'');
  guard(page.includes('金额(分)')&&page.includes('/offlinePayInfo')&&page.includes('name="paymentCode"'),'POS 表单已变化');
  const form:Form={envi:target.environment,mechanism:String(merchant.zhxMerchNo),submechanism:'',group:'',count:'1',amount:String(cents),
    terDevcInf:'',mblPhNo:'',msgId:'',orderNo:''};
  for(const key of ['validtime','bizTp','ctgyCd','veryCd','seceneId']){
    const field=page.match(new RegExp('<input[^>]*name="'+key+'"[^>]*>','g'));
    const value=field?.[0].match(/\bvalue="(\d+)"/)?.[1];
    guard(field?.length===1&&value,'POS 表单缺少有效字段 '+key);
    form[key]=value;
  }
  return form;
}

function paymentNumber(u:SitDevice,phone:string){
  guard(u.focus.endsWith('MainActivity')&&u.has('向商家付钱','#iv_payment_code_bar_code','#iv_payment_code_qr_code')&&
    u.one('#current_wallet').label==='付款钱包浙商银行浙商银行钱包（'+phone.slice(-4)+'）'&&
    !u.has('收款二维码')&&u.ctx.activity(true)===u.focus,'未确认唯一的浙商付款钱包或误入收钱页');
  const captured=performance.now();
  const shot=deviceScreenshot(u.serial);
  guard(shot.ok&&shot.png,'无法读取付款码');
  const decoder=`import io,sys,re,zxingcpp
from PIL import Image
image=Image.open(io.BytesIO(sys.stdin.buffer.read()))
codes=zxingcpp.read_barcodes(image)
if len(codes)==2 and {str(c.format) for c in codes}=={'Code 128','QR Code'} and codes[0].text==codes[1].text and re.fullmatch('[0-9]{19}',codes[0].text):
 sys.stdout.write(codes[0].text)`;
  const scan=spawnSync('python',['-c',decoder],{input:shot.png,encoding:'utf8',timeout:5000,windowsHide:true});
  guard(scan.status===0&&/^\d{19}$/.test(scan.stdout),'未读到同帧一致的 19 位条码和二维码，请检查 Pillow、zxing-cpp 与付款页');
  return {paymentCode:scan.stdout,captured};
}

// 调用方负责本轮授权、单次登记和最终核账。此处不接收外部传入的付款编号。
function openPlatform(username:string,password:string,environment:string){
  guard(posEnvironments.includes(environment),'平台环境不可用');
  guard(username&&password,'未提供商户平台登录凭据');
  const login=request('/user/login','',{username,password});
  guard(json(login.body)?.code==='00'&&login.session,'POS 平台登录未确认');
  const page=request('/test.html',login.session);
  const list=request('/merchat',page.session,{envi:environment});
  const rows:unknown=json(list.body);
  guard(Array.isArray(rows),'商户列表加载失败');
  return {rows,html:page.body,session:list.session};
}
export function posMerchants(environment:string,username:string,password:string){
  const {rows}=openPlatform(username,password,environment);
  const names=rows.filter(r=>typeof r?.remark==='string'&&typeof r?.mrchntNm==='string').map(r=>r.remark+'-'+r.mrchntNm);
  return names.filter((s,i)=>names.indexOf(s)===i&&names.lastIndexOf(s)===i);
}
export function preparePos(username:string,password:string,cents:number,target:PosTarget,walletEnv:string,cardOrder=false){
  guard(target.environment===walletEnv,'POS 与付款钱包的环境不一致');
  const {rows,html,session}=openPlatform(username,password,target.environment);
  const form=posForm(html,rows,cents,target);
  const payee:string=selectMerchant(rows,target).mrchntNm;
  let submitted=false;
  return async (u:SitDevice,balance:number,beforeSubmit:()=>void,ownerId:string)=>{
    guard(!submitted,'原单已发起，不能再次提交');
    const owner=u.uniqueWallet();
    const funded=cardOrder&&walletEnv==='sit'&&cents===1&&balance===0&&owner.id==='sit-liyu'&&owner.fields.walletId.endsWith('6939')&&
      owner.fields.bank==='浙商银行'&&owner.fields.walletLevel==='二类'&&owner.fields.boundCardCount==='2'&&owner.fields.autoTopupCount==='2';
    guard(ownerId&&owner.id===ownerId&&owner.env===walletEnv&&u.balance()===balance&&(cardOrder?funded:balance>=cents),'未确认本次专用付款钱包及原余额');
    await u.swipe(true,'#main_front_iv_top_org_bg');
    await u.until(()=>u.has('向商家付钱','#current_wallet')&&u.has('#iv_payment_code_qr_code')||u.has('#btn_open_payment_code'),
      '付钱码未就绪，未提交 POS');
    guard(!u.has('#btn_open_payment_code'),'此钱包未开启付钱码，需单独确认开通。未发起 POS 或变更免密。');
    const {paymentCode,captured}=paymentNumber(u,owner.fields.phone);
    guard(!submitted&&u.ctx.activity(true)===u.focus,'取码后页面已变化或已提交');
    guard(performance.now()-captured<5000,'取码后耗时过长，未向 POS 提交');
    submitted=true;
    beforeSubmit();
    // 本地只接受刚截取的码，5 秒是执行超时保护，不推断平台的实际有效期。
    const captureMs=Math.round(performance.now()-captured);
    guard(captureMs<5000,'取码后耗时过长，未向 POS 提交');
    const r=request('/offlinePayInfo',session,{...form,paymentCode});
    const result=json(r.body);
    const msgId=String(result?.payment??''),orderNo=String(result?.outOrderNumber??'');
    const accepted=result?.code==='success';
    return {accepted,msgId,orderNo,captureMs,payee,query(){
      guard(/^[\w-]{1,100}$/.test(msgId),'缺少可查询的 POS 消息号，核对钱包流水');
      const status=json(request('/queryPayMsgId',r.session,{...form,msgId,orderNo}).body);
      return status?.code==='00'?String(status.info):undefined;
    }};
  };
}
