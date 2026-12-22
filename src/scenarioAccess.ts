import {guard,check,SitDevice} from './sitDevice.ts';
import type {Scenario} from './independentRun.ts';
import type {Session} from './sitRun.ts';
import {payEntry,payRow,picker} from './paySettings.ts';
import {documentStatus} from './replayRun.ts';

const digital='创建我的数字身份',title='创建数字身份',terms='数字身份服务协议',create='立即创建';
const center='用户保护中心',query='查询本人实名钱包',risk='风险管控申诉';
async function myWallet(s:Session){
  const u=s.ui;
  await u.my(s.target);
  guard(u.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1','需要唯一的本行钱包');
}
export function digitalLink(u:SitDevice){
  guard(u.focus.endsWith('H5Activity')&&u.has(title,create,'身份快验','安全可靠','点击“立即创建”即同意','返回'),
    '未确认数字身份介绍和授权提示');
  const link=u.one(terms);
  guard(link.attrs.clickable==='true'&&link.attrs.class==='android.widget.Button'&&link.bounds[3]<u.one(create).bounds[1],
    '协议链接与创建按钮不能明确区分');
  return link;
}
const identity:Scenario={
  async inspect(s){
    const u=s.ui;
    await myWallet(s);
    guard(u.has(digital),'当前不是未创建数字身份的账号');
    await u.tap(digital,'软钱包',1400);
    await u.until(()=>u.has(title,terms,create),'未加载数字身份创建页',5);
    digitalLink(u);
  },
  async exercise(s){
    const u=s.ui;
    u.touch(digitalLink(u));await u.refresh(1550);
    await u.wait('#title_left_ly','#web_view');
    const status=()=>documentStatus(u.nodes.map(n=>n.label),terms);
    for(let i=0;i<4&&!status().ok;i++)await u.refresh(750);
    guard(u.focus.endsWith('DcepWebActivity')&&u.has('#title_left_ly','返回'),'未确认数字身份协议页面');
    const proof=status();
    await u.tap('#title_left_ly','返回',1400);await u.wait(title,create);
    digitalLink(u);
    await u.tap('返回',title,1300);await u.wait('软钱包',digital);
    check(proof.ok,'数字身份协议无法阅读，'+proof.detail);
    s.evidence='数字身份协议'+proof.detail+'。返回后仍显示创建入口，未开通数字身份。';
  }
};
export function checkQuery(u:SitDevice){
  guard(u.focus.endsWith('H5Activity')&&u.has('查询须知','~钱包信息查询涉及您的个人隐私','申请查询','返回'),
    '未确认本人实名钱包查询须知');
  const consent=u.nodes.filter(n=>n.attrs.class==='android.widget.CheckBox');
  const policy=u.all('个人钱包查询授权及服务协议').filter(n=>n.attrs.clickable==='true');
  check(u.has('我已阅读并同意','请先阅读同意协议')&&consent.length===1&&consent[0].attrs.checked==='false'&&
    policy.length===1&&u.one('申请查询').attrs.enabled==='false','未授权时个人钱包查询按钮或协议状态异常');
}
export function checkAppeal(s:Session){
  const u=s.ui,id=s.target.fields.walletId;
  guard(u.focus.endsWith('RiskLimitAppealMainActivity')&&u.has('申诉钱包选择',risk,'继续'),
    '未核实风险管控申诉入口');
  const item=u.one('#ll_select_wallet').label;
  const mask=id.slice(0,4)+id.slice(-4);
  guard(item.startsWith('浙商银行')&&item.replace(/\D/g,'')===mask&&
    u.one('#tv_select_appeal_wallet').label.replace(/\D/g,'')===mask,'申诉对象与本次本行钱包不符');
  const hint=u.one('#tv_appeal_hint').label;
  check(u.one('#tv_support_banks').label.includes('浙商银行')&&u.has('~每次仅支持对1个钱包进行申诉')&&
    ['人脸识别','NFC','同意','身份证件号码'].every(t=>hint.includes(t)),'机构范围、单钱包申诉限制或核身授权提示缺失');
}
const protection:Scenario={
  async inspect(s){
    const u=s.ui;
    await myWallet(s);
    if(!u.has(center))await u.swipe(true,'软钱包');
    await u.tap('#tv_me_user_protect','软钱包',1450);await u.wait(center,'账号/钱包挂失');
    guard(u.focus.endsWith('UserProtectCenterActivity')&&u.has(query,risk),'未核实用户保护中心');
  },
  async exercise(s){
    const u=s.ui,wallet=s.id==='CASE-195';
    const rows=u.all(wallet?query:risk).filter(n=>n.id==='ll_root');
    guard(rows.length===1,'保护中心入口缺失或有歧义');
    u.touch(rows[0]);await u.refresh(1550);
    if(wallet){
      await u.until(()=>u.has('查询须知','申请查询'),'查询须知未加载',5);
      checkQuery(u);
      s.evidence='本人钱包查询协议默认未选，申请查询不可用。未同意查询或停用钱包。';
    }else{
      await u.wait('申诉钱包选择',risk);
      checkAppeal(s);
      s.evidence='申诉页钱包编号、机构、单钱包限制和人脸及 NFC 提示匹配。未确认冻结、未点继续或提交材料。';
    }
  }
};
export function bioGuide(u:SitDevice){
  guard(u.focus.endsWith('VerificationBioGuideActivity')&&u.has('生物支付','指纹支付','返回','#verification_guide_start_bt'),
    '没有看到未开通指纹支付的本行钱包，未更改配置');
  const detail=u.one('#verification_guide_details_tv').label;
  const start=u.one('#verification_guide_start_bt');
  check(start.label==='开启'&&start.attrs.enabled==='true'&&['转账','兑换','消费','指纹'].every(t=>detail.includes(t)),
    '开启入口不可用或指纹支付说明不完整');
}
const bio:Scenario={
  async inspect(s){
    const u=s.ui;
    if(s.id==='CASE-037')await payEntry(s,'生物支付');
    else{
      await u.openBack(s.target);await u.wait('生物支付','更多功能');
      await u.tap('生物支付','更多功能',1400);
    }
    await u.until(()=>u.has('生物支付','指纹支付')||u.has('~关闭指纹支付'),'未进入本行生物支付设置');
    bioGuide(u);
  },
  async exercise(s){
    const u=s.ui;
    bioGuide(u);
    await u.tap('#title_left_ly','指纹支付',1200);
    if(s.id==='CASE-037'){
      await u.wait(picker,'~浙商银行,');
      payRow(u,s.target.fields.phone);
    }else{
      await u.wait('更多功能','生物支付','浙商银行');
      guard(u.one('#main_back_iv_top_logo').label==='浙商银行','返回后卡背机构不匹配');
    }
    s.evidence='从'+(s.id==='CASE-037'?'支付设置的唯一钱包':'本行钱包卡背')+'进入指纹支付引导页，开启按钮可用，退出路径正确。未点击开启或进行生物验证。';
  }
};
const levels='选择升级实名钱包类型',current='当前为四类匿名钱包';
export function gradeChoice(u:SitDevice,third:boolean){
  guard(u.focus.endsWith('H5Activity')&&u.has('浙商银行',levels,'返回','~当前钱包未实名','二类钱包','三类钱包'),
    '未确认本行四类钱包升级页');
  const yes=third?'升级到三类钱包':'升级到二类钱包',no=third?'升级到二类钱包':'升级到三类钱包';
  check(u.all(yes).length===1&&!u.has(no)&&u.one(yes).attrs.enabled==='true'&&
    (third?u.has('~仅需实名认证，无需绑卡')&&!u.has('绑定银行卡'):u.has('实名认证','绑定银行卡')),
    '选中的目标等级、实名条件或绑卡要求不一致');
}
const grade:Scenario={
  async inspect(s){
    const u=s.ui;
    await u.openBack(s.target);
    await u.tap('钱包升级','更多功能',1650);await u.wait(levels,'点击了解钱包类型','浙商银行');
    gradeChoice(u,false);
    await u.tap('点击了解钱包类型',levels,1200);
    await u.wait(current,'完成','~二类:','~三类:','~四类:');
    await u.tap('完成',current,1200);await u.wait(levels,'浙商银行');
    gradeChoice(u,false);
  },
  async exercise(s){
    const u=s.ui,third=s.id==='CASE-042';
    if(third){
      await u.tap('三类钱包',levels,1100);
      gradeChoice(u,true);
      s.evidence='当前四类，选三类后按钮与无需绑卡说明一致。未提交实名认证或升级。';
    }else{
      gradeChoice(u,false);
      s.evidence='当前四类，二类升级明确要求实名认证和绑定银行卡。未提交升级或进行 NFC 验证。';
    }
  }
};
export const accessScenarios:Record<string,Scenario>={
  'CASE-042':grade,'CASE-044':grade,'CASE-037':bio,'CASE-075':bio,
  'CASE-190':identity,'CASE-195':protection,'CASE-334':protection
};
