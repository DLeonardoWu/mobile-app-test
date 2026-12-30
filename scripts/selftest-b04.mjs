import {mkdtempSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import assert from 'node:assert/strict';
const root=mkdtempSync(join(tmpdir(),'mtest-b04-readonly-')),db=join(root,'fixtures.json');
Object.assign(process.env,{MTEST_ADB:join(root,'disabled'),MTEST_ASSETS_DIR:join(root,'assets'),MTEST_DATA_FILE:db,MTEST_REPORTS_DIR:join(root,'reports'),MTEST_OLLAMA_MODEL:'off'});
try{
const {runIndependent}=await import('../src/independentRun.ts');
const {SitDevice,masked}=await import('../src/sitDevice.ts');
const {primaryCalibration}=await import('../src/deviceProfile.ts');
const {eventRules}=await import('../src/eventProof.ts');
const {nameAccount,sitApp}=await import('../src/sitPlan.ts');
const {dataFilePath}=await import('../src/data.ts');assert.equal(dataFilePath(),db);
const {saveKb}=await import('../src/kb.ts');
saveKb({app:sitApp,name:'amount',screen:primaryCalibration.screen,keys:{'0':[390,2130],'1':[120,1730],'.':[120,2130]}});
const common={app:sitApp,env:'sit',verified:true};const bank='浙商银行',pin='654321';
const payer={...common,id:'fixture-owner',kind:'account',fields:{phone:'10000000001',bank,walletLevel:'二类',walletId:'1000000000000001',balance:'1.00',cardNo:'1111111111114321',boundCardCount:'2',autoTopupCount:'2',walletState:'正常'}};
const alt={...common,id:nameAccount,kind:'account',fields:{phone:'10000000002',bank,walletLevel:'四类',walletId:'1000000000000002',balance:'0.00',payPwd:pin,walletState:'正常'}};
const peer='2000000000004321',stamp='2026-12-01 11:05:00',voucher='1234567890123456';
const node=(label,id='',attrs={})=>({id,label,attrs,bounds:[50,1000,900,1100]});
const texts=(...a)=>a.map(x=>node(x));
const mk=(id,source,f)=>({...common,id:'f-'+id+'-'+source,kind:'assertion',fields:{bank,ownerRef:payer.id,caseId:id,orderNo:'test-'+id,occurredAt:stamp,source,...f}});
const ids=['CASE-072-PAY','CASE-121-C2C','CASE-124-CROSS','CASE-389-TRANSFER','CASE-390-CHARGE','CASE-391-DEPOSIT'];
const fields={business:'钱包收支',status:'成功',kind:'转钱包-转给',amount:'0.10',before:'1.10',after:'1.00',lookup:'钱包编号',payer:'本行',recipient:'他行',recipientType:'实名',peerRef:'fixture-counterparty',peerWallet:peer,peerBefore:'1.00',peerAfter:'1.10',peerOrder:'fixture-other',voucher};
const items=[payer,alt,mk(ids[2],'wallet',fields)];
for(const id of ids.slice(3)){
 const data={business:'钱包事件',status:'拒绝',before:'1.00',after:'1.00',amount:'0.15',...eventRules[id].tags,...(id===ids[3]?{peerWallet:peer}:{cardTail:'4321'})};
 items.push(mk(id,'institution',{...data,debited:'0.00'}),mk(id,'wallet',{...data,screen:'原验证页',prompt:'支付密码输入有误，请重试',receipt:'未产生'}));
}
writeFileSync(db,JSON.stringify({version:'2.0',conventions:{payPwd:pin},items}));
async function probe(id,mode='normal'){
 const u={accounts:[payer,alt],calibration:primaryCalibration,focus:'',nodes:[],refresh:async()=>{},waitFront:async()=>{},expectHome:()=>{},balance:()=>bal};
 for(const name of ['all','has','one','until'])u[name]=SitDevice.prototype[name];
 const target=id===ids[0]?alt:payer,bal=target===alt?0:100,log=[],stages=[];let keycount=0,digits=0,page='',checkpoint='';
 const set=(p,act,nodes)=>{page=p;u.focus=sitApp+'/.'+act;u.nodes=nodes;log.push(p)};
 const home=()=>set('首页','MainActivity',[node('','#ll_pay_and_collect'.slice(1)),node('','main_front_ll_org_info')]);
 u.view={width:1080,height:2400};
 const cards=()=>set('卡管理','H5Activity',texts('银行卡管理','银行卡扣款管理','绑定银行卡','浙商银行,储蓄卡,尾号4321','浙商银行,储蓄卡,尾号5678'));
 const menu=()=>set('扣款','H5Activity',texts('银行卡管理','银行卡扣款管理','随用随充设置'));
 const order=()=>{
  const nodes=texts('随用随充设置','已开启随用随充','拖动银行卡可调整银行卡扣款顺序');
  for(const [i,tail] of ['5678','4321'].entries()){
    const y=500+i*300;
    nodes.push(node('浙商银行储蓄卡','tv_card_name'),{...node(tail,'tv_card_tail'),bounds:[30,y,140,y+50]},
     {...node('','bankcard_iv_drag'),bounds:[905,y,1035,y+54]},
     {...node('','bankcard_sw_open',{checked:i&&mode==='off'?'false':'true'}),bounds:[730,y,800,y+50]});
  }
  set('卡序','BankCardChargebackActivity',nodes);
 };
 const card=()=>set('卡背','MainActivity',[...texts(bank,'更多功能','交易记录','支付密码'),node('','main_back_bottom_tv_return_front')]);
 const list=()=>set('流水','H5Activity',[...texts('交易记录','流水打印','筛选','返回'),node(['collision','sameDay'].includes(mode)?eventRules[id].tags.action+(id===ids[3]?'-转给':'')+'-其他人 '+(id===ids[4]?'收入':'支出')+'0点15元 '+(mode==='sameDay'?'2026年12月1日11:05':'2026年11月2日12:00')+' 余额1点00元':'转钱包-转给-示例 支出0点10元 2026年12月1日11:05 余额1点00元','',{class:'android.widget.Button'})]);
 const detail=()=>set('明细','H5Activity',texts('交易详情','当前状态','返回','转钱包-转给','转钱包成功','支出0.10元','余额1.00元',stamp,'凭证号',voucher,...(mode==='opposite'?['付款钱包编号2000********4321','收款钱包编号3000********8765']:mode==='local'?['收款钱包','浙商银行钱包',peer]:['收款钱包','测试他行实名钱包','收款钱包编号',peer])));
 const form=()=>set('收款人','TransferMoneyActivity',[node('手机号转钱','',{selected:'true'}),node('钱包编号转钱'),node('','common_view_decp_account_et',{focused:'true'}),node('确定','transfer_phone_next_btn'),node('浙商银行,浙商银行已选中'),node('当前为收款人默认钱包'),node('','iv_transfer_money_account_back')]);
 const draft=()=>set('草稿','TransferEnterAmountActivity',[...texts('收款钱包','未实名','立即转钱'),node('','title_left_ly'),node(masked(alt.fields.phone),'transfer_item_payee_wallet_id_tv'),node(alt.fields.phone,'transfer_item_phone_recommend_tv'),node(bank,'transfer_item_payee_wallet_cl'),node(bank,'transfer_item_payer_wallet_cl'),node('浙商银行(0001)','transfer_item_payer_wallet_name_tv'),node('余额1.00元','transfer_item_payer_wallet_extra_info_tv'),node('','transfer_item_money_editable_amount_et',{focused:'true'})]);
 const pwd=()=>set('原密码','VerifyPwdActivity',[...texts('修改支付密码','请输入原支付密码','SIT支付密码(0002)'),node('密码输入栏','payPwdView',{text:'',enabled:'true'})]);
 u.wait=async(...keys)=>assert.ok(u.has(...keys),page+'缺少'+keys.join(','));
 u.openBack=async()=>card();u.front=async()=>home();
 u.touch=n=>{assert.equal(page,'流水');detail()};
 u.tap=async key=>{if(key==='银行卡管理')cards();else if(key==='银行卡扣款管理')menu();else if(key==='随用随充设置')order();else if(key==='返回'&&page==='卡管理')card();else if(key==='交易记录')list();else if(key==='支付密码')pwd();else if(key==='返回'&&page==='明细')list();else if(key==='返回'&&page==='流水')card();else if(key==='#ll_transfer')form();else if(key==='#transfer_phone_next_btn')draft();else if(key==='#title_left_ly')form();else if(key==='#iv_transfer_money_account_back')home();else throw new Error('未知操作 '+key)};
 u.back=async()=>{if(page==='卡管理')return card();if(page==='卡序')return menu();if(page==='扣款')return cards();assert.equal(page,'设置页');home()};
 u.tapPoint=()=>{assert.equal(page,'收款人');u.one('#common_view_decp_account_et').label=alt.fields.phone.slice(0,++digits)};
 u.keys=async(k,d)=>{
 if(k==='pwd'){assert.equal(page,'原密码');assert.equal(pin[keycount++],d);if(keycount<6)u.one('#payPwdView').label='密码输入栏，当前输入'+keycount+'位';else set('设置页','setting.activity.SetPwdActivity',texts('修改支付密码','请设置6位支付密码','不能是重复或连续的数字'))}
 else {assert.equal(k,'amount');assert.equal(page,'草稿');assert.equal(d,'1.01');u.one('#transfer_item_money_editable_amount_et').label=d;u.one('#transfer_item_payer_wallet_extra_info_tv').label='余额1.00元，可从银行卡补足'}
 };
 home();
 const s={id,ui:u,origin:target,target,originBalance:bal,targetBalance:bal,stage:async(key,fn)=>{stages.push(key);await fn()},captureCheckpoint:()=>{checkpoint=page},captureExitIfMissing:()=>{}};
 let result='检查点完成';try{
   if(id===ids[0]){
     const {openPassword}=await import('../src/scenarioPassword.ts');
     const {validateOriginal}=await import('../src/b04Live.ts');
     u.uniqueWallet=()=>target;
     u.input=action=>{
       assert.equal(action,'swipe');assert.equal(page,'首页');
       set('软钱包','WalletOverallActivity',[...texts('软钱包','已在首页展示'),node('浙商银行钱包','tv_overall_nick'),node('浙商银行 1000****0002','tv_overall_content')]);
     };
     u.tap=async key=>{
       if(page==='软钱包'&&key==='#tv_overall_nick')set('管理','H5Activity',texts('钱包管理','钱包名称','关闭','浙商银行钱包,0.00元,浙商银行,1,0,0,0,4个星号,0,0,0,2,','支付密码'));
       else if(page==='管理'&&key==='支付密码')pwd();
       else assert.fail('未按指定的首页入口进入管理页');
     };
     await openPassword(s);await validateOriginal(s,pin);
     assert.equal(page,'设置页');assert.ok(!log.includes('卡背'));
     return result;
   }
   await runIndependent(s);
 }catch(e){result=(e.blocked?'阻塞 ':'异常 ')+e.message}
 assert.equal(page,'首页',id+' '+mode+' '+result);
 assert.equal(keycount,id===ids[0]?6:0,id);
 if(id===ids[1]){
   assert.equal(log.includes('草稿'),mode!=='off');
   assert.equal(checkpoint,mode==='off'?'':'卡序');
 }
 assert.ok(!result.startsWith('异常')||['local','opposite'].includes(mode),result);
 return result
}
// 短信验证后退回手机号登录时，不按钱包信息缺失处理，不再发送输入。
{
 const u=Object.create(SitDevice.prototype);
 u.focus=sitApp+'/.PreLoginActivity';
 u.nodes=texts('手机号登录','验证并登录');
 u.refresh=async()=>{};
 u.input=()=>assert.fail('不得再次提交');
 await assert.rejects(u.waitFront(),/已返回手机号登录页/);
 u.focus=sitApp+'/.MainActivity';u.nodes=[];
 await assert.rejects(u.waitFront(),/钱包名称、等级或编号未加载完整/);
}
for(const id of ids){
 const result=await probe(id);
 if(id===ids[1])assert.match(result,/^阻塞 .*可从银行卡补足.*尚未验证首卡余额不足/);
 else assert.equal(result,'检查点完成');
}
assert.match(await probe(ids[1],'off'),/^阻塞 .*原开启状态不符/);
for(const id of ids.slice(3)){
 assert.equal(await probe(id,'collision'),'检查点完成');
 assert.match(await probe(id,'sameDay'),/^阻塞 .*相同业务与金额/);
}
assert.match(await probe(ids[2],'local'),/与他行实名收款条件冲突/);
assert.match(await probe(ids[2],'opposite'),/收款钱包编号与转出原单不符/);
console.log('B04 历史只读脚本的模拟路径、双卡保护、对手方及同日流水检查通过');
assert.equal(existsSync(process.env.MTEST_REPORTS_DIR),false);
}finally{rmSync(root,{recursive:true,force:true})}
