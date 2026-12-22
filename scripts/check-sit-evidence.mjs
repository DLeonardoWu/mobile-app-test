// 非交易检查，固定金额，只回读然后关闭。仅查看第八批的本应用图片元数据。
import { mkdirSync,readFileSync,writeFileSync,existsSync } from 'node:fs';
import { join } from 'node:path';
import { deviceList } from '../src/device.ts';
import { withDevice } from '../src/batch.ts';
import { reportsDir } from '../src/record.ts';
import { SitDevice,SitStop,guard,check } from '../src/sitDevice.ts';
import { sitApp,sitScreen,pendingRestore } from '../src/sitPlan.ts';
import { loadKb } from '../src/kb.ts';
import { localFunds } from '../src/sitLedger.ts';

function checkMedia(ui) {
  const file=join(reportsDir(),'coverage','2026-12-15','round8-funds.jsonl');
  if(!existsSync(file))return {state:'missing'};
  const events=readFileSync(file,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const start=events.find(e=>e.key==='CASE-132'&&e.phase==='reserve');
  const finish=events.find(e=>e.key==='CASE-132'&&e.phase==='reconciled');
  const a=Math.floor(Date.parse(start?.at)/1000), b=Math.ceil(Date.parse(finish?.at)/1000);
  guard(events.some(e=>e.key==='CASE-132'&&e.phase==='settled'&&e.localTemplateSaved===true)
    &&Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a<b&&b-a<600,'缺少第八批保存通知的明确时间区间');
  const filter=`owner_package_name='${sitApp}' AND date_added>=${a} AND date_added<=${b}`;
  const reply=ui.shell(`content query --uri content://media/external/images/media --projection date_added:width:height:_size --where "${filter}"`);
  const rows=[...reply.matchAll(/date_added=(\d+), width=(\d+), height=(\d+), _size=(\d+)/g)];
  if(rows.length!==1) return {state:'unconfirmed'};
  const [,at,w,h,size]=rows[0].map(Number);
  const match=at>=a&&at<=b&&w===809&&h===1445&&size===103966;
  return {state:match?'matched':'unconfirmed',width:w,height:h,bytes:size};
}

async function probeAmount(ui) {
  const account=ui.uniqueWallet(),balance=ui.balance();
  guard(account.fields.walletLevel==='二类','请先核对二类钱包首页');
  const kb=loadKb(sitApp,'amount',sitScreen);
  guard(kb&&['0','.','1'].every(k=> {
    const xy=kb.keys[k];
    return xy&&xy[0]>=20&&xy[0]<790&&xy[1]>1640&&xy[1]<2240;
  }),'金额键盘超出测试区，不点击确认键');
  try {
    await ui.tap('#ll_charge','#ll_pay_and_collect',1400);
    await ui.wait('#recharge_input_edit','#recharge_footer');
    const input=ui.one('#recharge_input_edit');
    guard(ui.focus.endsWith('RechargeWalletActivity')&&ui.one('#recharge_footer').label==='浙商银行'
      &&input.attrs.focused==='true'&&!input.label&&ui.has('充钱包','关闭'),'无法确认浙商银行充钱包金额栏');
    await ui.keys('amount','0.01');await ui.refresh();
    check(ui.one('#recharge_input_edit').label==='0.01','金额回读不同，禁止继续');
  } finally {
    ui.read();
    if(ui.focus.endsWith('RechargeWalletActivity') && ui.has('#recharge_input_edit')&&ui.one('#title_left_ly').label==='关闭'){
      await ui.tap('#title_left_ly','#recharge_input_edit');
    }
    await ui.wait('#ll_pay_and_collect');
    ui.expectHome(account,balance);
  }
}
async function main(){
  const devices=deviceList().devices.filter(d=>d.state==='device');
  guard(devices.length===1,'需要唯一在线的 SIT 设备');
  const serial=devices[0].serial;
  await withDevice(serial,async()=>{
    guard(!existsSync(pendingRestore()),'有待核实的恢复记录');
    const ui=new SitDevice(serial);
    ui.verify();
    const media=checkMedia(ui);
    const ledger=localFunds();
    await probeAmount(ui);
    const result={time:new Date().toISOString(),amount:'0.01',readback:true,submitted:false,unchanged:true,media};
    const root=join(reportsDir(),'coverage');
    mkdirSync(root,{recursive:true});
    writeFileSync(join(root,'sit-evidence.json'),JSON.stringify(result,null,2),'utf8');
    console.log('已回读 0.01 元，直接关闭充钱包，原余额不变。',media,ledger?.issues??'无历史台账');
    if(media.state!=='matched'||!ledger||ledger.issues.length)process.exitCode=1;
  });
}
main().catch(e=>{console.error(e instanceof SitStop?e.message:'无法完成 SIT 证据检查，请核对设备、台账和数据文件');process.exitCode=1;});
