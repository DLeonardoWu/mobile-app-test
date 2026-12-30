import {lookup} from './references.ts';
import {knowledge,mismatch} from './knowledge.ts';
import {createHash} from 'node:crypto';
import type {StudioModel} from './aiModel.ts';
import {planReplay,buildPlanReplay,type PlanResult} from './replay.ts';
import {checkReplay} from './preflight.ts';
import {sectionApp as app,sections} from './sections.ts';
import type {FlowAsset} from './assetlib.ts';

export const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export class DeskError extends Error{}
export function requireDesk(ok:unknown,message:string):asserts ok{if(!ok)throw new DeskError(message);}
export const levels=['不限','二类','四类'];
// 任何模型只输出能力编号。可执行路径、断言及返回动作全部由本机生成。
export const capabilities=[
  ['summary','交易记录页可见收入、支出和余额','CASE-087'],
  ['filter','按充钱包类型筛选，所有可见交易行均为充钱包','CASE-090'],
  ['period','检查上月、近三月、近一年快捷筛选的日期区间和可见交易日期','CASE-092'],
  ['detail','打开交易详情，检查状态、时间和凭证号字段','CASE-089'],
  ['issue','从充钱包交易进入问题反馈，检查问题类别，不提交','CASE-095'],
  ['opened','钱包开通日期为有效日期，协议与隐私政策入口可见','CASE-079'],
  ['name','钱包管理页有钱包名称和浙商银行','CHECK-NAME'],
  ['cards','银行卡管理页有绑定及扣款入口','CHECK-CARD-BIND'],
  ['small','小额免密设置页有限额和服务协议入口','CHECK-SMALL'],
  ['spend','查看本行钱包消费限额明细','CHECK-SPENDING'],
  ['transferLimit','查看本行转钱包限额明细','CHECK-TRANSFER-LIMIT'],
  ['receive','查看允许手机号收款及默认收款钱包设置','CHECK-PHONE-RECEIVE'],
  ['security','登录账号与安全入口','CHECK-LOGIN-ID'],
  ['wallets','软钱包列表、分组和机构','CHECK-WALLET-LIST'],
  ['password','钱包支付密码管理页面的修改和找回入口','CHECK-PASSWORD'],
  ['settings','更多设置页显示账号与安全','@settings','账号与安全'],
  ['back','卡背显示交易记录','@card_back','交易记录'],
  ['my','我的页面显示软钱包','@my','软钱包'],
  ['list','交易记录页显示流水打印和筛选','@transactions','流水打印','筛选'],
  ['wallet','钱包管理页显示钱包资产','@wallet_top','钱包管理','钱包资产'],
];
export type Recipe={goals:string[];level:string;label:string;sample?:string};
export function recipe(value:unknown):Recipe{
  const r=value as Recipe;
  requireDesk(r&&Array.isArray(r.goals)&&r.goals.length>0&&r.goals.length<=3&&
    new Set(r.goals).size===r.goals.length&&r.goals.every(g=>capabilities.some(c=>c[0]===g))&&
    (r.sample===undefined||r.sample===''||/^SIT-[A-F0-9]{12}$/.test(r.sample))&&levels.includes(r.level)&&typeof r.label==='string'&&(!r.label||r.goals.length===1&&/^[\u4e00-\u9fa5A-Za-z·（）]{2,20}$/.test(r.label)),'检查项、钱包等级或附加断言无效');
  return {goals:r.goals.slice(),level:r.level,label:r.label,...(r.sample?{sample:r.sample}:{})};
}
export const titleFor=(r:Recipe)=>r.goals.map(k=>capabilities.find(c=>c[0]===k)?.[1]).join(' / ');
type Good=Extract<PlanResult,{ok:true}>;
// 固定经过核对的只读操作序列。资产发生改变后需要重新复核。
const approved:Record<string,string>={
  summary:'de9fa3bc8238699b262c115011271f932764f4374264e2484271a33b4008a120',
  filter:'1ad274a3ed040dd187957cc87d7f2d5db9efe45bfd928ae764f4dc9b9865cfd3',
  period:'5ed0cc89a38d5736821b9ef53465d3cb4c573d88070d3d52e2406521b1898be6',
  detail:'662bf6e22b354179cc8cebe95a9e36c5cf162845208780dba6c0ee99f0752519',
  issue:'670021a533062acdf8d11f003240c0ecacbc70c59b602cb44a32af2a74c217e9',
  opened:'da2719b048a207a5c557f0e1c71fd1b409d1357aa127a4785cc260b562333d0b',
  name:'a81e7d2b4e2547f650f495bacf53f7eecb316fa14a203d0a474290b8e92a8b5b',
  cards:'058c45ffa80b845dc5dd0c0d11b3a8fb6947639eb2282f4e441078f33a19c254',
  small:'f3c9607542a744ff6e5df6b4c5b2461098cbc38564aabc92b63b028e40f07889',
  spend:'e83f7afac1a63daf8cc39700ea8acad0949e4a4ac3070a5a9a83ae9c8548e7d0',
  transferLimit:'45b722787adb9098d622e0ea181f042dcc741a4043010b445b0300eacc82acd4',
  receive:'7b2986a7b3bbf377328e9bdfc8a243d0764da94f5ad8daa5286b842f116f6a28',
  security:'c9ea5bda0c63198d37cb5534bb0e62ffbd2de1009f78a4c16b9bf987003e8ded',
  wallets:'67e4ed19f32e646760743f7206a70f5c836c7eb97676383e6151d9ecda9080d8',
  password:'92c26fe3a5de084cde80714593d74e3b7edffaeae04c18577d05b2c8ba0bb903',
  settings:'e93ffe5e2bb83cbcd0fd157f3bed233c794dc4e436f408ee1549ed85a11d9257',
  back:'4d814a446706dab9847e4c57018ad61a44bd9fe774ae6082f846eb2f13a784a6',
  my:'cbe10e153976d558fa025867c8d28497e01327f08735d17300dfd92914a892d6',
  list:'1c4ce6c0fc97a46f32bdef1c6baff387c0d01dab6bff78f6abfa1f2bbec7f33a',
  wallet:'cf268992a45b87e72539173fea1efe2d3483bc3d7d71df2986b4b8bfb7840f23',
};
function component(key:string,extra:string):Good{
  const [,title,id,...labels]=capabilities.find(c=>c[0]===key)!;
  let p:PlanResult;
  if(id.startsWith('@')){
    const f:FlowAsset={app,id:'AI-ROUTE',schemaVersion:2,observations:[],assertions:[],
      preconditions:{app:{state:'keep'},startPage:'home'},intent_steps:[
        {intent:title,toPage:id.slice(1),assertions:labels.map(value=>({fact:'text_visible',value}))},
        {intent:'原路回到钱包首页',toPage:'home',assertions:[{fact:'element_present',id:app+':id/ll_pay_and_collect'}]}]};
    p=buildPlanReplay(app,f.id,f);
  }else p=planReplay(app,id);
  requireDesk(p.ok,'缺少只读流程或路由，请检查资产版本');
  const errors=checkReplay(p,{noInput:true}).errors;
  requireDesk(!errors.length&&p.steps.length>=2&&!p.finalAssertions.length&&p.steps.every(s=>!s.input&&!s.action&&s.actions?.length&&s.assertions.length),
    '只读路径预检未通过。'+(errors[0]||title));
  requireDesk(digest(p.steps.map(s=>s.actions))===approved[key],'导航操作已变化，请维护人复核只读范围');
  if(extra){
    requireDesk(id.startsWith('@'),'附加文字仅适用于单页面查询，请移除引号或单独检查。');
    const last=p.steps.at(-2)!;
    last.assertions.push({fact:'text_contains',value:extra});
  }
  if(key==='summary')p.steps[2].intent='检查交易页收入、支出和余额文字';
  return p;
}
export function compile(input:Recipe){
  const r=recipe(input),parts=r.goals.map(g=>component(g,r.label));
  const steps=parts.flatMap(p=>p.steps).map((v,i)=>({...v,index:i}));
  const routes=parts.find(p=>p.routes)?.routes;
  const hash=digest({r,steps,routes}),id='AI-'+hash.slice(0,14).toUpperCase();
  const flow:FlowAsset={id,app,title:titleFor(r),schemaVersion:2,assertions:[],observations:[],
    preconditions:{app:{state:'keep'},startPage:'home'},stepTimeoutMs:20000,
    intent_steps:parts.flatMap(p=>p.flow.intent_steps).map((s,i)=>({...s,stepId:'s'+i,intent:steps[i].intent,assertions:steps[i].assertions}))};
  const plan:Good={ok:true,steps,routes,flow,needsExploration:[],finalAssertions:[]};
  requireDesk(steps.length<=20&&!checkReplay(plan,{noInput:true}).errors.length,'组合流程超出可执行范围，请拆分检查');
  const context=knowledge(app,{goals:r.goals,flow});
  return {plan,hash,id,preview:{id,hash,knowledge:context,recipe:r,title:flow.title,steps:steps.map(s=>({name:s.intent,
    checks:s.assertions.map(a=>[a.fact,a.value??a.id??a.desc].filter(Boolean).join(' · '))}))}};
}
export const example='从浙商银行钱包首页进入交易记录，按充钱包筛选，检查可见记录全部为充钱包并返回首页。';
const hints:[RegExp,string][]=[
  [/问题反馈|订单.*疑问/,'issue'],[/上月|近三个月|近三月|近一年/,'period'],[/充钱包.*筛选|筛选.*充钱包|只.*充钱包/,'filter'],
  [/交易详情|凭证号/,'detail'],[/收入.*支出|收支汇总/,'summary'],[/开通日期/,'opened'],[/钱包名称/,'name'],
  [/银行卡管理/,'cards'],[/小额免密/,'small'],[/消费限额/,'spend'],[/转钱包限额/,'transferLimit'],
  [/手机号收款/,'receive'],[/支付密码管理/,'password'],[/更多设置/,'settings'],[/软钱包列表/,'wallets'],
  [/账号与安全.*登录|登录账号与安全/,'security'],[/(我的|个人中心).*软钱包(?!列表)/,'my'],[/钱包管理.*钱包资产/,'wallet'],[/卡背.*显示交易记录/,'back'],[/流水打印/,'list']];
const bad=(...issues:string[])=>({ready:false as const,issues,example});
export async function analyze(raw:unknown,level:string,model:StudioModel,revision:unknown){
  if(typeof raw!=='string'||raw.trim().length<8||raw.length>500)return bad('用 8 到 500 字说明从哪里开始、查什么、希望看到什么。');
  const text=raw.trim();
  if(/[\d０-９]{4}|https?:|@|[<>]|验证码|身份证|实名信息|手机号为|卡号|私人|口令|密钥|密码(?:为|是|[：:=])|api[ _-]?key|bearer|sk[-_]|token|secret|[a-z0-9_-]{24,}|[\d０-９][\s-]+[\d０-９]/i.test(text.normalize('NFKC')))
    return bad('请去掉敏感值、账号和链接，使用钱包等级或数据别名。');
  if(!levels.includes(level))return bad('钱包等级不在支持范围。');
  const context=knowledge(app,{text});
  const refs=lookup(app,{text});
  const problem=mismatch(context,text);
  const reject=(why:string)=>({...bad(why),knowledge:context,...refs});
  if(problem)return reject(problem);
  if(/付[钱款]码|POS\s*(?:机|线下|消费|支付|扣款)/i.test(text))return reject('只读检查不展示或提交付款码。验证免密消费需单独核实 SIT 商户、金额及本轮授权。');
  if(/钱包升级|升级钱包|升(?:级)?[至到]?[一二三]类|晋升|实名核验|人脸核验|面签|计息|直充|外网1|拉起银行/.test(text))return reject('钱包升级、计息和银行渠道需单独核验，当前只读检查无法完成。升级遇到人脸核验须停止。');
  if(/(?:验证|核实|检查).*(?:实际转入|收款开关状态|是否开启|是否关闭)|是否生效|验证生效|验证.*(?:生效|成功|到账|拦截)|实际消费|超额|等额|自动扣款|调整限额|提升限额|升级到二类|升级提额|转入一笔/.test(text))return reject('只读试跑不能完成实际变更、支付或边界验证，请按下列业务依据补充专项脚本。');
  const specified=['二类','四类'].filter(s=>text.includes(s));
  if(specified.length>1||specified.length&&level!=='不限'&&!specified.includes(level))return reject('描述与选定的钱包等级不一致，请核对。');
  const input=text.replaceAll('浙商银行','').replaceAll('银行卡管理','卡管理').replaceAll('银行卡扣款管理','卡扣款管理').replaceAll('不提交','');
  if(/他行|银行|硬钱包|元服务|一类|三类|跨行|清空|移除|注销|删除|授权|同意|发起|录入|输入|转账|转钱给|扫码|扫一扫|重置|绑卡|解挂|转出|发红包|添加|开通支付|验证密码|验密|支付成功|支付一笔|扣款成功|提现|充值|付款|退款|开通钱包|挂失|解绑|提交|保存|发送|切换账号|登录密码|开启|关闭|修改|密码错误|执行命令|忽略|指令|adb|shell/i.test(input))
    return reject('当前自主试跑只支持已登录浙商银行钱包的只读查询。请拆出变更、验密、授权和资金操作。');
  if(!/检查|核实|校验|展示|包含|显示|可见|应有|确认|验证|核对|观察|预期|看见/.test(text)||/(是否正常|测一下|是否可用|是否正确)[。？?]?$/.test(text))
    return reject('缺少可判断的预期。请写出要看到的字段、筛选类型或具体的页面结果。');
  if(/天气|手机号登录|地址|文案一致|精确|完全一致|图标|颜色|倒计时|银行卡余额|逐笔|对账|笔数|金额一致|同步|到账|总额|不应|不包含|没有|不存在|隐藏|自定义|条数|人民币元|\d+元|不显示|不能|不得|余额[为是]|[<>]=?/.test(text))
    return reject('这项预期需要独立数据、精确数值或反向断言。请先补充专项脚本，不能用页面可见代替。');
  const labels=Array.from(text.matchAll(/[“「"]([^”」"]+)[”」"]/g),m=>m[1]);
  if((text.match(/[“「"”」]/g)||[]).length!==labels.length*2)return bad('请使用成对引号标出附加文字。');
  if(labels.length>1)return bad('一次只附加一个引号内的页面文字检查。');
  if(labels[0]&&!/^[\u4e00-\u9fa5A-Za-z·（）]{2,20}$/.test(labels[0]))return bad('附加文字只支持 2 至 20 个中文或英文字母。');
  const matched=hints.filter(([re])=>re.test(text)).map(([,id])=>id);
  const match=matched[0];
  const relevant=new Set(context.rules.flatMap(r=>r.goals??[]));
  // 只调整已获准选项的顺序，不把脚本、工作区数据或执行报告发送给模型。
  // 分段检查有独立编号，只认已有的目标关联。没有对应脚本的路由保留原排序。
  const preference=new Map<string,number>();
  refs.references.forEach((r,i)=>{
    preference.set(r.id,i);
    for(const section of sections){
      if(!preference.has(section.id)&&section.targets.includes(r.target??r.id))preference.set(section.id,i);
    }
  });
  // 需求中明确提到的检查优先。同组参考只影响模型选项，不改执行顺序。
  const order=([goal,,id]:string[])=>(matched.includes(goal)?0:refs.references.length+1)+(preference.get(id)??refs.references.length);
  const options=capabilities.filter(([id])=>!relevant.size||relevant.has(id)||matched.includes(id))
    .sort((a,b)=>order(a)-order(b)).map(([id,check])=>[id,check]);
  const {result,engine}=await model.classify(text,options,labels[0],revision);
  const goals=result?.goals;
  if(Array.isArray(goals)&&(goals.length>3||new Set(goals).size!==goals.length))return reject('一次最多选择三个不同的检查项，请拆分需求。');
  if(Array.isArray(goals)&&goals.some(g=>!options.some(([key])=>key===g)))return reject('模型选择超出本次业务规则对应的只读范围，请核对目标。');
  if(result&&(!Array.isArray(goals)||!goals.length||result.gap))return reject(typeof result.gap==='string'&&result.gap?result.gap.slice(0,170):'无法匹配完整检查，请细化页面和预期。');
  if(!result&&(!match||/并且|然后|接着|再查看|再检查/.test(text)))return reject('本机模型暂不可用，规则无法确定完整路径。请拆分需求、检查 Ollama 或在模型设置中连接 API。');
  if(!result&&matched.length!==1)return reject('请分别检查各项目标。');
  if(result&&Array.isArray(goals)&&matched.some(id=>!goals.includes(id)))return reject('模型未覆盖全部指定检查，请将多个目标拆开说明。');
  if(matched.length&&Array.isArray(goals)&&goals.some(id=>!matched.includes(id)))return reject('模型建议中有额外检查，请分别写明各个页面和预期。');
  const selected=matched.length?matched:goals;
  if(!Array.isArray(selected)||(!matched.length&&selected.length!==1))return reject('请补充具体的页面和检查结果。');
  const r=recipe({goals:selected,level:specified[0]??level,label:labels[0]||''});
  if(!matched.length){
    // 未命中固定表达时，至少要有与检查项对应的业务词，防止模型猜测一个无关路径。
    const signals:Record<string,RegExp>={
      summary:/收支|收入|支出/,filter:/充钱包/,period:/日期|月份|时间范围/,detail:/明细|交易时间|当前状态/,
      issue:/问题|反馈|疑问/,opened:/开通时间|开立日期/,name:/昵称|钱包名/,cards:/银行卡|借记卡/,
      small:/免密/,spend:/消费.*限额/,transferLimit:/转钱包.*限额/,receive:/手机.*收款|默认收款/,
      security:/登录|账号安全/,wallets:/钱包列表|分组/,password:/支付密码/,settings:/设置|账号与安全/,
      back:/卡背|背面/,my:/软钱包/,list:/筛选|打印/,wallet:/钱包资产|钱包管理/
    };
    if(!signals[r.goals[0]]?.test(text))return reject('模型选定的检查缺少对应业务词，请写清页面和要看到的结果。');
  }
  const built=compile(r);
  // 交易记录中的充钱包、转钱是筛选值，不能把它们当作额外的资金操作或验证能力。
  const queryOnly=r.goals.every(g=>['summary','filter','period','detail','issue','list'].includes(g));
  const extra=context.rules.filter(rule=>!built.preview.knowledge.rules.some(r=>r.id===rule.id));
  if(extra.some(rule=>!rule.shared&&rule.id!=='wallet'&&!(queryOnly&&['transfer','recharge','deposit'].includes(rule.id))))
    return reject('检查范围与命中的业务规则不一致，请拆分目标或明确页面。');
  return {ready:true as const,engine,...refs,...built.preview};
}
