import {inside,viewport,visibleBox} from './screenLayout.ts';
import {vivoV2133A} from './profiles/vivoV2133A.ts';

export type KeyboardName='login'|'login-num'|'pwd'|'amount';
type Point=readonly [number,number];
type Mark=readonly [number,number,number,number,string,'text'?];
export type SitCalibration={
  id:string;app:string;model:string;screen:string;version:string;
  keyboards:Record<KeyboardName,string>;
  memoIme:string;
  calendar?:{column:readonly [number,number,number,number];maxJump:number};
  funds?:{amountRight:number;confirm:Point;dismiss:Point;buttonTop:number};
  amount:{left:number;draftLeft:number;right:number;top:number;bottom:number};
  points:Record<'collectConfirm'|'quickBrowse'|'quotaDelete'|'quotaCollapse',Point>;
  recipientDigits:readonly Point[];
  openingToast:readonly [number,number,number,number];
  quota:{
    fieldTop:number;editTop:number;rowTolerance:number;minGap:number;lastBottom:number;
    digits:readonly Point[];left:number;right:number;labelTop:number;rowStep:number;trackTop:number;dragMs:number;
    lowerFrom:number;lowerTo:readonly [number,number,number];restoreTo:number;
    restoreFirst:{spend:number;transfer:number};restoreDaily:number;restoreAnnual:{lower:number;upper:number};
  };
  smallPay:{left:number;right:number;labelTop:number;trackTop:number;lowerTo:number;restoreTo:number;dragMs:number};
  cards:{offset:number;minGap:number;rowTolerance:number;dragMs:number};
  areas:{passwordPadding:number;qrMin:number;transactionTop:number;transactionBottom:number;noticeLeft:number;noticeRight:number;
    cityIndex:number;cityTop:number;cityBottom:number;inputTop:number;popupTop:number;popupRight:number};
  marks:Record<'quotaNumbers'|'quotaDelete'|'keypad'|'heading'|'available'|'browse'|'enable'|'empty',Mark>;
  signedVirtual?:{summary:Mark;row:Mark};
};

// 仅装载随工程交付的配置，不接受网页下发坐标。配置无效时阻止使用该配置。
function freeze<T extends object>(obj:T):T {
  for(const value of Object.values(obj))if(value&&typeof value==='object')freeze(value);
  return Object.freeze(obj);
}
export const primaryCalibration=freeze(vivoV2133A);
const profiles:readonly SitCalibration[]=[primaryCalibration];
const {app,model,screen,version}=primaryCalibration;
// 用例资产的应用版本前提沿用原基线。
export const sitProfile=Object.freeze({app,model,screen,version});
export const sitViewport=Object.freeze(viewport(screen)!);

export function calibrationIssues(p:SitCalibration):string[]{
  const v=viewport(p.screen);
  if(!v||p.app!==sitProfile.app||!p.id||!p.model||!p.version)return ['配置身份或分辨率无效'];
  const errors:string[]=[];
  const {quota:q,smallPay:s,areas:a,amount:m,cards:c}=p;
  const keys=Object.values(p.keyboards);
  if(keys.length!==4||new Set(keys).size!==4||keys.some(k=>!/^[\w-]+$/.test(k)))errors.push('键盘映射异常');
  if(!/^[a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)+$/.test(p.memoIme))errors.push('附言输入法包名异常');
  const validPoints=(points:readonly Point[],count:number)=>points.length===count&&new Set(points.map(x=>x.join())).size===count&&
    points.every(([x,y])=>x>0&&y>0&&inside(v,x,y));
  if(!validPoints(p.recipientDigits,10)||!validPoints([...q.digits,p.points.quotaDelete,p.points.quotaCollapse],12)||
    !validPoints(Object.values(p.points),4))errors.push('固定点位重复或越界');
  const {calendar,funds}=p;
  if(calendar&&(!visibleBox(v,calendar.column)||!Number.isSafeInteger(calendar.maxJump)||
      calendar.maxJump<=0||calendar.maxJump>=calendar.column[3]-calendar.column[1]))errors.push('日期轮列范围或步距异常');
  if(funds&&(![funds.confirm,funds.dismiss].every(([x,y])=>inside(v,x,y)&&x>=funds.amountRight&&y>m.top&&y<m.bottom)||
      !inside(v,funds.amountRight,funds.buttonTop)||funds.amountRight<m.right||
      funds.buttonTop<m.top||funds.buttonTop>=m.bottom))errors.push('资金键盘确认区异常');
  if(!visibleBox(v,[m.left,m.top,m.right,m.bottom])||m.draftLeft<=0||m.draftLeft>m.left||
    !visibleBox(v,[a.noticeLeft,a.transactionTop,a.noticeRight,a.transactionBottom])||
    !visibleBox(v,[a.cityIndex,a.cityTop,v.width,a.cityBottom])||
    !visibleBox(v,p.openingToast)||!inside(v,a.popupRight,a.popupTop)||!inside(v,0,a.inputTop)||a.qrMin<=0||a.qrMin>v.width||
    !inside(v,0,a.passwordPadding)||a.passwordPadding<=0)
    errors.push('页面区域越界');
  if(!(q.left<q.right&&s.left<s.right&&q.rowStep>0&&q.minGap>0&&q.rowTolerance>0&&c.offset>0&&c.minGap>c.offset&&c.rowTolerance>0)||
    ![s.dragMs,q.dragMs,c.dragMs].every(ms=>Number.isInteger(ms)&&ms>0&&ms<=3000)||
    ![q.left,q.right,q.lowerFrom,...q.lowerTo,q.restoreTo,...Object.values(q.restoreFirst),q.restoreDaily,
      ...Object.values(q.restoreAnnual),s.left,s.right,s.lowerTo,s.restoreTo].every(x=>x>0&&inside(v,x,0))||
    ![q.fieldTop,q.editTop,q.lastBottom,q.labelTop,q.trackTop,q.labelTop+2*q.rowStep,
      q.trackTop+2*q.rowStep,s.labelTop,s.trackTop].every(y=>y>0&&inside(v,0,y)))errors.push('滑杆或编辑区域异常');
  const marks=Object.values(p.marks);
  if(p.signedVirtual)marks.push(p.signedVirtual.summary,p.signedVirtual.row);
  if(marks.length!==(p.signedVirtual?10:8)||marks.some(([l,t,r,b,hash,mode])=>!visibleBox(v,[l,t,r,b])||
    !/^[a-f0-9]{64}$/.test(hash)||(mode!==undefined&&mode!=='text')))errors.push('图像校准区域或摘要异常');
  const within=([x,y]:Point,[l,t,r,b]:Mark)=>x>=l&&x<r&&y>=t&&y<b;
  if(!within(p.points.quickBrowse,p.marks.browse)||!within(p.points.quotaDelete,p.marks.quotaDelete)||
    ![...q.digits,p.points.quotaCollapse].every(point=>within(point,p.marks.quotaNumbers)))
    errors.push('点位与图像校验区域不一致');
  return errors;
}

// 只允许唯一匹配。键盘表按应用、表名及分辨率存储，同屏的不同型号不可共用表名。
export function selectCalibration(catalog:readonly SitCalibration[],model:string,screen:string,version:string){
  const matches=catalog.filter(p=>p.model===model&&p.screen===screen&&p.version===version);
  if(matches.length!==1)return;
  const p=matches[0];
  const names=new Set(Object.values(p.keyboards));
  if(catalog.some(other=>other!==p&&(other.id===p.id||
    (other.screen===screen&&other.model!==model&&Object.values(other.keyboards).some(name=>names.has(name))))))return;
  if(!calibrationIssues(p).length)return p;
}

export function calibrationFor(model:string,screen:string,version:string){
  return selectCalibration(profiles,model,screen,version);
}

export function matchesLayout(model:string,screen:string){
  return !!calibrationFor(model,screen,sitProfile.version);
}
