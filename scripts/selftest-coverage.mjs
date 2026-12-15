import assert from 'node:assert/strict';
import { buildCoverage } from '../src/coverage.ts';
import { checkField, checkPeriod, validPeriod } from '../src/fields.ts';
import { validateCase } from '../src/validate.ts';
import { dailyActivity } from '../src/panel.ts';
import { readableDocument, runReplay } from '../src/replayRun.ts';
import { toFlowAsset } from '../src/commands/asset.ts';
import { saveFlow } from '../src/assetlib.ts';
import { toAssertion } from '../src/preflight.ts';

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
assert.equal(result.ready,1);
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
const outOfScope = buildCoverage(catalog,{...review,findings:[
  {...review.findings[0],ids:'1',status:'暂跳'}, {...review.findings[0],ids:'2-3'}
]},[{id:'CASE-001',replayErrors:[]}]);
assert.equal(outOfScope.inScope,2);
assert.equal(outOfScope.counts['暂跳'],1);
assert.equal(outOfScope.ready,0);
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
assert.equal(resolved.ready,0);
assert.throws(()=>buildCoverage(catalog,replaced,files.slice(0,1)));
for (const added of [[2,2],[3],[99]]) assert.throws(()=>buildCoverage(catalog,{...replaced,added},files));
assert.deepEqual(dailyActivity([
  {caseId:'a',time:'2026-12-14T15:59:59Z'},{caseId:'a',time:'2026-12-14T16:00:00Z'},
  {caseId:'b',time:'2026-12-15T01:00:00Z'},{caseId:'b',time:'2026-12-15T02:10:00Z'}
],new Date('2026-12-15T05:00:00Z')),{date:'2026-12-15',runs:3,cases:2,first:1});
const heading = '钱包用户服务协议';
assert.ok(!readableDocument([heading,heading,'返回'],heading));
assert.ok(readableDocument([heading,'测试正文。'.repeat(20)],heading));
assert.ok(!readableDocument(['无关页面','测试正文。'.repeat(20)],heading));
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
