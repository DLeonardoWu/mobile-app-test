import {invalidKeys,loadKb} from './kb.ts';
import type {KeyboardName,SitCalibration} from './deviceProfile.ts';

// 逻辑键盘名通过已选机型映射到本机键盘表。同分辨率新机可以登记独立表名。
export function sitKeyboard(p:SitCalibration,kind:KeyboardName,required:string[]=[]){
  const name=p.keyboards[kind];
  const map=loadKb(p.app,name,p.screen);
  if(!map||map.app!==p.app||map.name!==name||map.screen!==p.screen||!map.keys||
     invalidKeys(map,p.app,name,p.screen,required).length)return null;
  return map;
}

export function amountKeysReady(p:SitCalibration,value:string,draft=false){
  const kb=sitKeyboard(p,'amount',[...value]),area=p.amount;
  const min=draft?area.draftLeft:area.left;
  return !!kb&&[...value].every(key=>{
    const [x,y]=kb.keys[key];
    return x>=min&&x<area.right&&y>area.top&&y<area.bottom;
  });
}
