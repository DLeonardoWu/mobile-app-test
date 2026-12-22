// CASE-388 仅在专用新号的开钱包短信页短时使用。设备端只回传 0/1，原文不进报告。
import {spawn} from 'node:child_process';
import {adbCmd} from './device.ts';

const prefix=String.raw`^((（|\(|【|\[)?[A-Za-z0-9-]{2,18}(）|\)|】|\]|：|:))?`;
const negative='(((短信|手机)?验证码(输入)?(有误|错误|不正确|不匹配|校验失败|验证失败|不一致|校验未通过))|((错误|无效)的(短信)?验证码))';
const end=String.raw`(，|,|。|！|!|请|；|;|（|\(|$)`;
export const smsRejection=new RegExp(prefix+negative+end);

// 固定白名单。限定来源、事件种类和 Text 的开头，忽略键盘、倒计时及通用输入提示。
export const openingEventFilter=String.raw`
/^[0-9:. -]*EventType: TYPE_(NOTIFICATION_STATE_CHANGED|ANNOUNCEMENT);/ {
  pos=index($0,"; Text: [")
  if(!pos || substr($0,1,pos-1) !~ /; PackageName: cn[.]gov[.]pbc[.]dcep;/) next
  msg=substr($0,pos+9)
  last=index(msg,"];")
  if(!last) next
  msg=substr(msg,1,last-1)
  gsub(/[[:space:]]/,"",msg)
  if(msg ~ /${prefix+negative+end}/) hit=1
}
END { print hit ? 1 : 0 }
`;
export function openingEventSignal(serial:string):Promise<boolean>{
  if(process.platform!=='win32'||process.env.MTEST_ADB)return Promise.resolve(false);
  return new Promise(resolve=>{
    // timeout 结束后释放 UiAutomation。此时才允许再次读取控件树。
    const cmd="timeout 7 uiautomator events 2>/dev/null | awk '"+openingEventFilter+"'";
    const child=spawn(adbCmd(),['-s',serial,'shell',cmd],
      {windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:11000});
    let out='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',(s:string)=>{out=(out+s).slice(0,12);});
    child.once('error',()=>resolve(false));
    child.once('close',code=>resolve(code===0&&out.trim()==='1'));
  });
}
