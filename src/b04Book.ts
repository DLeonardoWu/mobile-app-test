import {limitRound} from './limitRetest.ts';
import {mayHitLimit} from './b09Plan.ts';
import {bankCredit} from './b11Plan.ts';
import {createHash,randomInt} from 'node:crypto';
import {existsSync,mkdirSync,writeFileSync,readFileSync,unlinkSync,renameSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {reportsDir} from './record.ts';
import {dataFilePath} from './data.ts';
import {livePlan,liveLedger,liveLedgers,liveCents,pinRound} from './b04Plan.ts';
import {guard} from './sitDevice.ts';

export function pinForTest(original:string){
  guard(/^\d{6}$/.test(original),'缺少原支付密码资料');
  let value='';
  do{value=String(randomInt(100000,1000000));}
  while(value===original||new Set(value).size!==6||/(012|123|234|345|456|567|678|789|987|876|765|654|543|432|321|210)/.test(value));
  return value;
}

// 每个支付用例仅可提交一次。错误密码额外按完整钱包编号跨用例互斥，不能通过切换脚本重试。
export class LiveBook {
  root:string;
  recovery=join(dirname(dataFilePath()),'b04-pin-recovery.json');
  id:string;
  runId:string;
  payer:string;
  negative:boolean;
  previous:string;
  constructor(id:string,runId:string,wallet:string,previous=''){
    this.previous=previous;
    guard(livePlan(id)&&/^\d{16}$/.test(wallet),'未登记的业务或付款钱包');
    this.root=join(reportsDir(),liveLedger(id));
    this.id=id;this.runId=runId;
    this.payer=createHash('sha256').update(wallet).digest('hex');
    this.negative=livePlan(id)!.mode==='reject';
  }
  private name(){return this.id+(this.previous?'.after-'+this.previous:'');}
  private paths(){
    return [join(this.root,this.name()+'.json'),...(this.negative?[join(this.root,'wrong-'+this.payer+'.json')]:[])];
  }
  check(){
    const round=limitRound(this.id);
    guard(!round.blocked&&round.previous===this.previous&&(!round.payer||round.payer===this.payer),'上笔尚未核账、付款人不符或本次确认已失效');
    guard(!existsSync(this.recovery),'上次改密尚待恢复，请先核实本机恢复资料');
    guard(!existsSync(this.paths()[0]),'本轮已发起该业务，禁止再次提交，请核对本机记录');
    if(this.negative)guard(!existsSync(this.paths()[1]),'该钱包已用于一次错密测试，请换另一个已核实钱包');
    guard(liveLedgers.every(dir=>!existsSync(join(reportsDir(),dir,'pending.json'))),'上一笔主动业务未确认，请先核账');
  }
  reserve(before:number){
    this.check();
    mkdirSync(this.root,{recursive:true});
    const entry=JSON.stringify({id:this.id,runId:this.runId,payer:this.payer,before,cents:liveCents(this.id),negative:this.negative,at:new Date().toISOString()});
    for(const file of [join(this.root,'pending.json'),...this.paths()])
      writeFileSync(file,entry,{flag:'wx',mode:0o600,flush:true});
  }
  private own(file:string){
    const old=JSON.parse(readFileSync(file,'utf8'));
    guard(old.id===this.id&&old.runId===this.runId&&old.payer===this.payer,'业务记录已变化，禁止再次操作');
    return old;
  }
  recordPacketProof(proof:string,bankProof?:string){
    guard(livePlan(this.id)?.mode==='packetTrial'&&/^[a-f0-9]{64}$/.test(proof),'专属红包凭证无效');
    const file=join(this.root,'pending.json'),pending=this.own(file);
    this.own(this.paths()[0]);
    guard(pending.cents===100,'原单金额不符');
    if(bankProof!==undefined){
      guard(this.id==='CASE-144'&&pending.before>0&&pending.before<100&&pending.proof===proof&&!pending.bankProof&&
        /^[a-f0-9]{64}$/.test(bankProof)&&bankProof!==proof,'银行卡补足与原支出凭证不符');
    }else guard(!pending.proof,'原单已核对');
    const tmp=file+'.proof.tmp';
    writeFileSync(tmp,JSON.stringify({...pending,proof,bankProof}),{flag:'wx',mode:0o600,flush:true});
    this.own(file);renameSync(tmp,file);
  }
  keepPin(pin:string){
    guard(pinRound(this.id)&&/^\d{6}$/.test(pin),'改密恢复记录异常');
    this.own(join(this.root,'pending.json'));
    // 只在忽略同步的测试资料目录暂存，绝不写入报告或日志。
    writeFileSync(this.recovery,JSON.stringify({id:this.id,payer:this.payer,runId:this.runId,pin}),{flag:'wx',mode:0o600,flush:true});
  }
  claimTransfer(before:number){
    const pending=this.own(join(this.root,'pending.json'));
    guard(pinRound(this.id)&&pending.before===before&&this.own(this.recovery).pin,
      '本次改密记录与付款钱包或初始余额不一致');
    writeFileSync(join(this.root,this.id+'-submitted.json'),JSON.stringify({...pending,submittedAt:new Date().toISOString()}),
      {flag:'wx',mode:0o600,flush:true});
  }
  restored(){
    this.own(this.recovery);unlinkSync(this.recovery);
  }
  // 失败单留存原报告及钱包流水核对依据。仅结束该笔挂起，不计为补足或成功支付。
  closeCardFailure(after:number,proof:string,report:string){
    const file=join(this.root,'pending.json'),old=this.own(file);
    const reserved=this.own(this.paths()[0]);
    const validBefore=this.id==='CASE-144'&&old.before!==0
      ?Number.isSafeInteger(old.before)&&old.before>0&&old.before<100
      :(this.id==='CASE-031'||this.id==='CASE-144'&&!this.previous)&&old.before===0;
    guard(validBefore&&!old.proof&&!old.bankProof&&old.cents===liveCents(this.id)&&reserved.before===old.before&&
      reserved.cents===old.cents&&after===old.before&&/^[a-f0-9]{64}$/.test(proof)&&/^run-\d+-\d+-\d+$/.test(report),
      '需核实指定绑卡支付失败、余额和原交易列表均未变');
    writeFileSync(join(this.root,this.name()+'-checked.json'),JSON.stringify({...old,after,proof,failed:true,
      outcome:'支付失败，钱包余额及末笔流水未变',supplement:report,checkedAt:new Date().toISOString()}),{flag:'wx',flush:true});
    unlinkSync(file);
  }
  settle(after:number,proof:string,limited=false,bankProof?:string){
    const file=join(this.root,'pending.json'),old=this.own(file);
    for(const f of this.paths())this.own(f);
    guard(!limited||mayHitLimit(this.id),'不允许将本次交易视为超限');
    guard(!old.proof||old.proof===proof,'支出凭证与待核对原单不符');
    const short=this.id==='CASE-144';
    if(short)guard(old.before>0&&old.before<100&&after===0&&!!old.proof&&old.bankProof===bankProof,'红包补差须有实际余额、独立支出凭证且付款后余额为零');
    const funded=this.id==='CASE-031'&&old.before===0||short;
    guard(funded ? !!bankProof&&/^[a-f0-9]{64}$/.test(bankProof)&&/^[a-f0-9]{64}$/.test(proof)&&bankProof!==proof : !bankProof,
      '绑卡补足与支付支出须分别提供原始凭证');
    const delta=short?-old.before:this.negative||limited||funded?0:bankCredit(this.id)?old.cents:-old.cents;
    guard(!existsSync(this.recovery)&&proof&&old.cents===liveCents(this.id)&&after-old.before===delta,'缺少恢复、余额差或交易证据，禁止重试');
    writeFileSync(join(this.root,this.name()+'-checked.json'),JSON.stringify({...old,after,proof,bankProof,...(short?{bankCents:100-old.before}:{}),...(limited?{limited}:{}),checkedAt:new Date().toISOString()}),{flag:'wx',flush:true});
    unlinkSync(file);
  }
}
