import assert from 'node:assert/strict';
import {blockerGroup,failureGroup} from '../src/caseReports.ts';
assert.equal(failureGroup('步骤断言未通过：text_visible=钱包快付服务协议'),'快付协议入口未找到');
assert.equal(failureGroup('快付协议正文检查失败，标题为浙商银行快付授权协议，正文却为《浙商银行浙银普惠用户隐私政策》'),'快付协议正文错配');
assert.equal(failureGroup('协议正文检查未通过，已取消并复核卡列表'),'协议正文未读到');
assert.equal(failureGroup('测试数据（未读到指定标题，正文候选 0 字）'),'协议正文未读到');
assert.equal(failureGroup('test-sensitive-value'),'其他待核实');
assert.equal(failureGroup(null),'其他待核实');
import { buildCoverage } from '../src/coverage.ts';
import {businessAudit} from '../src/businessAudit.ts';
import {reviewPlan} from '../src/reviewPlan.ts';
import {readFileSync as readAuditFile} from 'node:fs';
{
  const catalog=JSON.parse(readAuditFile(new URL('../assets/apps/cn.gov.pbc.dcep/catalog.json',import.meta.url),'utf8'));
  const audited=reviewPlan.batches.filter((b,i)=>i<3||i>=6).flatMap(b=>b.ids);
  assert.equal(new Set(audited).size,254);
  for(const id of audited){
    const n=Number(id.split('-')[1]),target=catalog.items.find(i=>i.number===n);
    const review=businessAudit(id,target.steps.length);
    assert.ok(review&&review.scope!=='映射待更新'&&review.gap,id);
    assert.equal(review.steps.length,target.steps.length,id);
  }
  for(const id of reviewPlan.batches.slice(3,6).flatMap(b=>b.ids))assert.equal(businessAudit(id,4),undefined,id);
  assert.equal(businessAudit('CASE-121-C2C',8).scope,'映射待更新');
  assert.equal(businessAudit('CASE-121-C2C',9).steps[5],'未覆盖');
  assert.equal(businessAudit('CASE-135',4).steps[3],'对应脚本第 9 步');
  assert.equal(businessAudit('CASE-124-CROSS',9).scope,'主动支付');
}
import { checkField, checkPeriod, validPeriod, identityMatches } from '../src/fields.ts';
import { validateCase } from '../src/validate.ts';
import { dailyActivity } from '../src/panel.ts';
import { documentStatus, readableDocument, runReplay } from '../src/replayRun.ts';
import { toFlowAsset } from '../src/commands/asset.ts';
import { saveFlow } from '../src/assetlib.ts';
import { toAssertion } from '../src/preflight.ts';

{
  const {walletInventory,dataDependency}=await import('../src/dataDependency.ts');
  const acct=(key,fields={})=>({kind:'account',id:'fixture-'+key,app:'cn.gov.pbc.dcep',env:'sit',verified:true,
    fields:{phone:'1000000000'+key,walletId:'200000000000000'+key,bank:'浙商银行',claimedLevel:'三类',...fields}});
  const samples=[acct(1,{walletLevel:'二类',cardNo:'1234567890123456',boundCardCount:'1',quickPayCount:'0'}),
    acct(2),acct(3,{walletLevel:'四类',quickPayCount:'1'}),{...acct(4),skip:true},{...acct(5),env:'stable'},
    {...acct(6),verified:false},acct(7,{bank:'其他'}),acct(8),acct(9,{phone:acct(8).fields.phone}),{...acct(1),app:'*'}];
  const w=walletInventory(samples);
  assert.deepEqual(w,{total:3,excluded:2,first:0,second:1,third:0,fourth:1,foreign:0,unknown:1,
    single:1,double:0,quickEmpty:1,quickSigned:1});
  assert.equal(walletInventory([acct(1),acct(2,{walletId:acct(1).fields.walletId})]).total,0);
  assert.equal(walletInventory([acct(1),{...acct(2),id:acct(1).id}]).total,0);
  assert.equal(dataDependency(43,w).group,'开户与升级');
  assert.match(dataDependency(220,w).snapshot,/未知 1/);
  assert.equal(dataDependency(337,w).group,'党费与工会');
  assert.equal(dataDependency(1,w),undefined);
  assert.doesNotMatch(JSON.stringify([w,dataDependency(33,w)]),/\d{6}|fixture/);
}
assert.equal(blockerGroup('口径冲突。缺同额历史商户凭证'),'原表口径');
assert.equal(blockerGroup('缺同额历史商户凭证'),'支付订单');
assert.equal(blockerGroup('本行钱包已开通列表为暂无'),'快付签约');
assert.equal(blockerGroup('同年收发汇总和明细一致，无发出记录'),'红包记录');
assert.equal(blockerGroup('未在前台'),'设备或页面');
assert.equal(blockerGroup('test-sensitive-value'),'其他待核实');
assert.equal(blockerGroup(null),'其他待核实');
const field = { type:'fieldFormat', format:'date', text:'日期' };
const source = { schemaVersion:'1.0', id:'TEST-010', app:'example.app', title:'日期',
  preconditions:{app:{state:'keep'}}, steps:[{id:'date',action:'assert',assertion:field}] };
assert.equal(validateCase(source).ok, true);
assert.deepEqual(toAssertion(field), {fact:'field_format', format:'date', value:'日期'});
for (const [label, format, valid, invalid] of [
  ['日期','date','2024年2月29日','2025年2月29日'],
  ['日期','date','2026-7-15','2026-04-31'],
  ['金额','amount','+¥1,010.20','10,00.33'],
  ['状态','status','交易成功','交易成功？'],
  ['姓名','maskedName','2个星号,甲','测试甲'],
  ['证件号码','maskedId','123,12个星号,456,','123,13个星号,456,'],
]) {
  const good = label + ',' + valid;
  assert.ok(checkField([good],label,format));
  assert.ok(checkField([label,valid],label,format));
  assert.ok(!checkField([good,label,valid],label,format));
  for (const list of [[],[good,good],[label],[label+','+invalid],['其他'+good],[label+'二,'+valid]]) {
    assert.ok(!checkField(list,label,format));
  }
}
field.format='arbitrary';
assert.equal(validateCase(source).ok,false);
const items = [1,2,3].map(number=>({number,line:number+1}));
const review = {sha256:'abc',date:'2026-12-15',conflicts:{2:'脚本不符'},
  findings:[{ids:'1-2,3',category:'示例',status:'部分验证',note:'缺少对账'}]};
const catalog = {sha256:'abc',items};
const result = buildCoverage(catalog,review,['CASE-001','CASE-002','SMOKE-NAV'].map(id=>({id,replayErrors:[],lastResult:'pass'})));
assert.equal(result.ready,0);
assert.equal(result.rows[0].queue,'skipped');
assert.match(result.rows[0].preflight,/升级.*人脸核验/);
assert.equal(result.rows[2].queue,'temp');
assert.equal(result.rows[0].canRun,false);
assert.equal(result.latest,undefined);
const batch = checked => buildCoverage(catalog,{...review,latest:{round:7,checked}},[]);
assert.equal(batch([1,3]).latest.total,2);
assert.equal(batch([1,3]).latest.counts['部分验证'],2);
assert.deepEqual(batch([1,3]).rows.map(r=>r.checked),[true,false,true]);
for (const ids of [[],[1,1],[0],[4],['2']]) assert.throws(()=>batch(ids),/最近批次/);
for (const status of ['暂跳','未执行']) {
  assert.throws(()=>buildCoverage(catalog,{...review, latest:{round:7,checked:[1]},
    findings:[{...review.findings[0],status}]},[]),/最近批次/);
}
assert.equal(result.inScope,3);
assert.equal(result.pending,1);
assert.equal(result.unresolved,1);
assert.equal(result.scopedAuthored+result.pending+result.unresolved,result.inScope);
const outOfScope = buildCoverage(catalog,{...review,findings:[
  {...review.findings[0],ids:'1',status:'暂跳'}, {...review.findings[0],ids:'2-3'}
]},[{id:'CASE-001',replayErrors:[]}]);
assert.equal(outOfScope.inScope,2);
assert.equal(outOfScope.counts['暂跳'],1);
assert.equal(outOfScope.ready,0);
assert.equal(outOfScope.pending,1);
assert.equal(outOfScope.unresolved,1);
const duplicate = {id:'CASE-001',replayErrors:[]};
assert.equal(buildCoverage(catalog,review,[duplicate,duplicate]).ready,0);
assert.throws(()=>buildCoverage({sha256:'abc',items:[{number:1},{number:1}]},review,[]));
assert.throws(()=>buildCoverage(catalog,{...review,conflicts:{9:'未知编号'}},[]));
assert.equal(result.numbered,2);
assert.equal(result.counts['通过'],0);
assert.equal(result.counts['部分验证'],3);
assert.equal(result.rows[2].stage,'待编写');
assert.throws(()=>buildCoverage({...catalog,sha256:'other'},review,[]));
for (const ids of ['1-2','1-3,1','3-1','1-4','1-2,3-9999999','1-3,']) {
  assert.throws(()=>buildCoverage(catalog,{...review,findings:[{...review.findings[0],ids}]},[]));
}
const replaced = {...review, replacements:{2:'CASE-002-PAY'}, added:[2]};
const files = [{id:'CASE-002',replayErrors:[]},
  {id:'CASE-002-PAY',sedimented:true,manualChecks:1,replayErrors:['缺少本地数据','需人工核对']}];
const resolved = buildCoverage(catalog,replaced,files);
assert.equal(resolved.rows[1].scriptId,'CASE-002-PAY');
assert.equal(resolved.rows[1].stage,'需人工核对');
assert.equal(resolved.rows[1].preflight,'需人工核对；缺少本地数据');
assert.equal(resolved.rows[1].ready,false);
assert.equal(resolved.authored,1);
assert.equal(resolved.flows,1);
assert.equal(resolved.added,1);
assert.equal(resolved.unresolved,0);
assert.equal(resolved.pending,2);
assert.equal(resolved.ready,0);
assert.throws(()=>buildCoverage(catalog,replaced,files.slice(0,1)));
for (const added of [[2,2],[3],[99]]) assert.throws(()=>buildCoverage(catalog,{...replaced,added},files));
assert.deepEqual(dailyActivity([
  {caseId:'a',time:'2026-12-14T15:59:59Z'},{caseId:'a',time:'2026-12-14T16:00:00Z'},
  {caseId:'b',time:'2026-12-15T01:00:00Z'},{caseId:'b',time:'2026-12-15T02:10:00Z'}
],new Date('2026-12-15T05:00:00Z')),{date:'2026-12-15',runs:3,cases:2,first:1});
assert.ok(checkField(['姓名,星号,丁'],'姓名','maskedName'));
{
  const texts=['姓名,2个星号,甲','证件类型,居民身份证','证件号码,123,12个星号,456,'];
  const doc='123'+'0'.repeat(12)+'456';
  assert.ok(identityMatches(texts,'测试甲',doc));
  for(const [name,card] of [['测试乙',doc],['测甲',doc],['测试甲',doc.replace('123','124')],['测试甲',doc.replace('456','457')]]){
    assert.equal(identityMatches(texts,name,card),false);
  }
  assert.equal(identityMatches([...texts,texts[0]],'测试甲',doc),false);
  assert.equal(identityMatches(texts.with(1,'证件类型,其他'),'测试甲',doc),false);
}
assert.ok(!checkField(['姓名,星号,甲丁'],'姓名','maskedName'));
assert.ok(!checkField(['姓名,甲丁'],'姓名','maskedName'));
{
  const {stepImage}=await import('../src/replayRun.ts');
  const ctx={activity:()=> 'cn.gov.pbc.dcep/.ChooseWalletActivity'};
  assert.match(stepImage(ctx,'cn.gov.pbc.dcep',true,'cn.gov.pbc.dcep/.VerifyPwdActivity').reason,/已离开核验页面/);
  assert.match(stepImage({activity:()=>''},'cn.gov.pbc.dcep').reason,/未确认目标应用在前台/);
  const {sampleCheck}=await import('../src/sampleCheck.ts');
  const enrolled=(id,kind,fields)=>({id,kind,env:'sit',app:'cn.gov.pbc.dcep',verified:true,fields:{bank:'浙商银行',...fields}});
  const alice=enrolled('w1','account',{walletId:'1000000000000001'});
  const bob=enrolled('w2','account',{walletId:'1000000000000002'});
  const event=(id,fields)=>enrolled(id,'assertion',{caseId:'CASE-148',orderNo:'packet-01',business:'现金红包',status:'成功',...fields});
  const ship=event('p',{ownerRef:'w1',source:'sender',mode:'平均金额',count:'2',unit:'0.03',amount:'0.06'});
  const receive=event('r',{ownerRef:'w2',source:'receiver',before:'0.19',after:'0.22',amount:'0.03'});
  const book=[alice,bob,ship,receive];
  const audit=()=>sampleCheck(148,book);
  assert.equal(audit().matched,true);
  assert.equal(sampleCheck(148,[...book,receive]).matched,false);
  assert.equal(sampleCheck(148,[...book,event('dup',{caseId:'CASE-147'})]).matched,false);
  for(const change of [{skip:true},{verified:false},{env:'stable'},{app:'other'}]){
    assert.equal(sampleCheck(148,[alice,bob,ship,{...receive,...change}]).matched,false);
  }
  for(const change of [{ownerRef:'w1'},{amount:'0.02',after:'0.21'},{bank:'其他银行'},{after:'0.23'},{orderNo:'other'}]){
    assert.equal(sampleCheck(148,[alice,bob,ship,{...receive,fields:{...receive.fields,...change}}]).matched,false);
  }
  const pay={caseId:'CASE-207',business:'钱包快付',direction:'正向',identity:'一致',platform:'双平台',
    ownerRef:'w1',orderNo:'quick-81',merchant:'测试商户',permission:'支付平台',binding:'已开通'};
  const fast=(n,overrides={},both={})=>sampleCheck(n,[alice,event('a',{...pay,...both,caseId:'CASE-'+n,source:'platform'}),
    event('b',{...pay,...both,caseId:'CASE-'+n,source:'wallet',...overrides})]);
  assert.ok(fast(207).matched);
  assert.ok(!fast(208).matched);
  assert.ok(!fast(207,{permission:'商户平台'}).matched);
  assert.ok(!fast(207,{merchant:'另一个商户'}).matched);
  const limits={action:'限额设置',oldLimit:'1.00',newLimit:'2.00',restored:'1.00'};
  assert.ok(fast(221,{},limits).matched);
  assert.ok(!fast(221,{restored:'2.00'},limits).matched);
  const ref={action:'退款',amount:'0.01',originalOrder:'prev-01',before:'1.00',after:'1.01'};
  assert.ok(fast(224,{},ref).matched);
  assert.ok(!fast(224,{originalOrder:'prev-02'},ref).matched);
  const keys=Array.from({length:395},(_,i)=>i+1).filter(n=>sampleCheck(n,[]));
  assert.deepEqual(keys,[...Array.from({length:11},(_,i)=>141+i),...Array.from({length:26},(_,i)=>196+i),224]);
  assert.ok(keys.every(n=>!sampleCheck(n,[]).matched));
}
{
  const {purchaseProof,purchaseRules}=await import('../src/commerceProof.ts');
  const {signingProof,signingRules,quickTransaction}=await import('../src/signingProof.ts');
  const {receiptStatus}=await import('../src/receiptStatus.ts');
  const {receiptIds,receiptTemplate,previewReceipts}=await import('../src/receiptIntake.ts');
  const templates=receiptIds.flatMap(receiptTemplate);
  assert.equal(receiptIds.length,95);
  assert.equal(new Set(templates.map(t=>t.id)).size,templates.length);
  assert.ok(templates.every(t=>!t.verified&&t.kind==='assertion'&&t.fields.ownerRef===''&&t.fields.orderNo===''));
  const empty=previewReceipts(templates,[]);
  assert.equal(empty.length,95);
  assert.ok(empty.every(r=>!r.matched&&r.message.includes('ownerRef')));
  assert.throws(()=>receiptTemplate('CASE-122'));
  assert.throws(()=>previewReceipts([{...templates[0],kind:'account'}],[]));
  assert.throws(()=>previewReceipts([{...templates[0],env:'stable'}],[]));
  assert.throws(()=>previewReceipts([{...templates[0],skip:true}],[]));
  assert.throws(()=>previewReceipts([templates[0]],[templates[0]]));
  const fromTemplate=(id,records)=>receiptTemplate(id).map((t,i)=>({...t,verified:true,
    fields:Object.fromEntries(Object.keys(t.fields).map(key=>[key,records[i].fields[key]??'']))}));
  const {matchesPurchase,verifyPurchase}=await import('../src/scenarioPurchase.ts');
  const item=(id,fields,kind='assertion')=>({app:'cn.gov.pbc.dcep',env:'sit',verified:true,id,kind,
    fields:{ownerRef:'mock-owner',bank:'浙商银行',status:'成功',merchant:'样例商户',amount:'1.00',orderNo:'sample-a',...fields}});
  const owner=(fields={})=>item('mock-owner',{walletId:'2000000000000001',walletLevel:'二类',...fields},'account');
  const v='1234567890123456';
  assert.equal(Object.keys(purchaseRules).length,41);
  for(const [caseId,r] of Object.entries(purchaseRules)){
    const primary=item('a',{caseId,source:'checkout',business:'商户消费',voucher:v,...r.tags,challenge:'人脸',
      activationRef:'activation-a',activationOrder:caseId==='CASE-034'?'order-0':'sample-a',initialOrder:'order-0',firstStatus:'成功',
      exchangeOrder:'exchange-1',linkedPayment:'sample-a',exchanged:'1.00',exchangeStatus:'成功',cardTail:'4321',available:'0.10',bankReturn:'成功',
      orgRef:'org-1',billRef:'bill-1',period:'2026-12',due:'1.00',memberRef:'member',listOrder:'sample-a',detailOrder:'sample-a',detailAmount:'1.00',
      discount:r.discount,saving:'0.30',gross:'1.30',offerRef:'campaign-1',checkoutSaving:'0.30',messageSaving:'0.30',resultSaving:'0.30',detailSaving:'0.30'});
    const amount=r.refund==='全额'?'1.00':'0.50';
    const back=item('b',{caseId,source:'refund',business:'商户消费',voucher:'2222222222222222',
      originalOrder:'sample-a',orderNo:'sample-b',amount,before:'0.00',after:amount});
    const rows=[owner({walletRegion:r.tags.region}),primary,...(r.refund?[back]:[])];
    const proof=()=>purchaseProof(caseId,rows,'mock-owner').proof;
    assert.ok(proof(),caseId);
    const draft=fromTemplate(caseId,rows.slice(1));
    const result=previewReceipts(draft,[rows[0]]);
    assert.ok(result[0].matched,caseId+' '+result[0].message);
    assert.doesNotMatch(JSON.stringify(result),/mock-owner|样例商户|1234567/);
    assert.equal(previewReceipts(draft.map(t=>({...t,verified:false})),[rows[0]])[0].matched,false);
    assert.ok(!receiptStatus(caseId,[rows[0]]).matched);
    assert.equal(purchaseProof(caseId,rows,'not-owner').proof,undefined);
    if(!r.tags.region)assert.equal(receiptStatus(caseId,[owner({walletLevel:'四类'}),...rows.slice(1)]).matched,false);
    const status=receiptStatus(caseId,rows);
    assert.ok(status.matched);
    assert.doesNotMatch(JSON.stringify(status),/mock-owner|样例商户|1234567/);
    const key=Object.keys(r.tags)[0],saved=primary.fields[key];primary.fields[key]='错误分支';
    assert.ok(!proof());primary.fields[key]=saved;
    for(const wrong of [{env:'stable'},{verified:false},{skip:true},{app:'other'}]){
      assert.ok(!purchaseProof(caseId,[rows[0],{...primary,...wrong},...rows.slice(2)]).proof);
    }
    if(r.discount){
      primary.fields.gross='1.29';assert.ok(!proof());primary.fields.gross='1.30';
      if(r.tags.display){primary.fields.messageSaving='0.29';assert.ok(!proof());primary.fields.messageSaving='0.30';}
    }
    if(r.refund){
      back.fields.originalOrder='wrong';assert.ok(!proof());back.fields.originalOrder='sample-a';
      back.fields.after=back.fields.amount=r.refund==='全额'?'0.50':'1.00';assert.ok(!proof());
    }
    assert.ok(!purchaseProof(caseId,[...rows,primary]).proof);
  }
  const f=item('a',{voucher:v}).fields;
  assert.ok(matchesPurchase('消费-样例商户，支出 1点00 元，日期',f));
  assert.ok(matchesPurchase('消费-样例商户 支出 1.00 元 今天',f));
  assert.ok(matchesPurchase('退款-样例商户 收入 1点00 元',f,true));
  assert.ok(!matchesPurchase('消费-样例商户 分店 支出1.00元 今天',f));
  assert.ok(!matchesPurchase('消费-样例商户 收入 1.00 元 今天',f));
  assert.ok(!matchesPurchase('消费-样例商户,支出1.000元,日期',f));
  assert.ok(!matchesPurchase('充钱包-样例商户,支出1.00元,日期',f));
  assert.ok(!matchesPurchase('消费-样例商户分店,支出1.00元,日期',f));
  verifyPurchase(['消费-样例商户','支出1.00元','交易成功','凭证号',v],f);
  verifyPurchase(['退款-样例商户','收入1.00元','退款成功','凭证号'+v],f,true);
  assert.throws(()=>verifyPurchase(['消费-样例商户','收入1.00元','交易成功','凭证号'+v],f));
  assert.throws(()=>verifyPurchase(['消费-样例商户','支出1.00元','交易成功','凭证号'+v,'凭证号'+v],f));
  const branches={
    196:{service:'党费',action:'开通'},197:{service:'党费',action:'解绑'},198:{service:'党费',action:'限额设置'},
    199:{action:'消费'},200:{region:'境外',direction:'正向'},203:{platform:'支付平台',walletType:'实名',auth:'DCID',direction:'正向'},
    208:{platform:'双平台',identity:'不一致',direction:'正向'},209:{platform:'商户平台',walletType:'匿名',direction:'反向'},
    210:{platform:'支付平台',walletType:'实名',direction:'反向'},211:{upgrade:'匿名升实名',direction:'反向'},
    212:{platform:'双平台',identity:'不一致',direction:'反向'},213:{platform:'双平台',identity:'未实名',walletType:'匿名',direction:'反向'},
    214:{entry:'钱包升级'},215:{entry:'银行卡绑卡'},218:{action:'一键调额'},219:{action:'支付并推送'},
    220:{action:'解绑'},221:{action:'限额设置'},224:{action:'退款'}
  };
  assert.equal(Object.keys(signingRules).length,19);
  for(const [n,branch] of Object.entries(branches)){
    const caseId='CASE-'+n;
    const base={caseId,business:'钱包快付',permission:'商户平台',service:'党费',orgRef:'org-a',binding:['220','197'].includes(n)?'已解绑':'已开通',
      before:'1.00',after:n==='224'?'2.00':'0.00',originalOrder:'previous',oldLimit:'10.00',newLimit:'9.00',restored:'10.00',
      secondMerchant:'商户乙',second_oldLimit:'10.00',second_newLimit:'9.00',second_restored:'10.00'};
    const rows=[owner({walletLevel:['209','213'].includes(n)?'四类':'二类',walletRegion:n==='200'?'境外':'境内'}),
      item('a',{...base,...branch,source:'platform'}),item('b',{...base,source:'wallet',voucher:v})];
    const status=()=>signingProof(caseId,rows,'mock-owner');
    assert.ok(status().proof,n+' '+status().message);
    const check=previewReceipts(fromTemplate(caseId,rows.slice(1)),[rows[0]])[0];
    assert.ok(check.matched,n+' '+check.message);
    assert.ok(!signingProof(caseId,rows,'different').proof);
    assert.ok(!signingProof(caseId,rows.slice(0,-1)).proof);
    if(n==='218'){rows[2].fields.second_restored='9.00';assert.ok(!status().proof);}
    if(quickTransaction(caseId)){rows[2].fields.voucher='';assert.ok(!status().proof);}
    rows[1].fields.orderNo='other';assert.ok(!status().proof);
  }
}
const {merchantEvidence}=await import('../src/merchantEvidence.ts');
const actorRecord={app:'cn.gov.pbc.dcep',id:'sample',kind:'account',verified:true,env:'sit',fields:{bank:'浙商银行'}};
for(const [n,event] of ['消费','退货','充值','二次退卡','注销','退卡失败','首次退卡','部分退卡','注销失败'].entries()){
  const id=325+n;
  const failed=[330,333].includes(id);
  const row=source=>({...actorRecord,kind:'assertion',id:source,fields:{caseId:'CASE-'+id,source,event,
    ownerRef:actorRecord.id,bank:'浙商银行',merchant:'测试商户',cardRef:'SAMPLE-CARD',orderNo:'SAMPLE-ORDER',originalOrder:'ORIGINAL',
    status:failed?'失败':'成功',reason:failed?'拒绝':'',amount:failed?'0.00':'1.00',before:'2.00',refundable:'1.00',paid:'0.90',
    discount:'0.10',after:failed?'2.00':[326,327].includes(id)?'3.00':'1.00'}});
  const list=[actorRecord,...['merchant','notice','detail'].map(row)];
  assert.match(merchantEvidence(id,[actorRecord]),/缺少已核实/);
  if([328,329].includes(id)){
    assert.match(merchantEvidence(id,list),/退款通知/);
    list.push(row('refundNotice'),row('refundDetail'));
  }
  assert.match(merchantEvidence(id,list),/仍须在真机/);
  list[2].fields.orderNo='OTHER-ORDER';
  assert.match(merchantEvidence(id,list),/不一致/);
  list[1].verified=false;
  assert.match(merchantEvidence(id,list),/缺少已核实/);
}
const heading = '钱包用户服务协议';
assert.deepEqual(documentStatus(['返回',''],heading),{ok:false,detail:'未读到指定标题，正文候选 0 字'});
assert.equal(documentStatus([heading,'无法显示网页'],heading).ok,false);
assert.ok(!documentStatus(['可以识别的长句子。'.repeat(16)],heading).ok);
assert.ok(!readableDocument([heading,heading,'返回'],heading));
assert.ok(readableDocument([heading,'测试正文。'.repeat(20)],heading));
assert.ok(!readableDocument(['无关页面','测试正文。'.repeat(20)],heading));
{
  const title='小额免密支付服务协议及风险提示',body='测试正文。'.repeat(20);
  assert.ok(readableDocument(['小额免密服务协议','风险提示',body],title));
  assert.ok(readableDocument([title,body,'风险提示','请妥善保管手机。'],title));
  assert.ok(!readableDocument([title,body],title));
  assert.ok(!readableDocument(['小额免密服务协议',body,'风险提示'],title));
  assert.ok(!readableDocument(['小额免密服务协议',body],title));
  assert.ok(!readableDocument(['小额免密','风险提示',body],title));
  assert.ok(!readableDocument([title],title));
}
const asOf = new Date('2026-01-14T16:00:00Z');
for (const [key,title,first,last] of [
  ['上月','2025年12月','2025年12月1日','2025年12月31日'],
  ['近三月','2025年11月1日至2026年1月15日','2025年11月1日','2026年1月15日'],
  ['近一年','2025年2月1日至2026年1月15日','2025年2月1日','2026年1月15日']
]) {
  assert.ok(checkPeriod([title,first+' 余额',last+' 余额'],key,asOf));
  for (const data of [[title],['筛选',last+'余额'],[title,first+'余额','2026年1月16日余额'],[title,'2025年2月30日余额']]) {
    assert.ok(!checkPeriod(data,key,asOf));
  }
}
const fixedMonth = '2026年11月';
const fixedPeriod = '2026年10月2日至2026年12月13日';
assert.ok(checkPeriod([fixedMonth+',可切换日期','收入 2026年11月11日 余额'],fixedMonth));
assert.ok(!checkPeriod([fixedMonth,'2026年10月,可切换日期','收入 2026年11月11日 余额'],fixedMonth));
assert.ok(!checkPeriod([fixedMonth,'2026年12月1日 余额'],fixedMonth));
assert.ok(checkPeriod([fixedPeriod,'收入 2026年10月2日 余额','支出 2026年12月13日 余额'],fixedPeriod));
for (const bad of ['2026年2月29日至2026年3月1日','2026年1月2日至2026年1月1日','2026年13月','自定义','',null]) assert.ok(!validPeriod(bad));
for (const bad of ['2026年10月1日','2026年12月14日','2026年11月31日']) {
  assert.ok(!checkPeriod([fixedPeriod,bad+' 余额'],fixedPeriod));
}
const gated = {schemaVersion:'1.0',id:'CHECK-MANUAL-001',app:'example.app',title:'人工复核',
  preconditions:{app:{state:'keep'},requirements:['专用钱包']},steps:[
    {id:'first',action:'tap',target:{text:'进入'},expect:[{type:'textVisible',text:'详情'}]},
    {id:'verify',ai:'核对两边流水',expect:[{type:'manualCheck',text:'目标、金额和流水号一致'}]}
  ]};
assert.ok(validateCase(gated).ok);
saveFlow(toFlowAsset(gated));
const stopped=await runReplay(gated.app,gated.id,'mock',{evidence:false});
assert.ok(stopped.blocked);
assert.match(stopped.message,/需人工核对/);
assert.equal(stopped.steps.length,0);
gated.steps[1].expect[0].text=' ';
assert.ok(!validateCase(gated).ok);
console.log('通过：目标用例关联、人工验收保护、每日计数、协议正文与交易区间');
