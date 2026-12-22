import {listData} from './data.ts';
import {adbCmd} from './device.ts';
import {calibrationFor,sitProfile} from './deviceProfile.ts';
import {viewport} from './screenLayout.ts';
import {runCmd} from './util.ts';

// wm size 的最后一项可能是用户覆盖值。仅当物理尺寸和生效尺寸都匹配时才使用专用键位。
export function displaySize(raw:string){
  const physical=raw.match(/^\s*Physical size:\s*(\d+x\d+)\s*$/mi)?.[1]??'';
  const sizes=raw.match(/\d+x\d+/g)??[];
  const screen=sizes.at(-1)??'';
  const override=raw.match(/^\s*Override size:\s*(\d+x\d+)\s*$/mi)?.[1];
  const valid=!!viewport(physical)&&sizes[0]===physical&&
    (override? sizes.length===2&&override===screen : sizes.length===1&&!/override/i.test(raw));
  return {physical,screen,native:valid&&screen===physical};
}

export function registeredDevices(){
  return listData({kind:'device',env:'sit',app:sitProfile.app}).filter(d=>d.verified&&!d.skip);
}

// 检测页、专用驱动和日期轮使用同一身份判定。序列号留在本机。
export function readSitIdentity(serial:string){
  const get=(...args:string[])=>{
    const r=runCmd(adbCmd(),['-s',serial,'shell',...args],{timeoutMs:4500});
    return r.ok?r.stdout.trim():'';
  };
  const model=get('getprop','ro.product.model');
  const {physical,screen,native}=displaySize(get('wm','size'));
  const version=get('dumpsys','package',sitProfile.app).match(/versionName=([^\s]+)/)?.[1]??'';
  const entries=registeredDevices().filter(d=>d.fields.serial===serial);
  const registered=entries.length===1&&entries[0].fields.model===model&&entries[0].fields.screen===screen;
  const profile=native?calibrationFor(model,screen,version):undefined;
  return {model,physical,screen,native,version,registered,profile};
}
