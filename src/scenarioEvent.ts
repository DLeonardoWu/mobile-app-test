import type {Session} from './sitRun.ts';
import type {Scenario} from './independentRun.ts';
import {guard,check,SitDevice,cents} from './sitDevice.ts';
import type {DataItem} from './data.ts';
import {listData} from './data.ts';
import {sitApp} from './sitPlan.ts';
import {atHK} from './movementProof.ts';
import {eventRules,eventProof} from './eventProof.ts';
import {openQuotaTab,quotas} from './walletQuota.ts';
import {openRecords} from './fundsRun.ts';
import {identityInactive} from './scenarioStatus.ts';
import {purchaseLine} from './scenarioPurchase.ts';

const events=new WeakMap<Session,DataItem['fields']>();
export function prepareEvent(s:Session){
  const data=listData({app:sitApp,env:'sit'}),result=eventProof(s.id,data,s.target.id);
  guard(result.proof,result.message);
  const w=result.proof;
  if(eventRules[s.id].page==='数字身份')guard(data.filter(d=>d.kind==='device'&&d.verified&&!d.skip&&
    d.id===w.deviceRef&&d.fields.serial===s.ui.serial).length===1,'钱包事件凭证不属于当前登记设备');
  events.set(s,w);
  s.evidence='已核实当前本行钱包与'+eventRules[s.id].title+'对应的双端事件。';
}
function cardState(u:SitDevice,w:DataItem['fields']){
  guard(u.focus.endsWith('H5Activity')&&u.has('银行卡管理','返回'),'未确认银行卡管理');
  const cards=u.nodes.filter(n=>/储蓄卡|借记卡|信用卡|Mastercard|Visa/i.test(n.label)&&/\d{4}/.test(n.label));
  const expected=Number(w.cardCount);
  guard(cards.length===expected&&!u.has('~加载中')&&(expected>0||u.has('~绑定银行卡')),'可见卡片数与回执不匹配，不能以未加载或分页判定移除');
  const matches=cards.filter(n=>n.label.toLowerCase().includes(w.scheme.toLowerCase())&&n.label.replace(/\D/g,'').endsWith(w.cardTail));
  check(matches.length===(w.action==='绑卡'?1:0),'对应卡组织和尾号的卡片状态与本次事件不符');
}
function wallet(s:Session,w:DataItem['fields']){
  const u=s.ui,id=s.target.fields.walletId;
  const cards=u.all('~浙商银行').filter(n=>n.label.includes('元'));
  guard(u.has('钱包管理')&&cards.length===1,'未核实本行管理页唯一钱包');
  const row=cards[0].label;
  const number=row.split('浙商银行').at(-1)!.replace(/\d+个星号/g,'').replace(/\D/g,'');
  check(number===id.slice(0,4)+id.slice(-4),'钱包管理编号与原单所属钱包不符');
  if(s.id==='CASE-064')check(row.startsWith(w.before+','),'改名拦截后管理页与原名不符');
}
function declined(s:Session,w:DataItem['fields']){
  const u=s.ui;
  guard(u.focus.endsWith('H5Activity')&&u.has('交易记录','流水打印','筛选')&&!u.has('快捷筛选'),'当前不在本行交易列表');
  guard(s.targetBalance===cents(w.after),'钱包事件凭证的拒付后余额与当前不同，无法排除后续交易');
  const rows=u.nodes.filter(n=>n.attrs.class==='android.widget.Button'&&/收入|支出/.test(n.label));
  guard(rows.length>0,'拒付核对未读取到历史流水，不能以空白页面判断未扣款');
  guard(!rows.some(n=>rejectedCandidate(n.label,w)),'首屏有相同业务与金额的流水，无法排除其他交易');
}
export function rejectedCandidate(label:string,w:DataItem['fields']){
  const kind=w.action;
  if(!['转钱包','充钱包','转银行卡'].includes(kind))return purchaseLine(label,w.merchant,w.amount,false);
  const line=label.replace(/[\s,，]/g,'').replaceAll('点','.');
  const direction=kind==='充钱包'?'收入':'支出';
  if(!line.startsWith(kind==='转钱包'?'转钱包-转给':kind)||!line.includes(direction+w.amount+'元'))return false;
  // 仅排除拒付日之前的流水。同日列表和详情的时间可能不同，时间不全也保留核查。
  const m=line.match(/元(\d{4})年(\d{1,2})月(\d{1,2})日(\d{1,2}):(\d\d)(?:余额|$)/);
  if(!m||!w.occurredAt)return true;
  const row=atHK(m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0')+' '+m[4].padStart(2,'0')+':'+m[5]+':00');
  const event=atHK(w.occurredAt);
  return !Number.isFinite(row)||!Number.isFinite(event)||Math.floor(row/86_400_000)>=Math.floor(event/86_400_000);
}
function verify(s:Session){
  const u=s.ui,w=events.get(s);
  guard(w,'缺少钱包事件凭证');
  switch(eventRules[s.id].page){
    case '银行卡管理':cardState(u,w);break;
    case '钱包管理':wallet(s,w);break;
    case '钱包限额':
      guard(quotas(u,'消费','info').every(v=>v>=0),'限额数值不可读');
      check(u.has('~当前钱包为'+w.after+'钱包'),'钱包限额页明示的当前等级与回执不符');break;
    case '交易记录':declined(s,w);break;
    case '数字身份':guard(u.has('软钱包','创建我的数字身份')&&!u.has('数字身份管理'),'未确认本机数字身份的未开通状态');
  }
}
const outcome:Scenario={
  sensitive:['inspect','exercise'],
  async inspect(s){
    const u=s.ui;
    switch(eventRules[s.id].page){
      case '数字身份':await u.my(s.target);break;
      case '交易记录':await openRecords(u,s.target);break;
      case '钱包限额':await openQuotaTab(s,'消费',false);break;
      case '银行卡管理':
        await u.openBack(s.target);await u.tap('银行卡管理','更多功能',2050);
        await u.wait('银行卡管理','返回','~绑定银行卡');break;
      case '钱包管理':
        await u.openBack(s.target);await u.tap('更多功能','浙商银行',1480);
        await u.wait('钱包管理','~浙商银行');break;
    }
    verify(s);
  },
  async exercise(s){
    const u=s.ui;
    if(eventRules[s.id].page==='数字身份'){await identityInactive(s);return;}
    await u.refresh(920);verify(s);
    if(s.id==='CASE-064'){
      const w=events.get(s)!;
      await u.back('钱包管理');await u.front();await u.waitFront(s.target);u.expectHome(s.target,s.targetBalance);
      check(u.nodes.some(n=>n.label===w.before),'改名拦截后首页名称已改变');
    }
    s.evidence='复核当前本行'+eventRules[s.id].page+'与事件凭证，原操作和原提示未重新触发。';
  }
};
export async function leaveEvent(s:Session){
  const u=s.ui;
  if(eventRules[s.id].page==='钱包限额'&&u.focus.endsWith('H5Activity')&&u.has('钱包限额','返回')){
    await u.tap('返回','钱包限额',1300);await u.wait('更多功能','浙商银行');
  }
}
export const eventScenarios:Record<string,Scenario>=Object.fromEntries(Object.keys(eventRules).map(id=>[id,outcome]));
