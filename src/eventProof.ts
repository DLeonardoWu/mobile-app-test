import type {DataItem} from './data.ts';
import {usableData,minor,validMerchant} from './commerceProof.ts';
import {atHK} from './movementProof.ts';

type Fields=DataItem['fields'];
type Page='钱包管理'|'钱包限额'|'银行卡管理'|'数字身份'|'交易记录';
type Rule={title:string;page:Page;tags:Fields;status:string};
const event=(title:string,page:Page,tags:Fields,status='成功'):Rule=>({title,page,tags,status});
export const eventRules:Record<string,Rule>={
  'CASE-011':event('共建应用拉起开户','钱包管理',{action:'开户',channel:'共建应用',before:'未开通',after:'已开通'}),
  'CASE-013':event('境外手机号正向开户','钱包管理',{action:'开户',channel:'境外手机号',before:'未开通',after:'已开通'}),
  'CASE-046':event('生僻字用户升级','钱包限额',{action:'升级',nameType:'生僻字',after:'二类'}),
  'CASE-047':event('含间隔号姓名拍照升级','钱包限额',{action:'升级',nameType:'含间隔号',method:'拍照上传',after:'二类'}),
  'CASE-048':event('二十五字姓名升级','钱包限额',{action:'升级',nameType:'二十五字',after:'二类'}),
  'CASE-049':event('回乡证拍照及 NFC 四升三','钱包限额',{action:'升级',document:'回乡证',nfc:'支持',method:'拍照及NFC',before:'四类',after:'三类'}),
  'CASE-050':event('回乡证无 NFC 拍照四升三','钱包限额',{action:'升级',document:'回乡证',nfc:'不支持',method:'拍照上传',before:'四类',after:'三类'}),
  'CASE-056':event('境外 Mastercard 绑卡','银行卡管理',{action:'绑卡',scheme:'Mastercard',before:'未绑定',after:'已绑定'}),
  'CASE-057':event('境外 Mastercard 移除','银行卡管理',{action:'移除',scheme:'Mastercard',before:'已绑定',after:'已移除'}),
  'CASE-058':event('境外 Visa 绑卡','银行卡管理',{action:'绑卡',scheme:'Visa',before:'未绑定',after:'已绑定'}),
  'CASE-059':event('境外 Visa 移除','银行卡管理',{action:'移除',scheme:'Visa',before:'已绑定',after:'已移除'}),
  'CASE-064':event('钱包名称拦截及原名保留','钱包管理',{action:'改名',reason:'敏感词'},'拒绝'),
  'CASE-192':event('重装后数字身份状态','数字身份',{action:'卸载重装',before:'已开通',after:'未开通'}),
  'CASE-193':event('异机删除全部数字身份','数字身份',{action:'异机全部删除',before:'已开通',after:'未开通'}),
  'CASE-389-TRANSFER':event('转钱支付密码报错','交易记录',{action:'转钱包',auth:'支付密码',reason:'密码错误'},'拒绝'),
  'CASE-390-CHARGE':event('充钱包密码报错','交易记录',{action:'充钱包',auth:'支付密码',reason:'密码错误'},'拒绝'),
  'CASE-391-DEPOSIT':event('存银行密码报错','交易记录',{action:'转银行卡',auth:'支付密码',reason:'密码错误'},'拒绝'),
  'CASE-392':event('主扫支付密码报错','交易记录',{action:'主扫',auth:'支付密码',reason:'密码错误'},'拒绝'),
  'CASE-393':event('被扫支付密码报错','交易记录',{action:'被扫',auth:'支付密码',reason:'密码错误'},'拒绝'),
  'CASE-394':event('四升三实名信息不一致','钱包限额',{action:'升级',target:'三类',before:'四类',after:'四类',reason:'姓名证件不一致'},'拒绝'),
  'CASE-395':event('生物支付验证失败','交易记录',{action:'生物支付',auth:'生物验证',reason:'生物验证失败'},'拒绝')
};
const ref=(v:string)=>typeof v==='string'&&/^[\w-]{4,64}$/.test(v);
const overseas=(id:string)=>['CASE-013','CASE-049','CASE-050','CASE-056','CASE-057','CASE-058','CASE-059'].includes(id);
type Result={message:string;proof?:Fields};
export function eventProof(id:string,data:DataItem[],owner?:string):Result{
  if(!Object.hasOwn(eventRules,id))return {message:'未知状态核对类型'};
  const r=eventRules[id];
  const valid=usableData(data),all=valid.filter(a=>a.kind==='assertion'&&a.fields.business==='钱包事件').map(a=>a.fields);
  const rows=all.filter(f=>f.caseId===id),p=rows.find(f=>f.source==='institution'),w=rows.find(f=>f.source==='wallet');
  if(rows.length!==2||!p||!w)return {message:'缺少钱包事件凭证。'+r.title+'需一组机构与客户端记录'};
  if(!p.ownerRef||p.ownerRef!==w.ownerRef||owner!==undefined&&p.ownerRef!==owner||
    !ref(p.orderNo)||w.orderNo!==p.orderNo||all.some(f=>f.caseId!==id&&f.orderNo===p.orderNo)||
    !Number.isFinite(atHK(p.occurredAt))||!(atHK(w.occurredAt)>=atHK(p.occurredAt))||
    p.status!==r.status||w.status!==r.status||Object.entries(r.tags).some(([k,v])=>p[k]!==v)||
    w.action!==p.action||p.before!==w.before||p.after!==w.after)
    return {message:'钱包事件凭证的关联号、时间、业务类型或前后状态不符'};
  const accounts=valid.filter(a=>a.kind==='account'&&a.id===p.ownerRef&&/^\d{16}$/.test(a.fields.walletId));
  if(accounts.length!==1)return {message:'钱包事件凭证未关联唯一的本行钱包'};
  const wallet=accounts[0].fields;
  if(overseas(id)&&wallet.walletRegion!=='境外')return {message:'钱包事件凭证需要核实境外钱包'};
  if(r.status==='拒绝'&&(p.reason!==w.reason||!w.prompt?.trim()))return {message:'钱包事件凭证缺少拒绝原因和实际提示'};
  if(id==='CASE-011'&&(!ref(p.partnerRef)||!ref(w.callbackRef)||p.partnerRef!==w.partnerRef))
    return {message:'钱包事件凭证缺少共建应用标识或回调'};
  if(id==='CASE-013'&&(!/^\+?[1-9]\d{6,14}$/.test(wallet.phone)||/^\+?86/.test(wallet.phone)||/^1\d{10}$/.test(wallet.phone)))
    return {message:'钱包事件凭证缺少可核实的境外手机号'};
  if(r.page==='钱包限额'){
    if(!['四类','三类'].includes(p.before)||wallet.walletLevel!==p.after)return {message:'钱包事件凭证与当前实际等级不一致'};
    const name=wallet.name??'';
    if(id==='CASE-046'&&(!/^U\+[0-9A-F]{4,6}$/.test(p.glyphCode)||![...name].some(c=>/\p{Script=Han}/u.test(c)&&c.codePointAt(0)===parseInt(p.glyphCode.slice(2),16)))||
      id==='CASE-047'&&!/^\p{Script=Han}+(·\p{Script=Han}+)+$/u.test(name)||
      id==='CASE-048'&&!/^\p{Script=Han}{25}$/u.test(name))
      return {message:'钱包事件凭证未核实目标姓名特征'};
    if(id==='CASE-394'&&!/(姓名|身份|证件).*(不一致|不匹配|不符)/.test(w.prompt))
      return {message:'钱包事件凭证未显示实名信息不符的明确提示'};
  }
  if(r.page==='银行卡管理'&&(!/^\d{4}$/.test(p.cardTail)||w.cardTail!==p.cardTail||w.scheme!==p.scheme||
    !/^\d{1,2}$/.test(p.cardCount)||!/^\d{1,2}$/.test(w.cardCount)||Number(w.cardCount)-Number(p.cardCount)!==(p.action==='绑卡'?1:-1)))
    return {message:'钱包事件凭证未核实卡组织、尾号和卡片数量变化'};
  if(id==='CASE-064'&&(!ref(p.lexiconRef)||!p.before?.trim()||p.before!==p.after||!/(敏感|违规|不符合|不允许)/.test(w.prompt)))
    return {message:'钱包事件凭证缺少词条编号、原名未变证据或明确拦截提示'};
  if(r.page==='数字身份'){
    const devices=data.filter(a=>a.kind==='device'&&a.env==='sit'&&a.verified&&!a.skip&&
      (a.app==='cn.gov.pbc.dcep'||a.app==='*')&&a.fields.serial);
    const device=(key:string)=>devices.filter(a=>a.id===key).length===1;
    if(!ref(w.deviceRef)||!ref(p.deviceRef)||!device(w.deviceRef)||
       (id==='CASE-192'?(p.deviceRef!==w.deviceRef||!ref(p.installRef)||!ref(w.installRef)||p.installRef===w.installRef):
       (p.deviceRef===w.deviceRef||!device(p.deviceRef)||devices.find(a=>a.id===p.deviceRef)?.fields.serial===devices.find(a=>a.id===w.deviceRef)?.fields.serial||p.scope!=='全部设备')))
      return {message:'钱包事件凭证的本机、安装标识或异机删除范围不符'};
  }
  if(r.page==='交易记录'){
    if(id==='CASE-389-TRANSFER'){
      if(!/^\d{16}$/.test(p.peerWallet)||p.peerWallet===wallet.walletId||p.peerWallet!==w.peerWallet)
        return {message:'钱包事件凭证未确认原转钱对端'};
    }else if(id==='CASE-390-CHARGE'||id==='CASE-391-DEPOSIT'){
      if(!/^\d{4}$/.test(p.cardTail)||p.cardTail!==w.cardTail||!wallet.cardNo?.endsWith(p.cardTail))
        return {message:'钱包事件凭证未确认本行原卡尾号'};
    }else if(!validMerchant(p.merchant)||w.merchant!==p.merchant)return {message:'钱包事件凭证商户不符'};
    if(!(minor(p.amount)>0)||w.amount!==p.amount||
      minor(p.debited)!==0||minor(w.before)!==minor(w.after)||w.receipt!=='未产生'||
      (id==='CASE-395'?(!['指纹','人脸'].includes(p.challenge)||!/(指纹|人脸|生物).*(不匹配|错误|失败)/.test(w.prompt)):
      (!/^(?:支付)?密码(?:输入)?(?:错误|不正确|有误)/.test(w.prompt)||w.screen!=='原验证页')))
      return {message:'钱包事件凭证缺少拒绝提示、未扣款或余额未变证据'};
  }
  return {message:'机构和钱包事件匹配，仍需核对当前设备',proof:r.page==='交易记录'?{...w,occurredAt:p.occurredAt}:w};
}
