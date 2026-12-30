import {check,guard,cents,SitDevice} from './sitDevice.ts';
import {notificationOwner} from './notifications.ts';
import type {Session} from './sitRun.ts';
import type {DataItem} from './data.ts';

const permission='允许手机号收款';
const explanation='开启后，允许他人通过手机号向您转账。';
const menu='手机号收款设置';
export function receiptSwitch(u:SitDevice,phone:string){
  guard(u.focus.endsWith('H5Activity')&&u.has(permission,explanation,'返回')&&/^1\d{10}$/.test(phone),
    '手机号收款开关说明或账号不符');
  const row=u.one('~浙商银行,浙商银行钱包,尾号');
  const prefix='浙商银行,浙商银行钱包,尾号'+phone.slice(-4)+',允许手机号收款已';
  const label=row.label.slice(prefix.length);
  const buttons=u.nodes.filter(n=>n.attrs.class==='android.widget.ToggleButton');
  guard(row.label.startsWith(prefix)&&['开启','关闭'].includes(label)&&buttons.length===1,
    '未核实本行收款账号、唯一开关及状态');
  const button=buttons[0];
  guard(button.attrs.enabled==='true'&&button.attrs.clickable==='true'&&
    button.bounds.every((v,i)=>i<2?v>=row.bounds[i]:v<=row.bounds[i]),'手机号收款开关不属于本行');
  // 本版本开启后 Android checked 仍为 false，必须读同一行的中文状态。
  return {button,on:label==='开启'};
}
export async function receiptPage(u:SitDevice,a:DataItem){
  await u.my(a);
  guard(u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1','需唯一实名钱包核对手机号收款');
  await u.tap('支付设置','软钱包',1350);await u.wait('支付设置',menu);
  await u.tap(menu,'支付设置',1450);await u.wait(permission,'默认收款钱包设置');
  await u.tap(permission,'默认收款钱包设置',1400);await u.wait(explanation);
  return receiptSwitch(u,a.fields.phone);
}
export function confirmReceiptOff(u:SitDevice){
  guard(u.focus.endsWith('H5Activity')&&u.has('您确定关闭吗？','~关闭后，他人将无法通过手机号向您发起转钱','取消','仍要关闭')
    &&u.one('#commonview_notice_ensure_btn').label==='仍要关闭','无法确认手机号收款关闭提示，保留恢复标记');
  return '#commonview_notice_ensure_btn';
}
export async function changeReceipt(s:Session,a:DataItem,enabled:boolean){
  const u=s.ui;
  const current=receiptSwitch(u,a.fields.phone);
  guard(s.changed&&s.journal.started&&current.on!==enabled,'开关状态已变化，未重复操作');
  u.touch(current.button);await u.refresh(1500);
  if(!enabled){
    if(!u.has('您确定关闭吗？'))await u.refresh(1150);
    if(u.has('您确定关闭吗？')){
      await u.tap(confirmReceiptOff(u),'您确定关闭吗？',1600);
      await u.wait('~允许手机号收款已关闭');
    }
  }
  check(receiptSwitch(u,a.fields.phone).on===enabled,'手机号收款开关未按预期变化');
  await u.tap('返回',permission,1300);await u.wait(menu,permission,'默认收款钱包设置');
  await u.tap(permission,'默认收款钱包设置',1450);await u.wait(explanation);
  check(receiptSwitch(u,a.fields.phone).on===enabled,'重进后手机号收款状态不符');
}
async function wallet(s:Session,next:DataItem,amount:number){
  const u=s.ui;
  u.expectHome(s.target,s.targetBalance);
  if(s.target!==next){
    guard(s.journal.started,'切换前缺少恢复记录');
    await u.logout(s.target);s.target=next;s.targetBalance=amount;await u.login(next);
  }
  u.expectHome(next,amount);
}

export async function mobileQuery(s:Session,anonymous:DataItem,run:()=>Promise<void>,leave:()=>Promise<void>){
  const u=s.ui, receiver=notificationOwner(u);
  const balance=cents(receiver.fields.balance);
  let wasEnabled:boolean|undefined;
  try{
    await s.stage('receiver',async()=>{
      guard(receiver!==anonymous&&receiver.fields.bank==='浙商银行'&&anonymous.fields.bank==='浙商银行'&&
        u.accounts.filter(a=>a.fields.phone===receiver.fields.phone).length===1,'无法识别唯一的本行收款方');
      for(const a of [s.origin,anonymous,receiver])u.loginReady(a);
      s.journal.begin(s.runId,s.id,'SWITCH');
      await wallet(s,receiver,balance);
      const state=await receiptPage(u,receiver);
      wasEnabled=state.on;
      if(!wasEnabled){
        s.journal.phone(s.runId,receiver.id);
        s.changed=true;
        await changeReceipt(s,receiver,true);
      }
      await leave();
      s.evidence=wasEnabled?'已核实登记的实名钱包允许手机号收款，无需变更。':'实名钱包原来关闭手机号收款，已临时开启并重新进入复核。';
    });
    await s.stage('owner',async()=>{await wallet(s,anonymous,0);});
    await run();
  }finally{
    if(wasEnabled!==undefined)await s.stage('restore-phone',async()=>{
      u.read();
      if(s.changed){
        await leave();
        await wallet(s,receiver,balance);
        const now=await receiptPage(u,receiver);
        if(now.on)await changeReceipt(s,receiver,false);
        check(!receiptSwitch(u,receiver.fields.phone).on,'未恢复收款方原手机号收款设置');
        await leave();
        u.expectHome(receiver,balance);s.changed=false;
        s.evidence='实名收款方已恢复关闭，并复核原钱包和余额。';
      }else s.evidence='原设置已开启，本次未变更。';
    });
  }
}
