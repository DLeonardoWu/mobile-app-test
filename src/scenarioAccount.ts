import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {guard,check,masked} from './sitDevice.ts';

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
export const accountScenarios:Record<string,Scenario>={
  'CASE-009':changeAccount,
  'CASE-083':closure,'CASE-086':closure,
};
