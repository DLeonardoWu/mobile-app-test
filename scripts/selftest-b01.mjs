// 受控反例仅验证断言本身，不创建任何业务通过记录。
import assert from 'node:assert/strict';
import {parseTx,monthAmounts,readDetail,detailProof,feedbackMatches,dateMatches,balanceChain,selected,mergePage,sameRows} from '../src/transactionAudit.ts';
import {matches,sameBook} from '../src/transactionBook.ts';
import {calendarChoice,navigationError} from '../src/navigation.ts';
import {verifiedTrial,fivePasses} from './b01-evidence.mjs';
import {checkPeriod} from '../src/fields.ts';

const now=new Date('2026-12-21T03:00:00Z');
const row=(date,title,amount,balance,dir='收入')=>
  parseTx(`${title} ${dir} ${amount} 元 2026年${date}09:05 余额 ${balance} 元`);
const transfer='转钱包-来自甲**',card='充钱包-浙商银行 ( 0 0 0 1 )';
const a=row('11月11日',transfer,'0点01','1点02'),b=row('10月31日',card,'0点01','1点01'),
  c=row('10月2日',card,'0点01','1'),d=row('9月10日',transfer,'0点99','0点99');
const rows=[a,b,c,d];
assert.equal(a.amount,1);
assert.equal(parseTx(a.key.replace('11月11日','2月31日')),undefined);
assert.equal(parseTx(a.key.replace('09:05','29:05')),undefined);
assert.equal(parseTx('其他文本 余额 1元'),undefined);
assert.ok(balanceChain(rows));
assert.ok(!balanceChain([a,c,d]));
assert.deepEqual(mergePage([a,b,c],[c,d]),rows);
assert.equal(mergePage([a,b],[c,d]),undefined);
assert.equal(mergePage([a,b],[b,a]),undefined);

// 079 同一天展示两次、另一钱包开立日均不能接受。
const date=['钱包开通日期,2026年7月15日'];
assert.ok(dateMatches(date,'20260715102725'));
assert.ok(!dateMatches(date,'20260716102725'));
assert.ok(!dateMatches([...date,...date],'20260715102725'));

// 087、088 金额相同而时间、方向、种类不符，缺笔、重复笔都拒绝。
const from=Date.parse('2026-11-11T09:05:34Z');
const ref={from,to:from+30000,amount:1,direction:'收入',kind:'转钱包-来自'};
assert.ok(sameBook([a],[ref]));
assert.deepEqual(monthAmounts(['2026年12月,可切换日期','','支出 0点0 7 元','','收入 0 点 0 5 元'],'2026年12月'),{收入:5,支出:7});
assert.equal(monthAmounts(['2026年12月','收入0点01元','余额0点02元'],'2026年12月'),undefined);
for(const other of [[b],[],[a,a],[{...a,direction:'支出'}],[{...a,amount:2}],[{...a,title:card}],[{...a,minute:'2026-11-11 09:04'}]])assert.ok(!sameBook(other,[ref]));
assert.ok(!matches(a,{...ref,from:from+60000,to:from+80000}));

// 089 同额错单、时间、对方、状态、余额和凭证逐项替换。
const detail=[transfer,'收入 0点01 元','余额 1点02 元','当前状态','交易成功','收款钱包','浙商银行钱包(0123)',
  '付款钱包','浙商银行实名钱包','付款钱包编号','1000********0002','交易时间','2026-11-11 09:05:34','凭证号','12345678901234567890'];
assert.ok(detailProof(a,detail,'0123'));
assert.equal(readDetail(a,detail.with(12,'2026-11-11 09:06:18'),'0123').minuteEqual,false);
for(const [i,value] of [[0,'转钱包-来自乙**'],[1,'收入0点02元'],[2,'余额1元'],[4,'处理中'],[6,'浙商银行钱包(9999)'],[12,'2026-11-11 09:06:34'],[14,'']]){
  assert.ok(!detailProof(a,detail.with(i,value),'0123'));
}
assert.ok(!detailProof(b,detail,'0123'));
assert.notEqual(detailProof(a,detail.with(14,'22345678901234567890'),'0123').receipt,detailProof(a,detail,'0123').receipt);

// 090 末屏混入，091 闭区间恰好落在起止日和跨月样本，092 快捷项切换标题但数据未刷新。
assert.deepEqual(selected(rows,'充钱包',now),[b,c]);
assert.ok(!sameRows(selected(rows,'充钱包',now),[b,c,d]));
assert.ok(!sameRows(selected(rows,'充钱包',now),[]));
const day='结束时间 2026年12月13日';
const label=(text,x,y)=>({bounds:[x,y,x+300,y+90],node:{attrs:{class:'android.widget.Button',text}}});
const picker=[label('结束时间 2026年12月21日',500,1190),label('13',720,480),label('12',360,1550),label('19',720,1350),label('20',720,1450),label('21',720,1550)];
assert.deepEqual(calendarChoice(picker,day),{day:21,x:870,y:1395});
assert.equal(calendarChoice(picker,day,21),undefined);
assert.equal(calendarChoice(picker,'开始时间 2026年12月13日'),undefined);
assert.equal(calendarChoice(picker,'结束时间 2026年11月13日'),undefined);
assert.equal(navigationError([{type:'calendarDay',guard:{text:'交易时间'},target:{text:day}}]),undefined);
assert.ok(navigationError([{type:'calendarDay',guard:{text:'交易时间'},target:{text:'结束时间 2026年2月30日'}}]));
assert.deepEqual(selected(rows,'2026年11月',now),[a]);
assert.deepEqual(selected(rows,'2026年10月2日至2026年10月31日',now),[b,c]);
assert.deepEqual(selected(rows,'2026年10月31日至2026年11月11日',now),[a,b]);
assert.deepEqual(selected(rows,'上月',now),[a]);
assert.deepEqual(selected(rows,'近三月',now),[a,b,c]);
assert.deepEqual(selected(rows,'近一年',now),rows);
assert.ok(!checkPeriod(['2026年11月,可切换日期',a.key,b.key],'上月',now));
assert.ok(!checkPeriod(['2026年11月,可切换日期'],'上月',now));
assert.ok(!sameRows(selected(rows,'近三月',now),[a]));

// 094 和 095 即使能打开问题页，钱包错配、钱包不唯一、表单缺字段也不能通过。
const form=['问题反馈','选择相关钱包浙商银行钱包0002','问题类别 请选择','提交'];
assert.ok(feedbackMatches(form,'0002'));
assert.ok(!feedbackMatches(form,'0123'));
assert.ok(!feedbackMatches([...form,form[1]],'0002'));
assert.ok(!feedbackMatches(form.slice(0,2),'0002'));
// 计划或单条摘要上的“通过”不能单独证明连续达标。
const id='CASE-079',app='test',time=n=>new Date(n*60000).toISOString();
const plan={ids:[id],stable:[id],created:time(0),finished:time(60),rounds:Array.from({length:5},(_,i)=>[
  {id,round:i+1,window:i<2?1:2,started:time(i*10),finished:time(i*10+1),runId:'r'+i,batchId:'b'+i,status:'pass',retries:0}
])};
const t=plan.rounds[0][0];
const item={id,status:'pass',stepCount:2,runId:t.runId,retries:0};
const meta={runId:t.runId,caseId:id,batchId:t.batchId,app,source:'replay',result:'pass',steps:2,startedAt:t.started,finishedAt:t.finished};
const batch={app,batchId:t.batchId,retryLimit:0,items:[item],result:'pass',startedAt:t.started,finishedAt:t.finished};
const steps=['同日','原浙商银行钱包及余额已核对'].map((value,i)=>({seq:i+1,status:'pass',shot:'steps/'+i+'.png',assertions:[{fact:'business_check',value,ok:true}]}));
const run={meta,steps};
assert.ok(verifiedTrial(app,t,batch,run,()=>true));
assert.ok(!verifiedTrial(app,t,batch,run,()=>false));
assert.ok(!verifiedTrial(app,t,{...batch,retryLimit:1},run,()=>true));
assert.ok(!verifiedTrial(app,t,batch,{meta,steps:[{...steps[0],assertions:[]},steps[1]]},()=>true));
assert.ok(!verifiedTrial(app,t,batch,{meta:{...meta,batchId:'other'},steps},()=>true));
assert.ok(fivePasses(plan,id,()=>true));
assert.ok(!fivePasses(plan,id,r=>r.round!==4));
for(const change of [{runId:'r1'},{batchId:'b1'},{status:'pending'},{retries:1},{window:1},{started:time(29)}]){
  const bad=structuredClone(plan);
  Object.assign(bad.rounds[4][0],change);
  assert.ok(!fivePasses(bad,id,()=>true));
}
console.log('B01 9 项业务断言、受控反例及连续回归证据核验通过');
