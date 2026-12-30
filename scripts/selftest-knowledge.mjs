// 在独立资产副本验证匹配、质检、保存、调用及报告。禁止接入现有样本和真机。
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {cpSync,mkdtempSync,readFileSync,readdirSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {parse} from 'yaml';

const root=mkdtempSync(join(tmpdir(),'mtest-knowledge-')),app='cn.gov.pbc.dcep',assets=join(root,'assets');
let server;
try{
  Object.assign(process.env,{MTEST_ASSETS_DIR:assets,MTEST_ADB:join(root,'disabled'),MTEST_OLLAMA_MODEL:'off',
    MTEST_TEAM_ROLE:'admin',MTEST_TEAM_REMOTE:'',MTEST_DATA_FILE:join(root,'empty.yaml'),MTEST_REPORTS_DIR:join(root,'reports')});
  cpSync(resolve('assets'),assets,{recursive:true});
  const dir=join(assets,'apps',app);
  const {startWeb}=await import('../src/web.ts');
  const {knowledge,knowledgeBoard,evidenceGaps,diagnostics}=await import('../src/knowledge.ts');
  const {readBatch}=await import('../src/readBatch.ts');
  const {loadFlow,loadIssues,listPages,listFlows}=await import('../src/assetlib.ts');
  const {compile,capabilities,example}=await import('../src/aiPlan.ts');
  const {startRun,addStep,finishRun,loadRun}=await import('../src/record.ts');
  const {standardizeCase}=await import('../src/standardize.ts');
  const board=knowledgeBoard(),rules=board.rules;
  const cases=rules.flatMap(r=>r.cases),pages=listPages(app);
  const replacements=parse(readFileSync(join(dir,'review.yaml'),'utf8')).replacements;
  const catalog=JSON.parse(readFileSync(join(dir,'catalog.json'),'utf8'));
  readBatch(()=>{
    for(const t of catalog.items){
      const id='CASE-'+String(t.number).padStart(3,'0'),key=replacements[t.number]||id;
      assert.equal(cases.filter(c=>c===key).length,1,key);
      assert.ok(knowledge(app,{id:key}).rules.length,key);
      if(key!==id)assert.equal(knowledge(app,{id}).rules.length,0,'旧编号 '+id);
    }
    const byId=id=>knowledge(app,{id});
    for(const id of ['CASE-128','CASE-129','CASE-130','CASE-131']){
      const c=byId(id);
      assert.match(c.rules.find(r=>r.id==='personal-collection').expect,/128 不设金额.*129.*固定值.*同一流水号/);
      const rule=c.rules.find(r=>r.id==='personal-collection');
      assert.match(rule.given,/用户指定.*系统截屏.*切换.*扫一扫.*相册/);
      assert.match(rule.expect,/130.*未付款.*重扫.*不重复支付.*131.*到账语音.*实付/);
      assert.ok(c.issues.some(i=>i.id==='collection-album-expiry'));
      assert.ok(!c.rules.some(r=>r.id==='merchant-pos'));
    }
    for(const text of ['个人收钱码扫码转账','扫一扫相册扫描二维码','收款播报','下拉获取收款码','切号扫码转钱']){
      const hit=knowledge(app,{text});
      assert.equal(hit.rules[0].id,'personal-collection');
      assert.ok(hit.issues.some(i=>i.id==='collection-album-expiry'));
    }
    const merchantScan=knowledge(app,{text:'扫商户收款码'});
    assert.ok(merchantScan.rules.some(r=>r.id==='merchant')&&!merchantScan.rules.some(r=>r.id==='personal-collection'));
    assert.ok(!byId('CASE-015').issues.some(i=>i.id==='collection-album-expiry'));
    const rule=(id,key)=>byId(id).rules.find(r=>r.id===key);
    assert.match(rule('CASE-002','login').given,/002 用钱包支付密码.*003 用自然人实名/);
    assert.match(rule('CASE-005','loss').given,/新测试号.*匿名钱包.*未覆盖/);
    assert.match(rule('CASE-068','loss').expect,/066.*已挂失.*068.*首页恢复.*独立/);
    assert.match(rule('CASE-073','payment-password').given,/073 短信后.*升二类.*074.*本人刷脸/);
    assert.match(rule('CASE-139','bio').expect,/139.*本人.*指纹支付/);
    for(const id of ['CASE-096','CASE-107','CASE-108'])assert.match(rule(id,'biometric-payment').exclude,/密码直接成功不能/);
    for(const id of ['CASE-133','CASE-134'])assert.match(rule(id,'transfer-again').expect,/回填.*当前可用余额.*新支出/);
    for(const id of ['CASE-135','CASE-136'])assert.match(rule(id,'transfer-memo').expect,/20 字.*21 字.*同一流水号.*逐字/);
    assert.ok(byId('CASE-134').issues.some(i=>i.id==='transfer-again-back'));
    assert.ok(byId('CASE-136').issues.some(i=>i.id==='receipt-login-incomplete'));
    assert.ok(!byId('CASE-132').issues.some(i=>i.id==='transfer-again-back'));
    assert.ok(!rule('CASE-132','transfer-again')&&!rule('CASE-137','transfer-memo'));
    assert.match(rule('CASE-141','packet').given,/专属红包实测最低 1 元/);
    assert.match(rule('CASE-143','packet').expect,/不领取.*满 24 小时.*原路/);
    assert.match(rule('CASE-144','packet').expect,/余额不足.*充值.*绑卡扣款/);
    for(const n of [146,147,148,149]){
      const item=rule('CASE-'+n,'group-packet');
      assert.match(item.given,/塞进红包.*原红包链接.*其他数币账号/);
      assert.match(item.expect,/149.*预占.*同号.*重开原链接领取/);
    }
    assert.ok(!rule('CASE-145','group-packet'));
    for(let n=183;n<=189;n++)assert.match(rule('CASE-'+n,'bill').given,/SIT.*stable.*指定账号/);
    for(let n=190;n<=194;n++)assert.match(rule('CASE-'+n,'identity').given,/身份证 NFC/);
    assert.match(rule('CASE-203','quick').given,/203.*身份证 NFC/);
    assert.match(rule('CASE-195','identity').expect,/实名钱包列表/);
    assert.match(rule('CASE-182','merchant-qr').given,/SIT-Weifutong-Merchant-QR.jpg.*相册/);
    assert.ok(!rule('CASE-182','personal-collection'));
    assert.ok(!rule('CASE-129','merchant-qr'));
    assert.match(knowledge(app,{text:'威富通 SIT 商户码消费'}).rules.find(r=>r.id==='merchant-qr').given,/installMerchantCode/);
    for(const [text,key] of [['给TA转钱','transfer-again'],['20字附言','transfer-memo'],['指纹支付转钱','bio'],['单人红包金额','packet']]){
      assert.equal(knowledge(app,{text}).rules[0].id,key,text);
    }
    const autofund=knowledge(app,{text:'随用随重，银行卡扣款顺序'}).rules.find(r=>r.id==='autofund');
    assert.match(autofund.given,/三类及以上.*至少要有两张/);
    assert.match(knowledge(app,{text:'随用随冲'}).rules.find(r=>r.id==='autofund').given,/6848.*一张.*单卡补足/);
    assert.match(autofund.expect,/首卡余额不足.*次卡扣款成功/);
    assert.match(knowledge(app,{text:'对此订单有疑问，问题反馈'}).rules.find(r=>r.id==='history').expect,/实际提交一次/);
    assert.deepEqual(byId('CASE-031').required.map(i=>i.key),'owner cards sort check amount verify exercise proof funding reset return'.split(' '));
    assert.ok(byId('CASE-031').issues.some(i=>i.id==='pos-topup-result'));
    assert.ok(!byId('CASE-032').rules.some(r=>r.id==='merchant-pos'));
    assert.ok(byId('CASE-093').issues.some(i=>i.id==='feedback-avatar'));
    assert.ok(!byId('CASE-095').issues.some(i=>i.id==='feedback-avatar'));
    assert.deepEqual(byId('CASE-093').required.map(i=>i.key),['inspect','exercise','submit','leave','return']);
    for(const id of ['DCEP-OPEN-WALLET-001','CASE-005','CASE-012','CASE-084','CASE-085','CASE-388']){
      assert.ok(byId(id).issues.some(i=>i.id==='opening-bank-layers'),id);
    }
    for(const id of ['DCEP-OPEN-WALLET-001','CASE-001','CASE-023','CASE-062','CASE-042','CASE-073']){
      const tier=byId(id).rules.find(r=>r.id==='wallet-tier');
      assert.ok(tier?.shared,id);
      assert.match(tier.given,/手机号.*四类匿名.*实名核验.*三类.*本人境内银行账户.*四类直接升二类/);
      assert.match(tier.expect,/线下面签.*内网.*限额.*计息/);
      assert.match(tier.exclude,/人脸核验/);
    }
    assert.deepEqual(byId('CASE-003').rules.map(r=>r.id),['login']);
    for(const id of ['CASE-096','CASE-116','CASE-121-C2C','DCEP-RECHARGE-MOBILE-001']){
      const k=byId(id);
      assert.match(k.rules.find(r=>r.id==='funding-channel').expect,/仅部分一类、二类.*已绑银行卡.*数币 App.*浙商银行 App.*外网1/);
      assert.ok(k.issues.some(i=>i.id==='bank-app-test-build'),id);
    }
    for(const k of [byId('CASE-018'),byId('CASE-031'),byId('CASE-170'),knowledge(app,{text:'商户被扫 POS 线下支付'})]){
      const rule=k.rules.find(r=>r.id==='merchant-pos');
      assert.ok(rule?.given.includes(board.posPage)&&rule.given.includes('preparePos'));
      assert.ok(k.issues.some(i=>i.id==='pos-cashier'));
    }
    const transfer=byId('CASE-121-C2C');
    assert.ok(!transfer.pages.includes('result_recharge'));
    assert.ok(!knowledge(app,{goals:['cards']}).issues.some(i=>i.id==='bank-app-test-build'));
    for(const [text,key] of [['手机号注册后能开哪类钱包','wallet-tier'],['线下面签','wallet-tier'],['四类如何升到三类','wallet-tier'],['银行卡充值','funding-channel'],['浙商银行 App 选哪个环境','funding-channel']]){
      assert.equal(knowledge(app,{text}).rules.filter(r=>r.id===key).length,1,text);
    }
    const flows=listFlows(app);
    for(const id of flows)assert.deepEqual(knowledge(app,{id}).errors,[],id);
    for(const issue of loadIssues(app))for(const scope of issue.scopes??[]){
      const [kind,v]=scope.split(':');
      assert.ok(scope==='global'||kind==='rule'&&rules.some(r=>r.id===v)||kind==='page'&&pages.includes(v)||
        kind==='kb'&&rules.some(r=>r.keys?.includes(v))||kind==='flow'&&flows.includes(v),scope);
    }
    for(const [g] of capabilities){
      const k=compile({goals:[g],label:'',level:'不限'}).preview.knowledge;
      assert.equal(k.rules.filter(r=>!r.shared).length,1,g);
      assert.equal(k.required.length,0);
    }
    for(const id of cases){
      const k=knowledge(app,{id});
      if(!k.required.length)continue;
      const flow=loadFlow(app,id);
      assert.ok(flow,id);
      const records=flow.intent_steps.map((s,i)=>({seq:i+1,name:s.intent,status:'pass',assertions:s.assertions.map(a=>({...a,ok:true}))}));
      assert.deepEqual(evidenceGaps(k,records),[],id);
      for(const t of k.required){
        const changed=structuredClone(records);
        changed[t.seq-1].assertions=[];
        assert.deepEqual(evidenceGaps(k,changed),[t.key],id);
      }
      const invalid=structuredClone(flow);
      invalid.intent_steps.splice(k.required[0].seq-1,1);
      assert.ok(knowledge(app,{id,flow:invalid}).errors.length,id);
    }
  });
  server=startWeb(0).server;
  // 同一进程同步调用 CLI 校验，Windows 上可能超过默认的空闲连接超时。
  server.keepAliveTimeout=0;
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const api=async(path,body,code=200)=>{
    const r=await fetch(origin+'/api/'+path,body?{method:'POST',headers:{origin,'x-mtest':'studio','content-type':'application/json'},body:JSON.stringify(body)}:{});
    const v=await r.json();
    assert.equal(r.status,code,path+' '+(v.error??''));return v;
  };
  const get=id=>api('context?app='+app+'&flow='+id);
  for(const n of ['027','035','060','072-PAY']){
    const id='CASE-'+n;
    const context=await get(id),detail=await api('case-detail?caseId='+id);
    const cli=JSON.parse(execFileSync(process.execPath,['--disable-warning=ExperimentalWarning','--experimental-strip-types','src/cli.ts','context','--app',app,'--flow',id,'--json'],{encoding:'utf8'}));
    const standard=standardizeCase(parse(readFileSync('cases/'+id.toLowerCase()+'.case.yaml','utf8')));
    assert.deepEqual(cli.references,context.references);
    assert.deepEqual(JSON.parse(JSON.stringify(standard.knowledge)),detail.knowledge,id);
    for(const input of [cli,detail.knowledge]){
      assert.equal(context.version,input.version,id);
      assert.deepEqual(context.issues.map(i=>i.id),input.issues.map(i=>i.id),id);
      assert.ok(input.pages.length<pages.length);
    }
  }
  // 检索只提供本机编写依据。无历史的新工作区也可用，不能为执行或业务验收放行。
  const askRefs=async text=>(await api('references?task='+encodeURIComponent(text))).references;
  const intent='检查余额不足时绑卡补足发专属红包，核实领取流水';
  const recs=await askRefs(intent),best=recs[0];
  assert.equal(best.id,'CASE-144');
  assert.ok(best.script.links.some(l=>l.symbol==='selectRecharge'&&l.line>0));
  assert.ok(best.script.links.some(l=>l.symbol==='openRecords'));
  assert.ok(best.issues.some(i=>i.id==='packet-recharge-auth'));
  assert.ok(best.design.steps.length&&best.design.expected&&best.script.condition&&best.script.restore);
  assert.equal(best.review,'含现场补核');
  assert.equal(best.evidence.count,0);
  assert.equal(best.evidence.supplement.available,false);
  assert.ok(!JSON.stringify(recs).includes('runPacketTrial(s:Session)'));
  assert.equal((await askRefs('selectRecharge'))[0].id,'CASE-144');
  assert.equal((await askRefs('case-072'))[0].id,'CASE-072-PAY');
  assert.equal((await askRefs('CASE-139'))[0].queue,'skipped');
  assert.equal((await askRefs('CASE-183'))[0].queue,'temp');
  assert.deepEqual(await askRefs('蓝牙耳机音质测试'),[]);
  await api('references?flow=..%2Fsrc',null,400);
  await api('references?task='+'a'.repeat(501),null,400);
  const nearby=(await api('references?flow=CASE-129')).references;
  assert.ok(nearby.some(r=>r.id==='CASE-128')&&!nearby.some(r=>r.id==='CASE-129'));
  const cli=JSON.parse(execFileSync(process.execPath,['--experimental-strip-types','src/cli.ts','context','--app',app,'--task',intent,'--json'],{encoding:'utf8'}));
  assert.deepEqual(cli.references,recs);
  const {analyze}=await import('../src/aiPlan.ts');
  const blocked=await api('ai/check',{text:intent,level:'不限'});
  assert.ok(!blocked.ticket&&!blocked.ready);
  assert.deepEqual(blocked.references,recs);
  let options;
  const planWithRefs=await analyze(example,'不限',{classify:async(_,allowed)=>{
    options=allowed;return {result:{goals:['filter'],gap:''},engine:'fixture'};
  }});
  assert.ok(planWithRefs.ready&&options[0][0]==='filter');
  assert.ok(options.every(t=>t.length===2&&!JSON.stringify(t).includes('CASE-')));
  assert.ok(!JSON.stringify(planWithRefs.recipe).includes('references'));
  // CHECK 分段与业务脚本编号不同。两项都明确指定时，收款参考靠前只应改变模型选项顺序。
  const pair=await analyze('核对允许手机号收款和默认收款钱包，同时查看消费限额','不限',{classify:async(_,allowed)=>{
    assert.deepEqual(allowed.map(a=>a[0]),['receive','spend']);
    return {result:{goals:['receive','spend'],gap:''},engine:'fixture'};
  }});
  assert.ok(pair.ready&&['CASE-035','CASE-036'].includes(pair.references[0].id));
  assert.deepEqual(pair.recipe.goals,['spend','receive']);
  // 改动流程后不重启进程。仅在临时副本写入人工标记。
  const file=join(dir,'flows','CASE-144.yaml'),original=readFileSync(file,'utf8');
  try{
    writeFileSync(file,original.replace(/^title:.*$/m,'title: 北极星专项流程验证'));
    const changed=await askRefs('北极星专项流程验证');
    assert.equal(changed[0].id,'CASE-144');
    assert.equal(changed[0].aligned,false);
  }finally{writeFileSync(file,original);}
  assert.equal((await askRefs('144'))[0].aligned,true);
  const replay=startRun('test',app,'CASE-144','replay');
  finishRun(replay,'fail','fixture');
  const extra=startRun('test',app,'CASE-144','manual');
  addStep(extra,'现场补核','pass');
  finishRun(extra,'pass','fixture');
  const updated=(await askRefs('144'))[0];
  assert.equal(updated.evidence.latest.result,'fail');
  assert.equal(updated.evidence.manual.result,'pass');
  assert.equal(updated.evidence.passes,0);
  const walletQueryContext=await get('CASE-195'),packetContext=await get('CASE-144');
  assert.deepEqual(diagnostics(walletQueryContext,['本人钱包查询授权状态未确认，未申请']),['wallet-query-consent']);
  assert.deepEqual(diagnostics(packetContext,['未确认钱包交易记录列表']),['packet-history-empty']);
  assert.deepEqual(diagnostics(packetContext,['未确认本单一元和空验密框']),['packet-recharge-auth']);
  assert.ok(!walletQueryContext.issues.some(i=>i.id==='packet-recharge-auth'));
  const phone=await get('CASE-035'),limit=await get('CASE-027');
  assert.ok(phone.issues.some(i=>i.id==='receipt-switch-label'));
  assert.ok(!phone.issues.some(i=>i.id==='wallet-id-not-found'));
  assert.ok(limit.issues.some(i=>i.id==='wallet-id-not-found'));
  assert.deepEqual(diagnostics(phone,['未核实本次交易的成功状态或凭证号']),['receipt-title-only']);
  assert.deepEqual(diagnostics(phone,['钱包不存在']),[]);
  assert.equal((await api('knowledge')).version,board.version);
  const check=text=>api('ai/check',{text,level:'不限'});
  assert.ok((await check(example)).ready);
  const back=await check('从浙商银行钱包首页进入卡背，检查卡背显示交易记录，返回首页。');
  assert.deepEqual(back.recipe?.goals,['back']);
  assert.ok(!(await check('检查卡背显示交易记录并查看交易详情和凭证号')).ready);
  const pos=await check('检查小额免密并用付钱码模拟 POS 线下支付');
  assert.ok(!pos.ready&&!pos.ticket&&pos.knowledge.issues.some(i=>i.id==='pos-payment-code'));
  assert.ok(!knowledge(app,{goals:['small']}).issues.some(i=>i.id==='pos-payment-code'));
  for(const q of ['转账验证小额免密是否生效','用转钱包支付验证消费限额','用普通调额来验证升级提额','用钱包编号转钱验证手机号收款']){
    const v=await check(q);
    assert.ok(!v.ready&&!v.ticket&&v.knowledge?.rules.length&&v.issues.length,q);
  }
  for(const q of ['检查钱包管理页面并完成钱包升级','检查银行卡管理并拉起银行选择外网1']){
    const v=await check(q);
    assert.ok(!v.ready&&!v.ticket&&v.knowledge.rules.some(r=>r.shared),q);
  }
  const query='检查允许手机号收款及默认收款钱包设置入口';
  const plan=await check(query);
  assert.ok((await check('检查二类钱包的允许手机号收款及默认收款钱包设置入口')).ready);
  assert.ok(plan.ready&&plan.knowledge.rules[0].id==='phone');
  assert.ok(!plan.knowledge.pages.includes('transfer')&&!plan.knowledge.issues.some(i=>i.id==='name-confirm'));
  assert.ok(plan.knowledge.issues.some(i=>i.id==='receipt-switch-label'));
  const flow=loadFlow(app,'CASE-035');
  function record(omit){
    const id=startRun('fixture',app,flow.id,'replay');
    for(const s of flow.intent_steps)addStep(id,s.intent,'pass',undefined,'',{assertions:omit===s.stepId?[]:s.assertions.map(a=>({...a,ok:true}))});
    finishRun(id,'pass');
    return loadRun(id).meta;
  }
  const ok=record();
  assert.equal(ok.result,'pass');
  const noIncome=record('received');
  assert.equal(noIncome.result,'blocked');
  assert.deepEqual(noIncome.evidenceGaps,['received']);
  const rule=rules.find(r=>r.id==='phone'),edit={...rule,version:board.version,expect:'验证收付方同一笔流水并恢复设置。'};
  process.env.MTEST_TEAM_ROLE='viewer';
  assert.equal((await api('knowledge')).canEdit,false);
  await api('knowledge',edit,403);
  process.env.MTEST_TEAM_ROLE='admin';
  assert.equal((await fetch(origin+'/api/knowledge',{method:'POST'})).status,403);
  await api('knowledge',{...edit,given:'账号 10000000000'},409);
  await api('knowledge',{...edit,title:'<img>'},409);
  const saved=await api('knowledge',{...edit,checks:{},targets:[1],goals:[]});
  assert.notEqual(saved.version,board.version);
  await api('knowledge',edit,409);
  await api('ai/run',{ticket:plan.ticket,confirm:true},409);
  const now=await get('CASE-035');
  assert.equal(now.rules[0].expect,edit.expect);
  assert.deepEqual(now.required,phone.required);
  assert.equal((await get('CASE-027')).version,limit.version);
  const report=await api('report?runId='+ok.runId);
  assert.equal(report.meta.knowledge.version,phone.version);
  assert.equal(report.current.version,now.version);
  const newRule={...edit,create:true,id:'fresh-scope',title:'专属新业务',pages:['settings'],terms:['专项核对示例'],avoid:['示例错误入口'],version:saved.version};
  await api('knowledge',newRule);
  // 在隔离资产副本中切换商户，检查脚本、试查、旧确认和跨环境拦截。
  const {businessToken}=await import('../src/limitRetest.ts');
  const account=rules.find(r=>r.id==='merchant-pos'),beforePos=businessToken('CASE-015');
  await api('knowledge',{action:'posMerchants',environment:'sit',username:'dummy',password:''},409);
  await api('knowledge',{action:'posMerchants',environment:'prod',username:'dummy',password:'notASecret'},409);
  assert.ok(!JSON.stringify(await api('knowledge')).includes('notASecret'));
  const oldToken=businessToken('CASE-027');
  const initial=(await api('knowledge')).version;
  await api('knowledge',{...account,version:initial,pos:{environment:'prod',merchant:'测试商户'}},409);
  const change={...account,version:initial,pos:{environment:'sit',merchant:'sit-兴业-商户_替换样本'}};
  const modified=await api('knowledge',change);
  assert.notEqual(businessToken('CASE-015'),beforePos);
  assert.equal(businessToken('CASE-027'),oldToken);
  for(const n of ['015','016','017','018','019','020','070','170']){
    const k=await get('CASE-'+n);
    assert.ok(k.rules.find(r=>r.id==='merchant-pos')?.given.includes('替换样本'),n);
  }
  await api('knowledge',change,409);
  await api('knowledge',{...change,version:modified.version,pos:{environment:'t3',merchant:'t3-测试商户'}});
  assert.equal(businessToken('CASE-015'),'');
  const hit=await api('context?task='+encodeURIComponent('新增专项核对示例'));
  assert.deepEqual(hit.rules.map(r=>r.id),[newRule.id]);
  assert.ok(hit.issues.some(i=>i.via==='page:settings'));
  const rejected=await check('使用示例错误入口验证专项核对示例');
  assert.ok(!rejected.ready&&rejected.issues[0].includes('示例错误入口'));
  assert.ok(!readdirSync(dir).some(f=>/\.(tmp|lock)$/.test(f)));
  console.log('知识库通过',catalog.items.length,'个目标、',listFlows(app).length,'个流程、',capabilities.length,'个 AI 检查，四端检索一致、证据反例、权限、并发和版本失效保护通过');
}finally{
  server?.closeAllConnections();server?.close();
  rmSync(root,{recursive:true,force:true});
}
