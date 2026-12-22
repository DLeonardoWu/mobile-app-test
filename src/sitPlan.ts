import { billingItems,independentCase,independentPlans } from './independentPlan.ts';
import { isDeepStrictEqual } from 'node:util';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { listData, loadConventions } from './data.ts';
import {sitKeyboard} from './sitKeyboard.ts';
import { reportsDir } from './record.ts';
import {matchesLayout,sitProfile,calibrationFor,type KeyboardName} from './deviceProfile.ts';
import type { FlowAsset } from './assetlib.ts';
import type { CaseFile } from './types.ts';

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
export const isFresh=(id:string)=>['CASE-012','CASE-084','CASE-085','CASE-388'].includes(id);
export const isSwitch=(id:string)=>['CASE-015','CASE-016'].includes(id);
export const isQuota=(id:string)=>['CASE-021','CASE-022','CASE-060','CASE-061'].includes(id);
export const viaSettings=(id:string)=>['CASE-017','CASE-021','CASE-022'].includes(id);
const switchPlan=(enable:boolean)=>({
  title:'支付设置 · '+(enable?'开启小额免密并检查限额':'关闭小额免密并核对持久化'),
  effect:'仅限免密已打开且限额 500 元的浙商银行二类测试钱包。会先关闭，重进验证后重新开启。恢复时输入支付密码即同意页面所列小额免密支付服务协议及风险提示。未验证实际消费。',
  steps:[initial,
    ['open','支付设置选择唯一浙商银行钱包','核对登录号码、浙商银行及唯一钱包，小额免密已打开且限额 500 元'],
    ['disable',enable?'先准备免密关闭状态':'确认关闭小额免密','提示付钱需验证支付密码，只确认一次，开关变为已关闭'],
    ['closed','重新进入同一钱包检查关闭状态','开关已关闭，限额入口已隐藏'],
    ['enable',enable?'按原协议验密开启免密':'验密恢复原免密状态','机构和手机尾号正确，免密重新开启并显示原额度'],
    ['enabled','重进小额免密检查开启状态','开关已打开，免密限额 500 元，未发起实际消费'],restore,
  ] as Stage[],
});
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
export const isDraft=(id:string)=>['CASE-132','CASE-133','CASE-134','CASE-135','CASE-136'].includes(id);
export const replayScope=(id:string)=>{
  const entry=independentCase(id);
  if(entry)return entry.limit;
  if(isDraft(id))return id==='CASE-135'||id==='CASE-136'?'草稿和历史双方附言，不转账':'仅核对草稿及回填，不转账';
  if(isQuota(id)||isSwitch(id)||['CASE-017','CASE-031','CASE-070'].includes(id))return '仅验证设置与恢复，未发起交易';
  if(id==='CASE-085')return '仅测试零余额、无签约分支';
};
const draftPlan=(code:number,title:string)=>{
  const bill=code===133||code===134,byNumber=code===134,withMemo=code===135||code===136;
  return {
    title,
    effect:'限登记的浙商银行一卡二类钱包和专用四类匿名钱包。需要时切换并恢复原账号。只在转账草稿中填写 0.01 元，不点立即转钱，不验密、不提交交易。'+
      (withMemo?'同时检查已对账的一笔历史收支和双方完整附言。':'')+(byNumber?'转钱页只核对编号前四及后四位。':''),
    steps:[initial,
      ['owner','核对本行测试双方及原余额','唯一已登记的浙商银行二类钱包和专用匿名测试钱包，余额与基线相同'],
      ['entry',bill?'从历史'+(byNumber?'转入':'转出')+'详情进入给TA转钱':'从最近转钱选择专用匿名钱包',
        (byNumber?'原付款钱包编号掩码':'完整收款手机号')+'与登记数据一致，预填对象为浙商银行专用钱包，金额为空'],
      ['draft','只填写草稿金额并回读','0.01 元与收付双方信息回读正确，未点击立即转钱'],
      ...(withMemo?[
        ['memo',code===136?'核对 19、20、21 字混合附言边界':'核对已有附言标签、清空及手工混合输入','标签正确，19 和 20 字回读成功，第 21 字被限制，附言写回草稿'],
      ] as Stage[]:[]),
      ['discard',code===132?'退出后重新选择同一往来对象':'退出草稿核实余额',code===132?'重新打开时仍匹配同一手机号，金额为空，余额未变':'回到原钱包，余额不变，没有发起交易'],
      ...(withMemo?[
        ['sent','核对第十三批原支出的附言和流水号','历史支付详情的时间、方向、金额、附言全文和流水号符合记录'],
        ['received','重登原收款方核对同一历史订单','历史收款记录流水号一致，完整附言相同，未创建新订单'],
      ] as Stage[]:[]),restore,
    ] as Stage[],
  };
};
export const isNotification=(id:string)=>id==='CASE-137'||id==='CASE-138';
const notification=(all:boolean)=>({
  title:all?'成功交易通知 · 五种模板及本地保存':'成功交易通知 · 保存到本机相册',
  effect:'复用项目已核实的浙商银行一分钱成功流水。需要时切换测试账号后复原。会在本机相册新增一张通知图，不新转账，不向外部发送。',
  steps:[initial,
    ['history','打开已核实的成功交易详情','同机构二类钱包向专用匿名钱包转出一分钱，收款手机号、成功状态及流水号可核实'],
    ['open','打开通知收款人，核对转钱包详情','当前预览的金额、收款对象、手机掩码、机构与交易流水匹配'],
    ['templates',all?'逐个切换另外四种模板':'切换至幸福美满模板','每个选择与当前预览一致，金额、收款方、手机掩码和流水号不变'],
    ['save','仅在本机保存所选通知图片','按应用归属和时间核对新增一张非空有效图片，不调用外部渠道'],
    ['close','返回原交易详情和钱包正面','找到同一笔成功交易，原钱包余额不变'],restore,
  ] as Stage[],
});
const presets: Record<string,{title:string; effect:string; steps:Stage[]}> = {
  ...independentPlans(initial,restore),
  'CASE-015':switchPlan(true),
  'CASE-016':switchPlan(false),
  'CASE-017': {title:'支付设置 · 调低小额免密限额并复原',effect:'从支付设置选择浙商银行二类钱包，保持原开关开启，下调免密限额后恢复至原值 500 元。不发起支付或转账。',steps:[
    initial,['open','通过支付设置进入小额免密','确认唯一浙商银行钱包，小额免密已开启且限额为 500 元'],
    ['limit','调整限额并核对滑杆','所选值在已校准范围，免密开关不变'],
    ['readback','保存、退出并重新选择钱包','保存的额度回读正确，开关保持开启'],
    ['reset','恢复免密额度并重新选择同一钱包','再次打开后限额恢复 500 元，免密保持开启'],restore,
  ]},
  'CASE-021':quotaPlan('消费',true),
  'CASE-022':quotaPlan('转钱包',true),
  'CASE-031':{title:'双卡随用随充 · 扣款顺序调换并复原',effect:'临时切换至已核实的双卡二类钱包。只拖动两张浙商银行储蓄卡排序，重新进入验证后恢复原序与原登录，保持已有授权和开关。不发起支付或扣款。',steps:[
    initial,['owner','核实唯一登记双卡测试钱包','浙商银行二类钱包编号、余额符合登记'],
    ['cards','记录两张浙商银行储蓄卡及扣款顺序','尾号不同且含测试库指定的已绑卡，两张随用随充均已开启'],
    ['sort','仅拖动银行卡排序手柄','第二张移至首位，两卡开关均未改变'],
    ['check','退出并重新进入随用随充设置','原卡集合未变，顺序与调整后相同'],
    ['reset','恢复初始顺序并再次进入','逐张核对原序及开关状态，不发起扣款'],restore,
  ]},
  'CASE-060':quotaPlan('消费'),
  'CASE-061':quotaPlan('转钱包'),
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
  'CASE-132':draftPlan(132,'最近转钱 · 往来对象选择与草稿复查'),
  'CASE-133':draftPlan(133,'给TA转钱 · 手机号回填与草稿'),
  'CASE-134':draftPlan(134,'给TA转钱 · 钱包编号掩码回填与草稿'),
  'CASE-135':draftPlan(135,'转钱附言 · 标签、手输和历史双方核对'),
  'CASE-136':draftPlan(136,'转钱附言 · 草稿边界及历史全文核对'),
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
  'CASE-070': {title:'卡背调整小额免密限额并复原',effect:'仅限免密已开且原额度为 500 元的已核实二类钱包。临时下调额度，按页面验密并恢复至 500 元。',steps:[
    initial,['open','从卡背进入小额免密','当前钱包为二类，免密开关已打开，当前限额为 500 元'],
    ['limit','将滑杆调低并回读','在已校准的调节范围内选中较低限额，开关状态不变'],
    ['readback','确认并重新进入限额页','提交的限额与重进读数一致，开关保持打开'],
    ['reset','恢复初始免密额度并重新进入','重进后开关与原额度均已复原'],restore,
  ]},
};
export function sitSpec(app:string,id:string) {
  return app===sitApp && Object.hasOwn(presets,id) ? presets[id] : undefined;
}
export function sitSource(id:string): CaseFile {
  const spec=sitSpec(sitApp,id);
  if (!spec) throw Error('未登记专用流程');
  return {schemaVersion:'1.0',id,title:spec.title,app:sitApp,tags:['target','single-web','sit-restore'],
    preconditions:{app:{state:'keep',version:sitVersion},requirements:[
      '项目登记且已通过机型校准的 SIT 测试机。已登录唯一可核实且能恢复登录的浙商银行钱包，停在钱包首页并展示余额。',
      spec.effect,'禁止资金交易。恢复未确认时禁止重跑，先核对本地报告与设备状态。',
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
  if (serial && existsSync(pendingRestore())) return ['上次恢复尚未确认，请核对本机恢复记录和原钱包，禁止重复执行'];
  const items = listData({app:sitApp,env:'sit'}).filter(a=>a.verified&&!a.skip);
  const devices = items.filter(d=>d.kind==='device' && matchesLayout(d.fields.model,d.fields.screen) && (!serial||d.fields.serial===serial));
  if (devices.length!==1) return ['找不到唯一已核实的 SIT 测试设备'];
  const profile=calibrationFor(devices[0].fields.model,devices[0].fields.screen,sitVersion);
  if(!profile)return ['缺少匹配的 SIT 机型校准配置'];
  const hasTables=(...names:KeyboardName[])=>names.every(k=>!!sitKeyboard(profile,k));
  const task=independentCase(c.id);
  if(task){
    if(!items.some(a=>a.kind==='account'&&a.app===sitApp&&a.fields.bank==='浙商银行'&&a.fields.walletId&&a.fields.phone))
      return ['没有可核对的本行 SIT 钱包'];
    if(Object.hasOwn(billingItems,c.id)&&!items.some(a=>a.kind==='account'&&a.app===sitApp&&a.fields.bank==='浙商银行'&&
      a.fields.walletLevel==='二类'&&/^1\d{10}$/.test(a.fields.phone)&&/^\d{16}$/.test(a.fields.walletId)&&/^\d+(?:\.\d{1,2})?$/.test(a.fields.balance)))
      return ['缴费检查需已核实等级和余额的浙商银行二类钱包'];
    if(c.id==='CASE-123'){
      const verified=items.filter(a=>a.app===sitApp&&a.kind==='account'&&a.fields.bank==='浙商银行'&&
        /^\d{16}$/.test(a.fields.walletId)&&/^1\d{10}$/.test(a.fields.phone));
      const receivers=verified.filter(a=>a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='1'&&a.fields.cardNo);
      const senders=verified.filter(a=>a.id===nameAccount&&a.fields.walletLevel==='四类'&&a.fields.walletState==='正常');
      const conf=loadConventions();
      if(receivers.length!==1||senders.length!==1||!/^\d+(?:\.\d{1,2})?$/.test(receivers[0].fields.balance)||
        [...receivers,...senders].some(a=>verified.filter(b=>b.fields.phone===a.fields.phone).length!==1||
          !a.fields.loginPwd||a.fields.loginPwd!==conf.loginPwd)||!/^\d{6}$/.test(conf.smsCode??'')||
        !hasTables('login','login-num'))return ['未核实手机号收款双方或可恢复的登录条件'];
    }
    if(['CASE-001','CASE-002','CASE-003'].includes(c.id)&&!/^\d{6}$/.test(loadConventions().smsCode??''))return ['未配置 SIT 找回登录密码短信'];
    if(['CASE-051','CASE-072-PAY'].includes(c.id)&&!hasTables('pwd'))return ['缺少钱包验证键盘'];
    if(['CASE-033','CASE-113','CASE-118','CASE-139','CASE-096','CASE-098','CASE-099','CASE-107','CASE-117','CASE-121-C2C','CASE-129','CASE-141','CASE-144','CASE-146','CASE-147','CASE-148'].includes(c.id)&&!hasTables('amount'))return ['缺少金额键盘'];
  }else if(isFresh(c.id)){
    const conf=loadConventions();
    if(c.id==='CASE-388'&&conf.smsCode===invalidOpeningFixture)return ['无效短信样本与配置冲突，未创建新号'];
    if(!/^\d{6}$/.test(conf.smsCode??'')||!/^\d{6}$/.test(conf.payPwd??'')||!/^[a-z]+\d+$/.test(conf.loginPwd??'')||
       !hasTables('pwd','login','login-num'))return ['缺少本地测试约定或校准键盘'];
  }else if(c.id==='CASE-031'){
    const owners=items.filter(a=>a.kind==='account'&&a.app===sitApp&&a.fields.bank==='浙商银行'&&
      a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='2'&&a.fields.autoTopupCount==='2'&&
      /^\d{16,19}$/.test(a.fields.cardNo)&&a.fields.walletId&&a.fields.phone&&a.fields.balance);
    if(owners.length!==1||!owners[0].fields.loginPwd||owners[0].fields.loginPwd!==loadConventions().loginPwd||
      !hasTables('login','login-num'))return ['缺少唯一登记的双卡随用随充测试钱包或登录资料'];
  }else if (isNotification(c.id)||isDraft(c.id)) {
    if(isDraft(c.id)&&!hasTables('amount','login','login-num'))return ['缺少转账草稿金额或登录键盘配置'];
    const account=items.filter(a=>a.kind==='account'&&a.fields.bank==='浙商银行'&&a.fields.walletId&&a.fields.phone);
    if (account.filter(a=>a.fields.walletLevel==='二类'&&a.fields.boundCardCount==='1'&&a.fields.cardNo).length!==1||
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
