import { randomInt,randomUUID } from 'node:crypto';
import { existsSync,readFileSync,writeFileSync,renameSync } from 'node:fs';
import { parse,stringify } from 'yaml';
import { dataFilePath,loadConventions, type DataFile, type DataItem } from './data.ts';
import { sitApp } from './sitPlan.ts';
import { guard } from './sitDevice.ts';

// 每次开立使用新号。只在本地测试库写入，执行报告中只保留样本引用。
export function reserveFresh(run:string):DataItem {
  const file=dataFilePath();
  const raw=readFileSync(file,'utf8');
  const db=parse(raw) as DataFile;
  const c=loadConventions();
  guard(Array.isArray(db.items)&&!!db.conventions&&db.conventions.loginPwd===c.loginPwd&&
    db.conventions.payPwd===c.payPwd&&/^[a-z]+\d+$/.test(c.loginPwd??'')&&/^\d{6}$/.test(c.payPwd??'')&&
    /^\d{6}$/.test(c.smsCode??'')&&/^run-[\w-]+$/.test(run),'缺少可用的隔离测试库或统一凭据');
  guard(!db.items.some(a=>a.fields.freshRun===run),'本次已登记新号，拒绝重复申请');
  const phone='1'+['39','38','58','88'][randomInt(4)]+String(randomInt(100000000)).padStart(8,'0');
  guard(!raw.includes(phone),'随机号码与本地记录重复，未提交');
  const item:DataItem={id:'sit-fresh-'+randomUUID().slice(0,12),app:sitApp,kind:'account',env:'sit',tags:[],verified:false,
    skip:true,skipReason:'仅供创建该样本的单次 SIT 回归使用，不得自动复用',
    fields:{phone,loginPwd:c.loginPwd,payPwd:c.payPwd,bank:'浙商银行',freshRun:run,walletState:'待注册'}};
  guard(!db.items.some(a=>a.id===item.id),'样本标识重复');
  db.items.push(item);
  commit(file,raw,db);
  return item;
}
export function updateFresh(item:DataItem,run:string,state:string,wallet?:string) {
  const file=dataFilePath(),raw=readFileSync(file,'utf8');
  const db=parse(raw) as DataFile;
  const found=db.items?.filter(a=>a.id===item.id&&a.env==='sit'&&a.kind==='account'&&a.app===sitApp&&
    a.skip&&a.fields.freshRun===run&&a.fields.bank==='浙商银行'&&a.fields.phone===item.fields.phone);
  guard(found?.length===1&&item.fields.freshRun===run,'未识别本次独占的新建样本');
  const saved=found[0];
  if(wallet){
    guard(/^\d{16}$/.test(wallet)&&!db.items!.some(a=>a.id!==item.id&&a.fields.walletId===wallet)&&
      (!saved.fields.walletId||saved.fields.walletId===wallet),'未核实唯一新开钱包编号');
    Object.assign(saved.fields,{walletId:wallet,walletLevel:'四类',balance:'0.00'});
    saved.verified=true;saved.verifiedAt=new Date().toISOString();
  }
  saved.fields.walletState=state;
  commit(file,raw,db);Object.assign(item,saved);
}
function commit(file:string,initial:string,db:DataFile) {
  const temp=file+'.'+randomUUID()+'.tmp';
  const header=initial.slice(0,initial.search(/^version:/m));
  guard(/^version:/m.test(initial)&&!existsSync(temp),'本地测试库结构不符合要求');
  writeFileSync(temp,header+stringify(db),{encoding:'utf8',flag:'wx',mode:0o600,flush:true});
  guard(readFileSync(file,'utf8')===initial,'测试库被并发修改，未覆盖');
  renameSync(temp,file);
}
