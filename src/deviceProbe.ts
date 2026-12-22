import {existsSync} from 'node:fs';
import {adbCmd,deviceList} from './device.ts';
import {listData} from './data.ts';
import {invalidKeys,loadKb} from './kb.ts';
import {runCmd} from './util.ts';
import {calibrationFor,calibrationIssues,matchesLayout,primaryCalibration,sitProfile,type KeyboardName} from './deviceProfile.ts';
import {pendingRestore} from './sitPlan.ts';

const digits=[...'0123456789'];
const layouts:{name:KeyboardName;title:string;keys:string[]}[]=[
  {name:'login',title:'登录字母',keys:[...'abcdefghijklmnopqrstuvwxyz','switch']},
  {name:'login-num',title:'登录数字',keys:digits},
  {name:'pwd',title:'支付密码',keys:digits},
  {name:'amount',title:'金额',keys:[...digits,'.']},
];
export function keyboardChecks(screen:string,model=sitProfile.model,version=sitProfile.version){
  const profile=calibrationFor(model,screen,version);
  return layouts.map(({name,title,keys})=>{
    const tableName=profile?.keyboards[name];
    const table=tableName?loadKb(sitProfile.app,tableName,screen):null;
    const missing=invalidKeys(table,sitProfile.app,tableName??name,screen,keys);
    return {name,title,required:keys.length,missing};
  });
}

function registered(){
  return listData({kind:'device',env:'sit',app:sitProfile.app}).filter(d=>d.verified&&!d.skip);
}

export function deviceOverview(){
  const profiles=registered().map(({fields:f})=>({
    model:f.model,screen:f.screen,layout:matchesLayout(f.model,f.screen)
  }));
  const p=primaryCalibration;
  const calibration={id:p.id,issues:calibrationIssues(p),points:Object.keys(p.points).length,
    digits:p.quota.digits.length,recipientDigits:p.recipientDigits.length,regions:Object.keys(p.marks).length};
  return {baseline:sitProfile,calibration,profiles,keyboards:keyboardChecks(sitProfile.screen),pending:existsSync(pendingRestore())};
}

// 只执行固定的设备信息查询。序列号只在本机进程内用于核对，不接受客户端指定设备或命令。
export function probeDevices(){
  const {devices,ok}=deviceList();
  if(!ok)throw Error('adb unavailable');
  const database=registered();
  const online=devices.filter(d=>d.state==='device').length;
  return {online,devices:devices.map(d=>{
    if(d.state!=='device')return {state:d.state,model:d.model||'设备'};
    const get=(...args:string[])=>{
      const r=runCmd(adbCmd(),['-s',d.serial,'shell',...args],{timeoutMs:4500});
      return r.ok?r.stdout.trim():'';
    };
    const model=get('getprop','ro.product.model');
    const screen=get('wm','size').match(/\d+x\d+/g)?.at(-1)||'';
    const android=get('getprop','ro.build.version.release').match(/^[0-9.]{1,12}$/)?.[0]||'';
    const version=get('dumpsys','package',sitProfile.app).match(/versionName=([^\s]+)/)?.[1]||'';
    const layout=matchesLayout(model,screen);
    const entries=database.filter(a=>a.fields.serial===d.serial);
    const registered=entries.length===1&&entries[0].fields.model===model&&entries[0].fields.screen===screen;
    const profile=calibrationFor(model,screen,version);
    const keyboards=keyboardChecks(screen,model,version);
    const issues=[
      online!==1 && '执行前请只保留一台在线测试机',
      !registered && '未唯一匹配已核实的 SIT 设备登记',
      !layout && '机型或分辨率没有通过现有布局校准，需重验键盘、滑动、日期选择与图像区域',
      version!==sitProfile.version && 'SIT 应用版本不符或未安装',
      profile&&keyboards.some(k=>k.missing.length) && '当前机型缺少完整键位表',
      existsSync(pendingRestore()) && '本机还有待恢复任务',
    ].filter(Boolean);
    return {state:d.state,model,screen,android,version,layout,registered,profile:profile?.id,keyboards,issues};
  })};
}
