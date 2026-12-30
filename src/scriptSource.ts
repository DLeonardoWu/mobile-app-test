import {readFileSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {readOnce} from './readBatch.ts';
import {stripTypeScriptTypes} from 'node:module';
import {groups} from './fundsPlan.ts';
import {scanTrial} from './b12Plan.ts';
import {livePlan} from './b04Plan.ts';
import {scenarioModules,scenarios} from './independentRun.ts';
import {isFresh,isNotification,isProtection,isQuota,isSessionCase,isSwitch,sitApp,sitSpec} from './sitPlan.ts';

// 只从执行注册表和固定入口选文件。请求、用例 YAML 和数据引用均不能指定本地路径。
type Entry=[file:string,entry:string,label:string];
export function scriptEntries(app:string,id:string):Entry[]{
  if(app===sitApp){
    if(groups.card.includes(id))return [['fundsRun','cardLeg','充存联跑']];
    if(groups.phone.includes(id))return [['fundsRun','phonePair','转账联跑']];
  }
  if(!sitSpec(app,id))return [['replayRun','runPlannedReplay','通用回放'],['replayRun','executeStep','执行步骤']];
  if(isSessionCase(id))return [['sessionCases','runSessionCase','登录与退出']];
  const mode=livePlan(id)?.mode;
  if(id==='CASE-031')return [['cardOrder','cardOrder','双卡调序与恢复'],['b08Live','runPosPayment','零余额商户实付'],
    ['pos','preparePos','POS 请求'],['b08Live','fundingReceipt','补足凭证与实际银行卡'],['b10Plan','orderedPayment','用例步骤']];
  if(mode==='smallPay')return [
    isSwitch(id)?['paySettings','toggleCycle','开关与恢复']:['sitRun','limits','调额与恢复'],
    ['b08Live','runPosPayment','消费与核账'],['b08Live','posCashier','验密判断'],
    ['pos','preparePos','POS 请求'],['pos','paymentNumber','动态取码'],
    ['fundsRun','verifyReceiptDetail','凭证校验'],['b08Plan','smallPayPlan','用例步骤']
  ];
  if(mode==='boundary'||mode==='topupTrial')return [['b08Live','runTransferCheck','转账验证'],
    ...(mode==='boundary'?[['walletQuota','runQuota','限额设置'] as Entry]:[])];
  if(id==='CASE-182')return [['scenarioServices','inspect','消费红包'],['scenarioServices','exercise','核销记录'],['merchantScan','scanWeifutong','相册主扫'],['merchantScan','installMerchantCode','部署与原图核对'],['merchantScan','merchantPoint','校验图库中的商户码']];
  if(id==='CASE-144')return [['b13Live','runPacketTrial','发放红包'],['b13Live','selectRecharge','选择本人绑卡补足'],['b08Live','fundingReceipt','银行卡充值凭证'],['b13Live','receivePacket','领取与入账'],['fundsRun','openRecords','重查钱包流水']];
  if(mode==='groupTrial')return [['groupPacket','runGroup','发放和换号领取'],['scenarioRed','prepareGroup','类型与份额'],['groupPacket','localLink','本机复制原链接'],['groupPacket','openLocalPacket','打开原单']];
  if(mode==='packetTrial')return [['b13Live','runPacketTrial','专属红包'],...(id==='CASE-143'?[]:[['b13Live','receivePacket','领取与入账']] as Entry[])];
  if(id==='CASE-036')return [['b12Live','runReceiptOff','关闭手机号收款']];
  if(scanTrial(id))return [['scanTransfer','runCollection','扫码收钱与双方核账'],['scanTransfer','pickSaved','选择原图'],
    ['scenarioCollect','receiptCode','收钱页和金额'],['scanTransfer','matchSerial','比对双方流水号'],['b12Live','registeredLogin','账号切换'],
    ...id==='CASE-130'?[['scenarioCollect','refreshCheck','刷新前后比对'],['scanTransfer','checkOldCodes','重复扫码和过期提示']] as Entry[]:[],
    ...id==='CASE-131'?[['scenarioCollect','enableVoice','开启到账语音'],['scenarioCollect','restoreVoice','恢复到账语音']] as Entry[]:[]];
  if(mode==='transferTrial')return [['b12Live','runTransferTrial','转账与收款']];
  if(mode==='bankTrial')return [['b11Live','runBankTrial','银行账户交易']];
  if(mode)return [['b04Live','runLive','交易验证']];
  if(id==='CASE-005')return [['walletLifecycle','runFresh','注册新号'],['accountProtection','jointLoss','联合挂失'],['sitRun','restoreLostWallet','恢复钱包']];
  if(id==='CASE-068')return [['sitRun','restoreLostWallet','解除挂失']];
  if(['CASE-066','CASE-067','CASE-069'].includes(id))return [['sitRun','lossCycle','钱包挂失']];
  const group=Object.keys(scenarioModules).find(key=>Object.hasOwn(scenarioModules[key],id)&&scenarioModules[key][id]===scenarios[id]);
  if(group){
    const parts:Entry[]=[[group,'inspect','检查条件'],[group,'exercise','业务操作']];
    if(scenarios[id].submit)parts.push([group,'submit',id==='CASE-195'?'单次申请与核身拦截':'提交验证']);
    if(id==='CASE-195')parts.push(['independentRun','returnFromScenario','核验页退出']);
    if(id==='CASE-002'||id==='CASE-003')parts.push(['loginReset','resetLogin','密码重置']);
    return [...parts,['independentRun','runIndependent','执行与恢复']];
  }
  if(isFresh(id))return [['walletLifecycle','runFresh','账号与钱包']];
  if(isProtection(id))return [['accountProtection','jointLoss','联合挂失'],['sitRun','restoreLostWallet','恢复钱包']];
  if(isNotification(id))return [['notifications','notificationRun','通知检查']];
  if(isQuota(id))return [['walletQuota','runQuota','限额设置']];
  if(id==='CASE-052')return [['sitRun','agreements','协议检查']];
  if(id==='CASE-063'||id==='CASE-065')return [['sitRun','rename','钱包名称']];
  return [];
}

const root=realpathSync(dirname(fileURLToPath(import.meta.url)));
function redact(code:string){
  return code.replace(/\d{11,}[Xx]?/g,'••••')
    .replace(/(\b(?:\w*(?:pwd|password|secret|token|apiKey)|phone|smsCode|cardNo|idCard|walletId|serial)\s*[:=]+\s*)["'\x60][^"'\x60\r\n]+["'\x60]/gi,"$1'••••'");
}

// 场景入口可能绑定到命名函数。保留入口键用于跳转，同时展示真实实现名称。
export function entryName(id:string,entry:string){
  if(entry==='inspect'||entry==='exercise'||entry==='submit')return scenarios[id]?.[entry]?.name||entry;
  return entry;
}
export function scriptSource(app:string,id:string){
  const files:Record<string,string>={};
  const links:{file:string;entry:string;symbol:string;label:string;line:number}[]=[];
  const refs=scriptEntries(app,id);
  if(sitSpec(app,id))refs.push(['sitRun','run','SIT 调度']);
  for(const [module,entry,label] of refs){
    const file='src/'+module+'.ts';
    try{
      const path=realpathSync(join(root,module+'.ts'));
      if(dirname(path)!==root||path!==join(root,module+'.ts'))continue;
      const source=readOnce('ts:'+path,()=>readFileSync(path,'utf8'));
      let offset:number;
      if(entry==='inspect'||entry==='exercise'||entry==='submit'){
        // 工厂生成的场景也要指到实际执行的方法。Node 擦除类型时保留源码位置。
        const body=Function.prototype.toString.call(scenarios[id][entry]);
        offset=readOnce('erased:'+path,()=>stripTypeScriptTypes(source)).indexOf(body);
      }else{
        offset=entry==='run'?source.search(/^  async run\(/m):
          source.search(new RegExp('^(?:export )?(?:async )?function '+entry+'\\s*\\(','m'));
      }
      if(offset<0)continue;
      files[file]??=readOnce('redact:'+path,()=>redact(source));
      links.push({file,entry,symbol:entryName(id,entry),label,line:source.slice(0,offset).split('\n').length});
    }catch{/* 工作区缺失或发生变化时不猜测其他入口。 */}
  }
  return {files:Object.entries(files).map(([file,code])=>({file,code})),links,shared:refs[0]?.[0]==='replayRun'};
}
