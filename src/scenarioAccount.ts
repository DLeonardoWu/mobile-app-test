import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {guard,check,masked} from './sitDevice.ts';
import {payEntry,leavePay,picker} from './paySettings.ts';
import {listData,type DataItem} from './data.ts';
import {openRecords,exitReceipt} from './fundsRun.ts';
import {sitApp} from './sitPlan.ts';

const digits=(x:string)=>x.replace(/\D/g,'');
const compact=(x:string)=>x.replace(/\s/g,'');
async function my(s:Session) {
  const u=s.ui;
  await u.my(s.target);
  guard(digits(u.one('#tv_me_wallet_num').label)==='1','请使用登记的单软钱包测试账号');
}
async function management(s:Session,label:string) {
  const u=s.ui;
  await u.openBack(s.target);await u.tap('更多功能','浙商银行',1450);
  await u.wait('钱包管理','~浙商银行');
  const id=s.target.fields.walletId;
  const rows=u.nodes.filter(n=>n.label.includes('浙商银行')&&n.label.includes('元')&&
    digits(n.label.split('浙商银行').at(-1)!.replace(/\d+个星号/g,'')).endsWith(id.slice(0,4)+id.slice(-4)));
  guard(rows.length===1,'钱包管理未匹配到唯一登记钱包');
  for(let i=0;i<5&&!u.has(label);i++)await u.swipe(true,'钱包管理');
  guard(u.has(label),'没有找到对应的钱包管理选项');
}
const loss:Scenario={
  async inspect(s){
    const u=s.ui;
    await my(s);
    if(!u.has('用户保护中心'))await u.swipe(true,'软钱包');
    await u.tap('用户保护中心','软钱包',1400);await u.wait('用户保护中心','账号/钱包挂失');
    const entries=u.all('账号/钱包挂失').filter(n=>n.id==='ll_root');
    guard(u.focus.endsWith('UserProtectCenterActivity')&&entries.length===1,'未核实保护中心入口');
    u.touch(entries[0]);await u.refresh(1500);await u.wait('账号/钱包挂失','挂失账号','挂失钱包');
    guard(u.one('~当前账号').label==='当前账号：'+masked(s.target.fields.phone)&&u.one('挂失').attrs.enabled==='false',
      '挂失账号掩码或初始范围异常');
  },
  async exercise(s){
    const u=s.ui;
    await u.tap('挂失账号','账号/钱包挂失');
    guard(u.has('挂失钱包','\ue051 挂失账号')&&u.one('挂失').attrs.enabled==='true'&&
      u.one('~当前账号').label==='当前账号：'+masked(s.target.fields.phone),'未确认账号选择状态');
    await u.tap('挂失','账号/钱包挂失',1450);await u.wait('选择挂失方式','仅挂失账号','挂失账号和钱包');
    check(u.one('~正在挂失').label.includes(masked(s.target.fields.phone)),'范围确认页当前实名账号不符');
    s.evidence='已选实名账号，逐项核对仅挂失账号和联合挂失方式。未提交挂失。';
  }
};
const changeAccount:Scenario={
  async inspect(s){
    const u=s.ui;
    await my(s);await u.swipe(true,'软钱包');
    await u.tap('更多设置','软钱包',1300);await u.wait('账号与安全','退出登录');
    await u.tap('账号与安全','退出登录',1350);await u.wait('账号与安全','~登录账号');
    check(compact(u.one('~登录账号').label).includes(masked(s.target.fields.phone)),'账号安全页手机号与登录号不符');
  },
  async exercise(s){
    const u=s.ui;
    await u.tap('~登录账号','账号与安全',1400);await u.wait('账号手机号','修改手机号','服务提示');
    const current=()=>u.nodes.some(n=>compact(n.label).endsWith(masked(s.target.fields.phone)));
    guard(current(),'修改前委托账号不符');
    await u.tap('修改手机号','账号手机号',1300);await u.wait('同步修改账号和钱包手机号','取消','继续修改');
    check(u.has('~账号手机号需要与账号下各钱包关联手机号码相同'),'未展示同步修改范围');
    await u.tap('取消','继续修改');await u.wait('修改手机号');
    check(current()&&!u.has('继续修改'),'取消后原手机号未恢复');
  }
};
const receive:Scenario={
  async inspect(s){
    const u=s.ui;
    await my(s);await u.tap('支付设置','软钱包',1500);await u.wait('支付设置','小额免密','支付限额');
    guard(u.has('手机号收款设置')||u.has('转钱收钱设置'),'支付设置未找到收款功能');
    s.evidence='可见入口为'+(u.has('转钱收钱设置')?'转钱收钱设置':'手机号收款设置')+'。';
  },
  async exercise(s){
    const u=s.ui,expected=s.id==='CASE-035',entry=u.has('转钱收钱设置')?'转钱收钱设置':'手机号收款设置';
    await u.tap(entry,'支付设置',1600);await u.wait(entry,'返回');
    await u.until(()=>u.has('~转钱收款检查')||u.has('允许手机号收款','默认收款钱包设置'),'未读到收款设置内容');
    guard(u.has('~转钱收款检查'),'本版本仅有允许手机号收款、默认收款钱包设置。没有转钱收款检查，未验证'+(expected?'开启':'关闭')+'或真实转入');
    const field=u.one('~转钱收款检查');
    guard(field.attrs.checkable==='true','原表开关状态不可读');
    guard(field.attrs.checked===String(expected),'缺少相应开关状态的受控样本，不变更收款配置');
  }
};
const walletLoss:Scenario={
  inspect:s=>management(s,'钱包挂失'),
  async exercise(s){
    const u=s.ui,id=s.target.fields.walletId;
    await u.tap('钱包挂失','钱包管理',1500);await u.wait('钱包挂失','挂失钱包','服务提示');
    const rows=u.nodes.filter(n=>n.label.includes('浙商银行')&&digits(n.label.replace(/\d+个星号/g,'')).endsWith(id.slice(0,4)+id.slice(-4)));
    check(rows.length===1&&!u.has('账号挂失'),'挂失对象或机构无法匹配当前实名钱包');
    s.evidence='已确认本行实名钱包、编号和服务提示。未点击挂失钱包，原首页展示不变。';
  }
};
const release:Scenario={
  async inspect(s){
    const u=s.ui,id=s.target.fields.walletId;
    await my(s);await u.tap('#cl_me_wallet_manager','软钱包',1400);await u.wait('软钱包','#tv_overall_content');
    const row=u.one('#tv_overall_content');
    check(row.label.startsWith('浙商银行')&&digits(row.label)===id.slice(0,4)+id.slice(-4),'列表与当前钱包编号不一致');
    s.evidence='本行实名钱包分组为'+(u.has('已在首页展示')?'已在首页展示':'未在首页展示')+'。';
  },
  async exercise(s){
    const u=s.ui;
    guard(u.has('已挂失','未在首页展示'),'当前实名钱包正常展示，缺少已挂失实名测试样本及可恢复核身条件，未发起挂失');
    await u.tap('#tv_overall_content','已挂失',1300);await u.wait('~解挂');
  }
};
const closure:Scenario={
  inspect:s=>management(s,'注销钱包'),
  async exercise(s){
    const u=s.ui;
    guard(!u.has('注销账号'),'拒绝进入注销账号页面');
    await u.tap('注销钱包','钱包管理',1450);
    await u.wait('注销钱包','~您正在申请注销浙商银行的钱包','~仍要注销','返回');
    check(u.has('~注销后','~钱包快付','~消费红包'),'注销影响说明不完整');
    const timer=u.one('~仍要注销');
    if(timer.label!=='仍要注销')check(timer.attrs.enabled==='false','注销倒计时期间按钮可用');
    await u.until(()=>u.has('仍要注销'),'注销倒计时结束后未找到继续按钮',5);
    s.evidence='已核对注销影响，倒计时结束后按钮'+(u.one('仍要注销').attrs.enabled==='true'?'可用':'禁用')+
      '。原余额'+(s.targetBalance?'非零':'为零')+'，退出未注销。';
  }
};
const thresholds:Scenario={
  async inspect(s){
    const u=s.ui;
    await payEntry(s,'小额免密');await u.wait('小额免密服务协议','~小额免密 已打开','~免密限额 ');
    const current=u.one('~免密限额 ').label.match(/免密限额\s*(\d+)元/);
    guard(current&&Number(current[1])>0,'免密额度不可读');
    s.evidence='本行免密开关已开，设置额度 '+current[1]+' 元。';
  },
  async exercise(s){
    const u=s.ui;
    const label=u.one('~免密限额 ').label;
    const yuan=Number(label.match(/免密限额\s*(\d+)元/)?.[1]);
    await u.tap('~免密限额 ','小额免密服务协议');await u.wait('调整免密限额','编辑金额','关闭');
    guard(u.has(yuan+'元','~可调上限','~可调下限','~已打开'),'限额编辑器未核实当前额度及可调范围');
    const change=s.id==='CASE-018'?1:s.id==='CASE-019'?0:-1;
    const point=(yuan*100+change)/100;
    await u.tap('关闭','调整免密限额');await u.wait('小额免密服务协议');
    check(u.one('~免密限额 ').label===label&&u.has('~小额免密 已打开'),'取消后限额或开关变化');
    await verifyBoundary(s,yuan,change,point);
  }
};

// 历史订单只作只读回归。校验预先登记的收银台结果，再按同一商户、金额和凭证核验设备流水。
export function boundaryOrder(id:string,owner:string,limit:number,items:DataItem[]){
  guard(Number.isSafeInteger(limit)&&limit>1,'缺少有效免密上限');
  const change=id==='CASE-018'?1:id==='CASE-020'?-1:0;
  guard(change!==0,'等额场景标题要求免密，预期要求验密，需先澄清');
  const all=items.filter(x=>x.kind==='assertion'&&x.app===sitApp&&x.env==='sit'&&x.verified&&!x.skip&&
    x.fields.bank==='浙商银行'&&x.fields.source==='checkout'&&x.fields.business==='小额免密').map(x=>x.fields);
  const selected=all.filter(f=>f.caseId===id&&f.ownerRef===owner);
  if(!selected.length)return;
  guard(selected.length===1,'有多个免密订单，需按目标登记唯一凭证');
  const item=selected[0];
  guard(/^\d{16,48}$/.test(item.voucher)&&all.filter(x=>x.voucher===item.voucher).length===1&&
    item.merchant?.trim().length>=2&&!/[\r\n]|充值|转钱包|转银行卡/.test(item.merchant)&&item.status==='成功'&&
    item.limit===(limit/100).toFixed(2)&&item.amount===((limit+change)/100).toFixed(2)&&
    ['验密','免密'].includes(item.auth),'订单凭证、商户、历史限额或临界金额不符合本次目标');
  return item;
}
export function checkBoundaryReceipt(labels:string[],f:DataItem['fields']){
  const data=labels.map(t=>compact(t).replaceAll('点','.'));
  const references=data.map((value,i)=>value==='凭证号'?data[i+1]:value.match(/^凭证号(\d{16,48})$/)?.[1]).filter(Boolean);
  guard(references.length===1&&references[0]===f.voucher,'商户订单与设备流水的凭证号未匹配');
  check(data.includes('交易成功')&&data.includes('支出'+f.amount+'元')&&data.includes('消费-'+compact(f.merchant))&&
    f.auth===(f.caseId==='CASE-018'?'验密':'免密'),'收银台验密结果、商户或消费金额与目标不一致');
}
async function verifyBoundary(s:Session,yuan:number,change:number,point:number){
  const proof=change===0?undefined:boundaryOrder(s.id,s.target.id,yuan*100,listData({kind:'assertion',env:'sit',app:sitApp}));
  guard(proof,missingOrder(point,change,s.targetBalance));
  const u=s.ui;
  await u.tap('返回','小额免密服务协议',1200);await u.wait(picker);
  await leavePay(s);
  await openRecords(u,s.target);
  const start='消费-'+compact(proof.merchant)+',支出'+proof.amount+'元';
  const matches=u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&
    compact(n.label).replaceAll('点','.').replaceAll('，',',').startsWith(start));
  guard(matches.length===1,'当前流水列表没有唯一的同商户、同金额消费，未选择其他交易');
  u.touch(matches[0]);await u.refresh(1440);await u.wait('交易详情','当前状态');
  checkBoundaryReceipt(u.nodes.map(n=>n.label),proof);
  await exitReceipt(u);u.expectHome(s.target,s.targetBalance);
  s.evidence='已核对免密开关、限额与对应历史订单的验密结果和本行消费凭证。未发起新交易。';
}
function missingOrder(amount:number,change:number,balance:number) {
    return '实测限额对应'+(change>0?'高一分':change<0?'低一分':'等额')+'订单 '+amount.toFixed(2)+' 元。'+
      (change===0?'标题要求免密，预期要求验密，口径冲突。':'')+
      (balance<Math.round(amount*100)?'余额不足以单独覆盖。':'')+'缺同额历史商户凭证和新消费授权，未验证付款。';
}
export const accountScenarios:Record<string,Scenario>={
  'CASE-005':loss,'CASE-009':changeAccount,'CASE-018':thresholds,'CASE-019':thresholds,'CASE-020':thresholds,
  'CASE-035':receive,'CASE-036':receive,'CASE-066':walletLoss,'CASE-068':release,'CASE-083':closure,'CASE-086':closure,
};
