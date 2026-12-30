import {receiptOffPlan,scanTrial} from './b12Plan.ts';
import {posCents} from './b08Plan.ts';
import {limitRound} from './limitRetest.ts';
import {livePlan,livePlans,liveLedger,liveLedgers} from './b04Plan.ts';
import { billingItems,independentCase,independentPlans } from './independentPlan.ts';
import { isDeepStrictEqual } from 'node:util';
import { existsSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listData, loadConventions, type DataItem } from './data.ts';
import {sitKeyboard} from './sitKeyboard.ts';
import { reportsDir } from './record.ts';
import {matchesLayout,sitProfile,calibrationFor,type KeyboardName} from './deviceProfile.ts';
import {knowledge,posTarget} from './knowledge.ts';
import type { FlowAsset } from './assetlib.ts';
import type { CaseFile } from './types.ts';

// 出入账、交易通知和原联跑均使用同一历史付款方。新增单卡样本不得改变原账本的归属。
export function historyCardOwner(a:DataItem){
  return a.id==='sit-huangpeng'&&a.fields.walletId?.endsWith('6962')&&a.fields.bank==='浙商银行'&&
    a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='1'&&/^\d{16,19}$/.test(a.fields.cardNo??'');
}

export const sitApp = sitProfile.app;
export const sitScreen = sitProfile.screen;
export const invalidOpeningFixture = '000000';
export const nameAccount = 'sit-round6-01';
export const sitVersion = sitProfile.version;
export const pendingRestore = () => join(reportsDir(),'sit-restore.json');
type Stage = [string,string,string];
const initial: Stage = ['home','确认 SIT 设备与浙商银行钱包','设备与版本符合登记，钱包编号、等级、机构及余额匹配唯一已验证账号'];
const session: Stage = ['account','核实专用账号与手机号掩码','使用可恢复的专用四类钱包，确认初始余额为零，并记录原名称'];
const restore: Stage = ['return','恢复测试前登录状态','登录账号、钱包编号、首页名称和余额与本次开始时一致'];
const nameSteps = (boundary:boolean): Stage[] => [
  initial,session,
  ['name','卡背进入钱包管理并打开名称编辑页','管理页的名称、浙商银行和钱包编号匹配，编辑框与原名称一致且可恢复'],
  boundary
    ? ['boundary','逐次录入 9、10、11 位字母数字','第 9、10 位正确，追加第 11 位后保持原 10 位']
    : ['edit','录入合法的普通名称','完整回读拟保存的不同名称，确认按钮可用'],
  ['save','保存并重新进入钱包管理','重新核对管理页及首页的名称与保存值一致，原钱包和余额不变'],
  ...(boundary ? [['password','核对修改支付密码页面的钱包名','同一名称出现在修改支付密码页，未输入支付密码']] as Stage[] : []),
  ['reset','恢复钱包原名并复查','退出重进后管理页、编辑框和首页均显示原名，钱包编号和余额不变'],restore,
];
const lossSteps:Stage[]=[
  initial,session,
  ['scope','核实单钱包挂失范围','只有专用浙商银行匿名钱包，余额为零，机构和编号与登记一致，未选择账号挂失'],
  ['loss','确认钱包挂失并在对应业务下验密','挂失结果明确，原账号仍处于登录状态'],
  ['hidden','重新进入我的软钱包核对已挂失分组','首页无该钱包，专用钱包位于未在首页展示分组，标识已挂失'],
  ['release','核实解挂钱包及同号验证对象','解挂页的机构、编号和手机号掩码与原钱包一致'],
  ['sms','按页面完成同号短信和钱包身份校验','原手机号验证成功，钱包回到已在首页展示分组，已挂失标志消失'],
  ['reset','重进软钱包列表及首页复查','已核对登录账号、原钱包编号、名称、余额及展示状态'],restore,
];
export const isFresh=(id:string)=>['CASE-005','CASE-012','CASE-084','CASE-085','CASE-388','DCEP-REGISTER-001','DCEP-OPEN-WALLET-001'].includes(id);
export const isSessionCase=(id:string)=>['DCEP-LOGIN-001','DCEP-LOGIN-002','DCEP-LOGOUT-001'].includes(id);
export const isSwitch=(id:string)=>['CASE-015','CASE-016'].includes(id);
export const isQuota=(id:string)=>['CASE-021','CASE-022','CASE-060','CASE-061'].includes(id);
export const viaSettings=(id:string)=>['CASE-017','CASE-021','CASE-022','CASE-024','CASE-025','CASE-026','CASE-027'].includes(id);
const quotaPlan=(name:string,via=false)=>({
  title:(via?'支付设置 · ':'')+'调整'+name+'单笔、日累计和年累计限额并复原',
  effect:'仅验证浙商银行二类钱包的'+name+'限额设置。临时调低单笔、日、年限额，重新进入核对后还原。不发起支付或转账，交易边界未验收。',
  steps:[initial,
    ['baseline',(via?'支付设置选择唯一浙商银行钱包，':'')+'核实'+name+'限额页签并记录三项基线','读取设置限额而非剩余可用额，三项均符合可恢复的测试基线'],
    ['edit','调整单笔、日累计和年累计限额','三个设置值均低于原值，单笔不大于日累计，日累计不大于年累计'],
    ['apply','核对调低提示、验密并检查成功页','提交前核对三个目标值，验密后页面显示限额设置成功'],
    ['readback','退出并重新进入'+name+'限额页','三项设定值保存后均可回读'],
    ['restore','恢复单笔、日累计和年累计限额','三项恢复到执行前读数，未发起交易'],
    ['verify','重进'+name+'限额页并回到首页','三项设置复核一致，原钱包及余额未变'],restore,
  ] as Stage[],
});
const freshPlan=(title:string,close=false,conditions=false)=>({
  title,
  effect:'隔离 SIT 单次新号。将注册新账号，按项目配置验证短信、设置口令并开立浙商银行四类钱包。'+
    (close?'仅检查本次新钱包，条件符合后提交一次注销申请，复查并重新登录。只注销钱包，保留新账号。':'新账号和钱包将保留。')+
    '完成后切回原账号。此操作有永久影响，不会删除原有钱包。',
  steps:[initial,
    ['fresh','生成专用新号并核实名下注册页','号码未见于本地登记，短信和注册须知对应同一号码，未进入存量账号'],
    ['register','按项目约定注册新号并核实空首页','账号手机号匹配，注册后软钱包为零，尚无钱包卡片'],
    ['bank','展开全部运营机构，选择浙商银行','钱包手机号掩码正确，浙商银行用户服务协议和个人信息保护政策均可见'],
    ['otp','同意开通并核实同号短信','短信对象与新号一致，进入首次设置支付密码页面'],
    ['open','设置两次支付密码，核实开通结果','出现开通成功，文案明确为浙商银行匿名钱包'],
    ['wallet','核对首页和钱包管理信息','浙商银行匿名钱包、零余额、完整钱包编号与首页掩码一致'],
    ['list','重进软钱包列表核对唯一钱包','仅一个钱包，机构与编号一致，已在首页展示'],
    ...(close?[
      ['eligible','核对注销前的资产、银行卡、快付和交易记录','仅本次新号的唯一浙商银行匿名钱包，钱包及红包余额均为零，未绑卡、无快付签约和历史交易'],
      ['warning','阅读注销影响并检查倒计时','注销对象是浙商银行钱包，已显示影响说明，倒计时期间按钮不可用'],
      ['gate',conditions?'检查零余额无未结事项分支的继续条件':'核对本次新钱包及继续按钮','倒计时后仍在同一钱包注销页面，继续按钮已启用，未重复提交'],
      ['close','仅提交一次注销，检查机构返回和验密结果','成功进入本次钱包的验密页，注销明确成功，无失败或繁忙提示'],
      ['after','检查首页和软钱包列表','同一账号的首页和软钱包列表已无原钱包'],
      ['again','重新登录同一新号复核','新号仍能登录，已注销钱包不可使用且不在列表内'],
    ] as Stage[]:[]),
    restore,
  ] as Stage[],
});
export const isProtection=(id:string)=>['CASE-004','CASE-006','CASE-008'].includes(id);
const protection=(title:string,focus:string)=>({
  title,
  effect:'限登记专用新号的唯一零余额浙商银行四类钱包。将同时挂失专用账号和钱包，使用登录密码验证，检查登录拦截，依次解挂账号和钱包并恢复原登录。不涉及资金。',
  steps:[initial,session,
    ['scope','核对本人账号及挂失范围','用户保护中心显示专用号码，所选范围为挂失账号和钱包'],
    ['proof','选择登录密码核验身份','明确使用登录密码分支，非钱包支付密码，核实待挂失账号'],
    ['loss','确认挂失并核实自动退出','回到登录页，出现账号已挂失提示'],
    ['intercept','同号登录并核实拦截','提示当前账号已挂失，无法到达首页，提供解除挂失入口'],
    ['unlock','核对同一号码并完成短信验证','验证对象与专用号一致，进入账号解挂身份验证'],
    ['resume','用登录密码确认账号解挂','解除挂失成功，回到登录入口'],
    ['cooldown','等待解挂短信倒计时后核对登录页','间隔已满足，仍在同一专用号的登录入口，等待期间未重复发码'],
    ['hidden',focus,'同号已能登录，首页无可用钱包。原钱包仍在未在首页展示分组且标记已挂失'],
    ...lossSteps.slice(-4),
  ] as Stage[],
});
export function realLossRecord(releaseRun?:string){
  if(!existsSync(pendingRestore()))return;
  try{
    const r=JSON.parse(readFileSync(pendingRestore(),'utf8'));
    if(r.releaseRun===releaseRun&&r.id==='CASE-066'&&r.baseline==='REALLOSS'&&r.originRef==='sit-yujianping'&&/^run-\d+-\d+-\d+$/.test(r.runId))return r.runId as string;
  }catch{/* 异常记录不进入解挂流程 */}
}
export const replayScope=(id:string)=>{
  if(['CASE-036','CASE-005','CASE-066','CASE-068'].includes(id))return sitSpec(sitApp,id)?.effect;
  if(livePlan(id))return livePlan(id)!.effect;
  const entry=independentCase(id);
  if(entry)return entry.limit;
  if(isQuota(id))return '仅验证设置与恢复，未发起交易';
  if(id==='CASE-085')return '仅测试零余额、无签约分支';
};
export const isNotification=(id:string)=>id==='CASE-137'||id==='CASE-138';
export const noticeTemplates=(all:boolean)=>all?['生日快乐','平安喜乐','步步高升','幸福美满']:['幸福美满'];
const saveTemplate=(key:string,label:string):Stage=>[key,'保存并核实「'+label+'」相册原图','同一流水、金额和收款方，新增唯一可解码图片，图像内容与已保存模板不重复'];
const notification=(all:boolean)=>({
  title:all?'成功交易通知 · 五种模板及本地保存':'成功交易通知 · 保存到本机相册',
  effect:'复用项目已核实的浙商银行一分钱成功流水。需要时切换测试账号后复原。会在本机相册新增'+(all?'五':'一')+'张通知图，不新转账，不向外部发送。',
  steps:[initial,
    ['history','按第十三批双端对账时间定位成功交易','浙商银行二类钱包向专用匿名钱包转出一分钱，核对交易时间、收款手机号、成功状态及流水号'],
    ['open','打开通知收款人，核对转钱包详情','当前预览的金额、收款对象、手机掩码、机构与交易流水匹配'],
    ...(all?[saveTemplate('save-main','转钱包详情')]:[]),
    ...noticeTemplates(all).flatMap((label,i)=>[
      ['template'+i,'切换至'+label+'模板','选中'+label+'，当前预览金额、收款方、手机掩码和流水号不变'],
      all?saveTemplate('save'+i,label):['save','仅在本机保存所选通知图片','按应用归属和时间核对新增一张非空有效图片，不调用外部渠道'],
    ]),
    ['close','返回原交易详情和钱包正面','找到同一笔成功交易，原钱包余额不变'],restore,
  ] as Stage[],
});
const standaloneFresh=(open:boolean)=>{
  const plan=freshPlan('独立新号开立浙商银行四类钱包');
  const registration:Stage[]=[initial,
    ['exit','分配本次独占新号，退出原账号','已核实原登录可恢复，回到手机号登录入口'],
    ['phone','输入新手机号并勾选协议','号码完整回读且仅用于本次注册，协议已勾选'],
    ['sms','请求本次注册短信','验证码接收对象与新号匹配，输入框为空，倒计时有效'],
    ['fresh','验证注册短信并核对注册须知','已到同一号码的首次注册页面，未进入存量账号'],
    ['consent','同意注册并核对登录密码设置页','首次设置登录密码，显示两次密码输入框'],
    ['register','两次设置登录密码，提交并核对本人资料','手机号匹配，注册后软钱包为零，尚无钱包卡片'],
    ['empty-home','回到首页核实无钱包，再核对我的','无钱包卡片，手机号和零个软钱包再次核对一致']
  ];
  return {...plan,...(!open?{title:'注册独立 SIT 新号并验证零个软钱包',
    effect:'本次单独创建并保留一个新账号，设置登录密码，核对注册后没有钱包，再恢复原登录。不开户。'}:{}),
    steps:[...registration,...(open?plan.steps.slice(3):[restore])]};
};
const loginPlan=(full:boolean)=>({
  title:full?'手机号登录 · 短信和登录密码验证':'手机号登录 · 到达验证码页',
  effect:'本次独立退出当前已核实的浙商银行测试账号，再用同一号码登录。'+
    (full?'核对短信和登录密码验证结果。':'核实短信页后仅为恢复原登录完成验证。')+'不操作支付密码。',
  steps:[initial,['exit','退出原账号，核对手机号登录页','回到手机号登录入口，须重新验证'],
    ['phone','输入本次账号的手机号','完整回读与原账号一致'],
    ['agree','核对并勾选登录协议','手机号仍一致且协议已勾选'],
    ['sms','点击验证并登录，核对短信接收对象','同号短信验证页、空输入框及有效倒计时均已核实'],
    ...(full?[
      ['code','提交本次短信验证码并核对登录验密对象','进入同一手机号的登录密码页，输入栏为空'],
      ['password','输入并提交登录密码','校验登录密码输入长度，登录后原钱包编号、等级与余额匹配'],
      ['me','进入我的核对手机号','登录手机号与本次原账号一致'],
    ]:[]),restore] as Stage[]
});
const presets: Record<string,{title:string; effect:string; steps:Stage[]}> = {
  ...independentPlans(initial,restore),
  ...livePlans,
  'CASE-036':receiptOffPlan,
  'CASE-005':{title:'新号联合挂失、拦截登录及依次解挂（实名另验）',
    effect:'创建并保留独占新号及零余额浙商四类钱包。通过登录密码挂失账号和钱包，检查登录拦截，依次解挂并恢复原登录。此分支不覆盖实名信息或自然人核身。',
    steps:[...freshPlan('注册新号').steps.slice(0,-1),...protection('新号联合挂失','同号重新登录，核对钱包仍挂失').steps.slice(1)]},
  'CASE-066':{title:'实名钱包挂失并核对首页与软钱包列表',effect:'仅对已登录的专用二类钱包 6848 挂失，账号保持登录。请先确认本人可完成人脸识别。检查首页和软钱包列表后保留挂失状态，须接续单独执行 CASE-068 解挂。',steps:[
    initial,['account','核实实名钱包、手机号和唯一软钱包','首页与软钱包列表均正常展示同一个浙商二类钱包'],
    ['scope','在钱包管理中选择钱包挂失','核对浙商钱包名称、编号、余额及影响范围，不挂失账号'],
    ['loss','验证支付密码并确认钱包挂失','挂失成功，钱包编号和等级一致'],
    ['hidden','核对挂失后首页和软钱包分组','首页不再展示该钱包，未在首页展示分组有已挂失标志'],
    ['return','保留同一登录，确认解挂前的列表状态','已挂失的本行钱包仍在未展示分组，等待独立的 CASE-068 解挂']
  ]},
  'CASE-068':{title:'实名钱包解挂并重查列表及首页',effect:'从已挂失的专用二类钱包 6848 的软钱包列表开始，重新查验同号、分组、编号，验证同号短信及本人实名信息，需本人完成人脸核验，检查列表和首页恢复。不会再次挂失。',steps:[
    ['home','独立读取软钱包列表并核实挂失状态','专用二类钱包未在首页展示，列表仍标为已挂失'],
    lossSteps[5],['sms','完成同号短信及实名核验，按页面要求由本人完成人脸识别','重新展示原钱包，已挂失标记消失'],...lossSteps.slice(7)
  ]},
  'DCEP-LOGIN-001':loginPlan(false),
  'DCEP-LOGIN-002':loginPlan(true),
  'DCEP-LOGOUT-001':{
    title:'退出登录 · 核对确认框与退出结果',
    effect:'在原浙商银行测试账号上退出登录，核实手机号登录页后再登录同一账号。',
    steps:[initial,['my','进入我的核对登录号码','手机号掩码与原账号一致'],
      ['settings','进入更多设置','显示账号与安全及退出登录'],
      ['prompt','点击退出登录并核对确认框','同时出现取消和退出登录'],
      ['exit','确认退出，核对手机号登录页','已离开原账号并回到手机号登录入口'],restore]
  },
  'DCEP-REGISTER-001':standaloneFresh(false),
  'DCEP-OPEN-WALLET-001':standaloneFresh(true),
  'CASE-060':{...quotaPlan('消费'),title:'卡背 · 将消费单笔限额设为 1 元并复原，商户消费待验',
    effect:'从卡背设置消费单笔 1 元及日、年限额，重进并还原。需本行 SIT 商户订单另测 0.99、1.00、1.01 元，不以转钱包替代。'},
  'CASE-021':quotaPlan('消费',true),
  'CASE-022':quotaPlan('转钱包',true),
  'CASE-388':{
    title:'浙商银行开立钱包 · 错误短信验证码拦截',
    effect:'隔离 SIT 单次新号。将创建并保留一个新测试账号，选浙商银行后点同意并开通。只在开立钱包短信页提交一次无效测试码，不重试、不设置支付密码、不付款。核实原号仍无钱包并恢复原登录。',
    steps:[...freshPlan('').steps.slice(0,4),
      ['negative','核实开立钱包短信对象并提交一次错误测试码','明确提示验证码错误，未进入支付密码设置或开立成功页'],
      ['empty','退出本次开立，核对同号软钱包为零','手机号、无钱包首页及软钱包数量一致'],restore] as Stage[]
  },
  'CASE-012':freshPlan('境内新号开立浙商银行匿名钱包'),
  'CASE-084':freshPlan('本次新开匿名钱包注销并重登复核',true),
  'CASE-085':freshPlan('钱包注销条件检查 · 零余额无签约分支',true,true),
  'CASE-004':protection('同时挂失账号和钱包并分步恢复','先核实账号已恢复，再核对原钱包单独挂失状态'),
  'CASE-006':protection('匿名钱包账号挂失与登录拦截 · 登录密码分支','核对登录密码解挂后能够登录同一匿名账号及钱包分组'),
  'CASE-008':protection('匿名钱包账号解挂与重新登录','从拦截页解挂后重新登录同一账号并核实钱包分组'),
  'CASE-137':notification(false),
  'CASE-138':notification(true),
  'CASE-052': {title:'绑卡入口核对浙商银行的两份服务协议',effect:'仅在已核实的浙商银行二类钱包进行一次入口验密。查看两份协议后取消，不同意协议、不导入、不绑定。',steps:[
    initial,['cards','核对卡背机构及绑卡入口','银行卡管理显示绑定入口，记录已有卡列表'],
    ['auth','核实掩码与绑卡业务并验证支付密码','验证对象为当前钱包，进入快捷绑卡银行列表'],
    ['choose','选择浙商银行并核对手机银行导入方式','浙商银行导入入口唯一，协议弹层显示两份指定协议和取消按钮'],
    ['bind','打开浙商银行绑定银行卡服务协议','标题匹配且正文可读'],
    ['exchange','打开浙商银行绑定银行卡兑换数字人民币业务服务协议','标题匹配且正文可读'],
    ['cancel','取消协议，逐级返回并复核列表','没有同意协议或导入银行卡，返回后原卡列表未变'],restore,
  ]},
  'CASE-067': {title:'匿名钱包挂失、核对分组并解挂恢复',effect:'只挂失专用新号的零余额匿名钱包，核对分组后立即解挂并恢复原登录。',steps:lossSteps},
  'CASE-069': {title:'匿名钱包同号解挂与首页展示复查',effect:'先准备专用匿名钱包挂失状态，再以同号短信验证解挂并恢复原登录。',steps:lossSteps},
  'CASE-063': {title:'修改普通钱包名称并核对首页',effect:'临时切换至专用四类钱包，修改名称后恢复原名及原登录账号。',steps:nameSteps(false)},
  'CASE-065': {title:'钱包名称长度上限及跨页显示',effect:'切换至专用四类钱包，测试 9、10、11 位边界并恢复原名和原登录账号。',steps:nameSteps(true)},
};
export function sitSpec(app:string,id:string) {
  return app===sitApp && Object.hasOwn(presets,id) ? presets[id] : undefined;
}
export function sitSource(id:string): CaseFile {
  const spec=sitSpec(sitApp,id);
  if (!spec) throw Error('未登记专用流程');
  return {schemaVersion:'1.0',id,title:spec.title,app:sitApp,tags:['target','single-web','sit-restore'],
    preconditions:{app:{state:'keep',version:sitVersion},requirements:[
      id==='CASE-068'?'保留已挂失的本行二类钱包列表，核对同号本人可完成人脸识别。':'项目登记且已通过机型校准的 SIT 测试机。已登录唯一可核实且能恢复登录的浙商银行钱包，停在钱包首页并展示余额。',
      spec.effect,livePlan(id)?'单次授权，不自动重试。按运行前后余额差核对。未确认的交易或改密须先核查本机记录。':'禁止资金交易。恢复未确认时禁止重跑，先核对本地报告与设备状态。',
    ], ...(isProtection(id)||['CASE-063','CASE-065','CASE-067','CASE-069'].includes(id)?{data:{phone:'@sit-round6-01.phone',wallet:'@sit-round6-01.walletId'}}:{})},
    steps:spec.steps.map(([id,ai,text])=>({id,ai,expect:[{type:'sitCheck',text}]}))};
}
export function sitErrors(c:CaseFile, flow:FlowAsset|null, serial?:string):string[] {
  const spec=sitSpec(c.app,c.id);
  if (!spec || !isDeepStrictEqual(c,sitSource(c.id))) return ['专用流程与登记的用例定义不一致'];
  const expected=spec.steps.map(([stepId,intent,value])=>({stepId,intent,assertions:[{fact:'sit_check',value}]}));
  if (!flow || flow.id!==c.id || flow.app!==sitApp || flow.title!==spec.title || flow.assertions.length ||
      !isDeepStrictEqual(flow.preconditions,c.preconditions) || !isDeepStrictEqual(flow.intent_steps,expected)) {
    return ['专用流程与用例资产不一致，禁止执行'];
  }
  const gaps=knowledge(c.app,{id:c.id,flow}).errors;
  if(gaps.length)return gaps;
  if (serial && existsSync(pendingRestore())&&!(c.id==='CASE-068'&&realLossRecord())) return ['上次恢复尚未确认，请核对本机恢复记录和原钱包，禁止重复执行'];
  const items = listData({app:sitApp,env:'sit'}).filter(a=>a.verified&&!a.skip);
  const devices = items.filter(d=>d.kind==='device' && matchesLayout(d.fields.model,d.fields.screen) && (!serial||d.fields.serial===serial));
  if (devices.length!==1) return ['找不到唯一已核实的 SIT 测试设备'];
  const profile=calibrationFor(devices[0].fields.model,devices[0].fields.screen,sitVersion);
  if(!profile)return ['缺少匹配的 SIT 机型校准配置'];
  const hasTables=(...names:KeyboardName[])=>names.every(k=>!!sitKeyboard(profile,k));
  const task=independentCase(c.id);
  if(c.id==='CASE-195'&&items.filter(a=>a.kind==='account'&&a.id==='sit-yujianping'&&a.fields.walletId?.endsWith('6848')&&
    a.fields.bank==='浙商银行'&&a.fields.walletLevel==='二类'&&a.fields.phone).length!==1)return ['缺少已登记的专用本人查询钱包 6848'];
  if(c.id==='CASE-093'){
    const last=limitRound('CASE-016');
    if(last.blocked)return ['付款订单需先核账，未开放反馈'];
    if(last.checked){
      const proof=JSON.parse(readFileSync(last.checked,'utf8')).proof;
      if(existsSync(join(reportsDir(),'feedback',proof+'.json')))return ['原订单已发起反馈，禁止重复提交，请查看提交回执'];
    }
  }
  if(livePlan(c.id)){
    const ledger=join(reportsDir(),liveLedger(c.id));
    const round=limitRound(c.id);
    if(round.blocked)return ['本轮已提交，须先核对本机记录和原钱包，禁止重复提交'];
    if(existsSync(join(ledger,round.name+'.json')))return [existsSync(join(ledger,c.id+'-checked.json'))?
      '本轮已核账，单次授权已用完，请查看报告':'本轮已提交，须先核对本机记录和原钱包，禁止重复提交'];
    if(liveLedgers.some(dir=>existsSync(join(reportsDir(),dir,'pending.json'))))return ['上一笔主动业务尚未核账，禁止再次提交'];
    if(posCents(c.id)&&posTarget()?.environment!=='sit')return ['POS 受理环境与 SIT 钱包不匹配，请在资产库检查商户 POS 配置'];
    if(scanTrial(c.id)){
      const auth=loadConventions();
      if(profile.id!=='vivo-v2133a-4239'||!hasTables('login','login-num')||
        !['6848','6962'].every((tail,i)=>items.filter(a=>a.kind==='account'&&a.id===(i?'sit-huangpeng':'sit-yujianping')&&
          a.fields.bank==='浙商银行'&&a.fields.walletLevel==='二类'&&a.fields.walletId?.endsWith(tail)&&a.fields.phone&&
          a.fields.loginPwd&&a.fields.loginPwd===auth.loginPwd&&(!i||a.fields.payPwd&&a.fields.payPwd===auth.payPwd)).length===1))
        return ['相册扫码需要已登记的 vivo 机型及浙商二类钱包 6848、6962 的切号和支付资料'];
    }
    if(['CASE-136','CASE-141','CASE-144','CASE-145','CASE-151'].includes(c.id)&&!/^\d{6}$/.test(loadConventions().smsCode??''))return ['缺少双方切号及恢复所需的 SIT 登录短信资料'];
    if(c.id==='CASE-144'){
      const sample=items.filter(a=>a.kind==='account'&&a.app===sitApp&&a.id==='sit-yujianping'&&
        a.fields.walletId?.endsWith('6848')&&a.fields.bank==='浙商银行'&&a.fields.walletLevel==='二类'&&
        a.fields.boundCardCount==='1'&&a.fields.autoTopupCount==='1'&&/^\d{16,19}$/.test(a.fields.cardNo));
      if(sample.length!==1)return ['缺少已验证本人绑卡及开启随用随充的 6848 测试钱包'];
    }
    if(c.id==='CASE-031'){
      const owners=items.filter(a=>a.kind==='account'&&a.app===sitApp&&a.fields.bank==='浙商银行'&&
        a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='2'&&a.fields.autoTopupCount==='2'&&
        /^\d{16,19}$/.test(a.fields.cardNo)&&a.fields.walletId&&a.fields.phone&&a.fields.balance);
      if(owners.length!==1||!owners[0].fields.loginPwd||owners[0].fields.loginPwd!==loadConventions().loginPwd||
        !hasTables('login','login-num'))return ['缺少唯一登记的双卡随用随充测试钱包或登录资料'];
    }
    if((['packetTrial','groupTrial'].includes(livePlan(c.id)?.mode??'')||['CASE-035','CASE-123','CASE-133','CASE-135','CASE-136'].includes(c.id))&&!hasTables('login','login-num'))return ['缺少双方核账所需的登录键盘'];
    if(!hasTables('pwd','amount'))return ['缺少本机支付密码或金额键盘'];
  }else if(c.id==='CASE-036'){
    if(!hasTables('login','login-num')||!/^\d{6}$/.test(loadConventions().smsCode??''))return ['缺少核对双方账号所需登录条件'];
  }else if(task&&!isFresh(c.id)){
    if(!items.some(a=>a.kind==='account'&&a.app===sitApp&&a.fields.bank==='浙商银行'&&a.fields.walletId&&a.fields.phone))
      return ['没有可核对的本行 SIT 钱包'];
    if(Object.hasOwn(billingItems,c.id)&&!items.some(a=>a.kind==='account'&&a.app===sitApp&&a.fields.bank==='浙商银行'&&
      a.fields.walletLevel==='二类'&&/^1\d{10}$/.test(a.fields.phone)&&/^\d{16}$/.test(a.fields.walletId)&&/^\d+(?:\.\d{1,2})?$/.test(a.fields.balance)))
      return ['缴费检查需已核实等级和余额的浙商银行二类钱包'];
    if(['CASE-001','CASE-002','CASE-003'].includes(c.id)&&!/^\d{6}$/.test(loadConventions().smsCode??''))return ['未配置 SIT 找回登录密码短信'];
    if(['CASE-002','CASE-003'].includes(c.id)&&!hasTables('login','login-num'))return ['缺少登录密码键盘'];
    if(['CASE-051','CASE-002'].includes(c.id)&&!hasTables('pwd'))return ['缺少钱包验证键盘'];
    if(['CASE-033','CASE-113','CASE-118','CASE-096','CASE-098','CASE-099','CASE-107','CASE-117','CASE-121-C2C','CASE-141','CASE-144','CASE-146','CASE-147','CASE-148','CASE-150','CASE-151'].includes(c.id)&&!hasTables('amount'))return ['缺少金额键盘'];
  }else if(['CASE-066','CASE-068'].includes(c.id)){
    if(!hasTables('pwd')||!/^\d{6}$/.test(loadConventions().smsCode??''))return ['缺少实名钱包挂失或恢复凭据'];
  }else if(isSessionCase(c.id)){
    if(!hasTables('login','login-num')||!/^\d{6}$/.test(loadConventions().smsCode??''))return ['缺少本机登录键盘或 SIT 短信资料'];
  }else if(isFresh(c.id)){
    const conf=loadConventions();
    if(c.id==='CASE-388'&&conf.smsCode===invalidOpeningFixture)return ['无效短信样本与配置冲突，未创建新号'];
    if(!/^\d{6}$/.test(conf.smsCode??'')||!/^\d{6}$/.test(conf.payPwd??'')||!/^[a-z]+\d+$/.test(conf.loginPwd??'')||
       !hasTables('pwd','login','login-num'))return ['缺少本地测试约定或校准键盘'];
  }else if (isNotification(c.id)) {
    const account=items.filter(a=>a.kind==='account'&&a.fields.bank==='浙商银行'&&a.fields.walletId&&a.fields.phone);
    if (account.filter(historyCardOwner).length!==1||
        account.filter(a=>a.id===nameAccount&&a.fields.walletLevel==='四类'&&a.fields.walletState==='正常').length!==1)
      return ['未登记唯一的浙商银行测试交易双方'];
  } else if (isQuota(c.id)||isSwitch(c.id)||c.id==='CASE-017'||c.id==='CASE-070'||c.id==='CASE-052') {
    if (!hasTables('pwd')) return ['缺少支付密码键盘配置'];
  } else {
    if (!items.some(a=>a.kind==='account'&&a.id===nameAccount&&a.fields.bank==='浙商银行'&&a.fields.walletLevel==='四类'
      &&a.fields.walletState==='正常'&&a.fields.loginPwd&&a.fields.walletId&&a.fields.phone)) return ['缺少专用测试钱包'];
    if(isProtection(c.id)){
      const config=loadConventions();
      const targets=items.filter(a=>a.kind==='account'&&a.app===sitApp&&a.id===nameAccount);
      const f=targets[0]?.fields;
      if(targets.length!==1||!f||!/^1\d{10}$/.test(f.phone)||!/^\d{16}$/.test(f.walletId)||
          items.filter(a=>a.kind==='account'&&a.app===sitApp&&a.fields.phone===f.phone).length!==1||
          !/^[a-z]+\d+$/.test(f.loginPwd??'')||f.loginPwd!==config.loginPwd||!/^\d{6}$/.test(f.payPwd??'')||
          f.payPwd!==config.payPwd)return ['专用匿名账号不唯一或缺少可恢复的验证资料'];
    }
    if ((isProtection(c.id)||['CASE-067','CASE-069'].includes(c.id))&&!hasTables('pwd')) return ['缺少解挂键盘配置'];
    if (!hasTables('login','login-num')||!/^\d{6}$/.test(loadConventions().smsCode??'')) return ['缺少 SIT 验证码或登录键盘配置'];
  }
  return [];
}
