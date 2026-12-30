// 评分器只读取检索输出。题库和预期编号不进入项目的检索模块。
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {referenceSession} from '../src/references.ts';
import {readBatch} from '../src/readBatch.ts';
import {scriptSource} from '../src/scriptSource.ts';
import {sectionApp} from '../src/sections.ts';
const cohort=JSON.parse(readFileSync(new URL('./reference-queries.json',import.meta.url),'utf8'));
const reserved=[
  ["丢了手机，靠短信验证码和自然人信息解除账号挂失","007"],
  ["换登录手机号要先过刷脸那关","009"],
  ["卡背里把转钱包单笔上限改成一块，正好转一块钱","061"],
  ["支付时第一张银行卡资金不足，轮到排第二的卡扣","032"],
  ["随用随充都关了，能不能从付款收银台再开回来","034"],
  ["从快捷绑卡入口，直接导入手机银行的卡","051"],
  ["把登记过的卡升级为绑定卡","055"],
  ["银行卡详情里查绑定银行卡服务协议","053"],
  ["用敏感词给自己的数币钱包起名，看能否拦截","064"],
  ["匿名用户在钱包管理中忘了支付口令，要重新设置","073"],
  ["注销没做过实名的四类钱包","084"],
  ["自己指定起止日期查一段时间的账单明细","091"],
  ["选银行卡充钱期间顺便添加一张新卡","098"],
  ["从数币余额提现到本行卡","109"],
  ["匿名钱包按手机号给已实名认证的本行钱包转一笔","123"],
  ["在手机号转账详情里点给对方再转一次","133"],
  ["转钱时挑个附言标签再手动写备注，看看对方能不能看见","135"],
  ["保存成功转账的交易通知到手机相册","137"],
  ["用未实名的匿名钱包发放专属红包，由其他账户收下","151"],
  ["查到以前使用数字身份的最近记录","194"],
  ["交水费，选择所在地和缴费单位","184"],
  ["在元管家里查看退卡申请页面","324"],
  ["查询之前缴过的工会会费记录","337"],
  ["转钱给别人时故意输入不对的支付密码，应当不扣款","389-TRANSFER"]
];
const full=s=>'CASE-'+s;
const titleTokens=s=>new Set(Array.from(s.toLowerCase().replace(/[^\u3400-\u9fffa-z0-9]/g,'').matchAll(/(?=(..))/g),m=>m[1]));
const start=performance.now(),lib=referenceSession(),build=Math.round(performance.now()-start);
const base=lib.titles.map(x=>({...x,terms:titleTokens(x.title)}));
function baseline(text){
  const q=titleTokens(text);
  return base.map(({id,terms})=>({id,score:[...terms].filter(t=>q.has(t)).length/(q.size+terms.size)}))
    .filter(r=>r.score>0).sort((a,b)=>b.score-a.score).slice(0,5).map(r=>r.id);
}
function assess(rows){
  const details=rows.map(([text,answer])=>{
    const wanted=full(answer);
    assert.ok(base.some(d=>d.id===wanted),wanted);
    const found=lib.find({text}),ids=found.map(r=>r.id);
    const rank=ids.indexOf(wanted)+1;
    return {text,wanted,rank,base:baseline(text).indexOf(wanted)+1,ids};
  });
  const stats=key=>{
    const v=details.map(d=>d[key]);
    return {n:v.length,first:v.filter(x=>x===1).length,top5:v.filter(Boolean).length,
      mrr:+(v.reduce((s,x)=>s+(x?1/x:0),0)/v.length).toFixed(3)};
  };
  return {baseline:stats('base'),index:stats('rank'),details};
}
const primary=assess(cohort.primary),holdout=assess(reserved);
const reuse=cohort.excludeSelf.map(([id,text,expected])=>{
  const ids=lib.find({id:full(id),text}).map(x=>x.id);
  assert.ok(!ids.includes(full(id)));
  return {id,text,ids,rank:ids.findIndex(v=>expected.map(full).includes(v))+1};
});
const misses=cohort.unrelated.map(text=>({text,ids:lib.find({text}).map(r=>r.id)})).filter(r=>r.ids.length);
const aliases=cohort.obsolete.map(n=>[n,lib.find({text:full(n)})[0]?.id]);
const badLinks=[],noSource=[],withoutSteps=[],mismatched=[];
let links=0;
readBatch(()=>{
  const src=new Map();
  for(const d of lib.titles){
    const v=lib.find({text:d.id})[0];
    assert.equal(v?.id,d.id);
    if(!v.aligned)mismatched.push(d.id);
    if(!v.script.steps.length)withoutSteps.push(d.id);
    if(!v.script.links.length)noSource.push(d.id);
    const source=scriptSource(sectionApp,d.id);
    for(const l of v.script.links){
      links++;
      if(!src.has(l.file)&&existsSync(l.file))src.set(l.file,readFileSync(l.file,'utf8').split(/\r?\n/));
      if(!src.get(l.file)?.[l.line-1]?.includes(l.symbol)||!source.links.some(t=>t.file===l.file&&t.line===l.line&&t.entry===l.entry))badLinks.push([d.id,l.entry,l.symbol]);
    }
  }
});
const check={indexed:lib.size,total:lib.total,legacy:lib.legacy,missing:lib.missing,badLinks,noSource,withoutSteps,mismatched,links,aliases,misses};
const times=cohort.primary.slice(0,10).map(([text])=>{
  const before=performance.now();referenceSession().find({text});return Math.round(performance.now()-before);
}).sort((a,b)=>a-b);
const timing={coldBuildMs:build,warm10ms:times};
const success=primary.index.top5>=.9*primary.index.n&&holdout.index.top5>=.9*holdout.index.n&&
  !misses.length&&!badLinks.length&&!noSource.length&&!lib.missing.length&&!withoutSteps.length&&!mismatched.length&&reuse.every(r=>r.rank)&&aliases.every(([id,next])=>next?.startsWith(full(id)+'-'));
if(process.argv.includes('--json'))console.log(JSON.stringify({check,primary,holdout,reuse,timing,success},null,2));
else{
  for(const [name,g] of Object.entries({primary,holdout})){
    console.log(name,g.index,'title only',g.baseline);
    for(const row of g.details.filter(r=>r.rank!==1))console.log(row.wanted,row.rank||'miss',row.ids.join(' '));
  }
  console.log('reuse',reuse.map(r=>r.rank));console.log(JSON.stringify(check));console.log(timing);
}
if(!success)process.exitCode=1;
