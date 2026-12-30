import assert from 'node:assert/strict';
import {movementProof,movementRules,incoming,atHK} from '../src/movementProof.ts';
import {movementDetail,movementRow} from '../src/scenarioMovement.ts';
import {eventProof,eventRules} from '../src/eventProof.ts';
import {previewReceipts,receiptTemplate} from '../src/receiptIntake.ts';
import {receiptStatus} from '../src/receiptStatus.ts';
import {rejectedCandidate} from '../src/scenarioEvent.ts';
import {newsPreview,sameUse} from '../src/scenarioStatus.ts';
import {SitDevice} from '../src/sitDevice.ts';

const common={env:'sit',app:'cn.gov.pbc.dcep',verified:true};
const wallet=(fields={},id='wallet-a')=>({...common,id,kind:'account',fields:{
  walletLevel:'二类',bank:'浙商银行',walletId:'1000000000000001',phone:'10000000001',...fields}});
const item=(source,caseId,fields)=>({...common,id:'item-'+source,kind:'assertion',fields:{
  bank:'浙商银行',ownerRef:'wallet-a',source,caseId,orderNo:'history-1',occurredAt:'2026-12-01 11:05:00',status:'成功',...fields}});
const ref='1234567890123456';
function commonChecks(check,id,items){
  const result=()=>check(id,items,'wallet-a');
  assert.ok(result().proof,id+' '+result().message);
  assert.ok(!check(id,items,'wallet-b').proof);
  const state=receiptStatus(id,items);
  assert.ok(state.matched);
  const proofs=items.filter(i=>i.kind==='assertion');
  const draft=receiptTemplate(id).map((t,i)=>({...t,verified:true,
    fields:Object.fromEntries(Object.keys(t.fields).map(k=>[k,proofs[i].fields[k]??'']))}));
  const preview=previewReceipts(draft,items.filter(i=>i.kind!=='assertion'))[0];
  assert.ok(preview.matched,id+' '+preview.message);
  assert.doesNotMatch(JSON.stringify(state),/wallet-a|history-1|\d{7}|模拟商户/);
  assert.ok(!check(id,[...items,items[1]]).proof);
  assert.ok(!check(id,[items[0],items[0],...items.slice(1)]).proof);
  for(const patch of [{verified:false},{skip:true},{env:'stable'},{app:'wrong'}]){
    const modified=items.map((a,i)=>i===1?{...a,...patch}:a);
    assert.ok(!check(id,modified).proof);
  }
}
assert.ok(Number.isNaN(atHK('2026-02-29 00:00:00')));
assert.equal(Object.keys(movementRules).length,14);
for(const [id,r] of Object.entries(movementRules)){
  const multi=id==='CASE-116',packet=id==='CASE-142',out=!incoming(r.kind);
  const acct=wallet({walletRegion:r.foreign?'境外':'境内',walletLevel:id==='CASE-127'?'四类':'二类'});
  const row=item(packet?'sender':'wallet',id,{business:packet?'现金红包':'钱包收支',kind:r.kind,...r.tags,
    amount:'0.10',before:out?'1.10':'1.00',after:out?'1.00':'1.10',voucher:ref,groupRef:'group-1',
    peerWallet:'1000000000000002',peerOrder:'order-b',peerBefore:out?'1.00':'1.10',peerAfter:out?'1.10':'1.00',
    ...((r.tags.scheme||id==='CASE-097'||id==='CASE-108')?{cardTail:'1234'}:{})});
  const rows=[acct,row];
  if(id==='CASE-124-CROSS'){
    Object.assign(row.fields,{lookup:'钱包编号',peerRef:'recipient-1'});
    rows.push(item('wallet',id,{...row.fields,peerOrder:'order-c',orderNo:'mobile-transfer',lookup:'手机号',
      voucher:'2222222222222229',peerPhone:'10000000002'}));
    const numbered=rows.slice(0,2);
    assert.ok(movementProof(id,numbered).proof);
    assert.ok(movementProof(id,[wallet({walletLevel:'一类'}),row]).proof);
    assert.ok(!movementProof(id,[wallet({walletLevel:'四类'}),row]).proof);
    assert.ok(!movementProof(id,[acct,rows[2]]).proof);
    assert.ok(!movementProof(id,[...numbered,wallet({walletId:row.fields.peerWallet},'wallet-b')]).proof);
    assert.equal(receiptTemplate(id).length,1);
    assert.equal(receiptTemplate(id)[0].fields.lookup,'钱包编号');
    rows[2].id='optional-mobile';
    assert.ok(previewReceipts(rows.slice(1),[acct])[0].matched);
    for(const change of [{peerOrder:row.fields.orderNo},{peerOrder:''},{recipientType:'匿名'},{recipient:'本行'},{peerAfter:'1.00'}]){
      assert.ok(!movementProof(id,[acct,{...row,fields:{...row.fields,...change}}]).proof);
    }
  }
  if(multi){
    for(let i=0;i<2;i++)rows.push(item('wallet',id,{...row.fields,kind:'充钱包',amount:'0.05',before:i?'1.05':'1.00',after:i?'1.10':'1.05',
      orderNo:'original-'+i,voucher:'222222222222222'+i,occurredAt:'2026-12-01 11:0'+i+':00'}));
  }
  if(packet){
    rows.push(wallet({walletId:'1000000000000002'},'wallet-b'),item('receiver',id,{
      ownerRef:'wallet-b',business:'现金红包',amount:'0.10',before:'1.00',after:'1.10'}));
  }
  commonChecks(movementProof,id,rows);
  const f=row.fields;
  const name=r.kind,dir=out?'支出':'收入';
  const label=name+'-模拟商户 '+dir+'0点10元 2026年12月1日11:05 余额'+f.after+'元';
  assert.ok(movementRow(label,f));
  assert.ok(!movementRow(label.replace('11:05','11:06'),f));
  const detail=[name,'交易成功',dir+'0.10元','余额'+f.after+'元',f.occurredAt,'凭证号',ref,'银行卡尾号1234',f.peerWallet];
  if(id==='CASE-124-CROSS'){
    const right=f.peerWallet.slice(0,4)+'********'+f.peerWallet.slice(-4);
    const wrong='3000********4567';
    assert.throws(()=>movementDetail(detail,f),/收款钱包编号/);
    assert.throws(()=>movementDetail([...detail,'付款钱包编号'+right,'收款钱包编号'+wrong],f),/原单不符/);
    assert.throws(()=>movementDetail([...detail,'附言',f.peerWallet,'收款钱包编号'+wrong],f),/原单不符/);
    assert.throws(()=>movementDetail([...detail,'收款钱包编号'+right,'收款钱包编号'+wrong],f));
    movementDetail([...detail,'收款钱包编号',f.peerWallet],f);
    detail.push('收款钱包编号'+right);
  }
  movementDetail(detail,f);
  if(id==='CASE-124-CROSS'){
    movementDetail([...detail,'收款钱包','测试他行实名钱包'],f);
    for(const labels of [['未实名'],['收款钱包','浙商银行钱包'],['收款钱包浙商银行钱包'],['他行匿名钱包']])
      assert.throws(()=>movementDetail([...detail,...labels],f));
  }
  assert.throws(()=>movementDetail([...detail,'凭证号'+ref],f));
  assert.throws(()=>movementDetail(detail.map(x=>x===dir+'0.10元'?'支出1.00元':x),f));
  if(multi){
    rows[2].fields.groupRef='mismatch';assert.ok(!movementProof(id,rows).proof);rows[2].fields.groupRef='group-1';
    rows[3].fields.occurredAt=rows[2].fields.occurredAt;assert.ok(!movementProof(id,rows).proof);rows[3].fields.occurredAt='2026-12-01 11:01:00';
  }
  f.after='0.11';assert.ok(!movementProof(id,rows).proof);f.after=out?'1.00':'1.10';
  f[Object.keys(r.tags)[0]]='不匹配';assert.ok(!movementProof(id,rows).proof);
}
const device=(id,serial)=>({...common,kind:'device',app:'*',id,fields:{serial}});
assert.equal(Object.keys(eventRules).length,21);
for(const [id,r] of Object.entries(eventRules)){
  const name=id==='CASE-048'?'甲'.repeat(25):id==='CASE-047'?'甲·乙':'甲乙';
  const account=wallet({walletRegion:'境外',phone:'+85200000000',name,cardNo:'1111111111114321',walletLevel:r.page==='钱包限额'?r.tags.after:'二类'});
  const fields={business:'钱包事件',status:r.status,before:'四类',...r.tags};
  const p=item('institution',id,{...fields,peerWallet:'2000000000000001',challenge:'指纹',partnerRef:'app-x',glyphCode:'U+7532',deviceRef:'device-a',installRef:'install-a',
    scope:'全部设备',cardCount:'1',cardTail:'4321',lexiconRef:'word-1',debited:'0.00',merchant:'模拟商户',amount:'1.00'});
  if(r.page==='交易记录'||id==='CASE-064'){
    p.fields.before=p.fields.after=id==='CASE-064'?'原名':'1.00';
  }
  const w=item('wallet',id,{...p.fields,source:'wallet',deviceRef:id==='CASE-193'?'device-b':'device-a',installRef:'install-b',
    cardCount:r.tags.action==='绑卡'?'2':'0',callbackRef:'back-1',receipt:'未产生',screen:'原验证页',challenge:'指纹',
    prompt:id==='CASE-394'?'姓名与证件不符':id==='CASE-064'?'名称不符合规范':id==='CASE-395'?'指纹验证失败':'支付密码错误'});
  const rows=[account,p,w,device('device-a','sim-A'),device('device-b','sim-B')];
  commonChecks(eventProof,id,rows);
  if(['CASE-389-TRANSFER','CASE-390-CHARGE','CASE-391-DEPOSIT'].includes(id)){
    const prompt=msg=>eventProof(id,[account,p,{...w,fields:{...w.fields,prompt:msg}}]).proof;
    assert.ok(prompt('支付密码输入有误，请重试'));
    assert.ok(!prompt('账号或密码输入错误'));
    assert.ok(!prompt('登录密码错误'));
    assert.ok(!eventProof(id,[account,w]).proof);
  }
  if(['CASE-046','CASE-047','CASE-048'].includes(id)){
    account.fields.name='乙';assert.ok(!eventProof(id,rows).proof);account.fields.name=name;
  }
  if(id==='CASE-193'){rows[4].fields.serial='sim-A';assert.ok(!eventProof(id,rows).proof);rows[4].fields.serial='sim-B';}
  if(r.page==='交易记录'){p.fields.debited='0.01';assert.ok(!eventProof(id,rows).proof);p.fields.debited='0.00';}
  w.fields.orderNo='other';assert.ok(!eventProof(id,rows).proof);
  w.fields.orderNo=p.fields.orderNo;w.fields.action='未知';assert.ok(!eventProof(id,rows).proof);
}

for(const [action,title] of [['转钱包','转钱包-转给'],['转银行卡','转银行卡'],['充钱包','充钱包']]){
  const direction=action==='充钱包'?'收入':'支出';
  const check=label=>rejectedCandidate(label,{action,amount:'1.00'});
  assert.ok(check(title+'-示例 '+direction+'1点00 元'));
  const candidate=date=>rejectedCandidate(title+'-其他 '+direction+'1点00元 '+date+' 余额4点00元',{action,amount:'1.00',occurredAt:'2026-12-01 11:05:00'});
  assert.ok(!candidate('2026年11月2日12:00'));
  assert.ok(candidate('2026年12月1日10:01'));
  assert.ok(candidate('2026年12月1日11:05'));
  assert.ok(candidate('日期不可读'));
  assert.ok(!check(title+'-示例 '+direction+'11点00 元'));
  assert.ok(!check('转钱包-来自 示例 收入1点00元'));
}
const {newPaymentPinPage}=await import('../src/scenarioPassword.ts');
const setPinPage='cn.gov.pbc.dcep/.setting.activity.SetPwdActivity';
assert.ok(newPaymentPinPage(['修改支付密码','请设置新支付密码'],setPinPage));
const setup=['修改支付密码','请设置6位支付密码','不能是重复或连续的数字'];
assert.ok(newPaymentPinPage(setup,setPinPage));
for(const page of ['H5Activity','VerifyPwdActivity','user.activity.SetPwdActivity'])
  assert.ok(!newPaymentPinPage(setup,'cn.gov.pbc.dcep/.'+page));
for(const label of ['确认6位支付密码','请再次输入支付密码','当前输入1位','设置登录密码','密码输入有误，请重试'])
  assert.ok(!newPaymentPinPage([...setup,label],setPinPage));
for(const labels of [['重新输入支付密码'],['支付密码输入有误，请重试','重新输入支付密码'],['请再次输入新支付密码'],['设置新支付密码','原支付密码错误']])assert.ok(!newPaymentPinPage(labels,setPinPage));
sameUse(['测试单位,2026-12-01 10:00'],'测试单位','2026-12-01 10:00');
assert.throws(()=>sameUse(['测试单位','2026-12-01 10:00'],'测试单位','2026-12-01 10:00'));
const node=(id,label,y)=>({id,label,bounds:[30,y,300,y+40],attrs:{}});
const u=Object.create(SitDevice.prototype);
u.focus='mock/.NewsCenterActivity';
u.nodes=[node('iv_news_back','返回',120),node('title','消息中心',120),node('tv_news_item_maintitle','交易助手',400),
  node('tv_news_item_subtitle','钱包已冻结',460),node('tv_news_item_maintitle','系统通知',650),node('tv_news_item_subtitle','红包到期',720)];
assert.equal(newsPreview(u),'红包到期');
u.nodes.push(node('tv_news_item_subtitle','冲突',800));assert.throws(()=>newsPreview(u));
console.log('历史收支、钱包事件、使用记录与系统通知断言通过');
