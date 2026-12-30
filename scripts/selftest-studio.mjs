import assert from 'node:assert/strict';
import {execFile,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,writeFileSync,rmSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:http';

const root=mkdtempSync(join(tmpdir(),'mtest-studio-')),remote=join(root,'share.git');
const env=process.env;
Object.assign(env,{MTEST_TEAM_REMOTE:remote,MTEST_MEMBER:'Alice',MTEST_TEAM_ROLE:'tester',MTEST_OLLAMA_MODEL:'off',
  MTEST_REPORTS_DIR:join(root,'alice'),MTEST_DATA_FILE:join(root,'data.yaml'),MTEST_ASSETS_DIR:resolve('assets'),
  MTEST_MOCK_SERIAL:'mock-1',MTEST_ADB:resolve('scripts/mock-adb.cmd'),MTEST_MOCK_STATE:join(root,'mock.json')});
execFileSync('git',['init','--bare','-q',remote]);
const app='cn.gov.pbc.dcep';
const item=(id,kind,fields)=>({id,kind,app,env:'sit',verified:true,fields,tags:[]});
writeFileSync(env.MTEST_DATA_FILE,JSON.stringify({items:[
  item('mobile','device',{serial:'mock-1',model:'V2133A',screen:'1080x2376'}),
  item('sample','account',{walletId:'1000000000000001',phone:'10000000000',walletLevel:'二类',bank:'浙商银行',balance:'1.00'}),
]}));
const {startWeb}=await import('../src/web.ts');
const {compile,capabilities}=await import('../src/aiPlan.ts');
const {withTeamLock}=await import('../src/team.ts');
const {server}=startWeb(0);
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const api=async (path,body,status=200)=>{
  const r=await fetch(origin+'/api/'+path,body?{method:'POST',headers:{origin,'x-mtest':'studio','content-type':'application/json'},body:JSON.stringify(body)}:{});
  const v=await r.json();
  assert.equal(r.status,status,JSON.stringify(v).slice(0,250));
  return v;
};
const model=createServer((req,res)=>{
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify(req.url==='/api/tags'?{models:[{name:'stub'}]}:{message:{content:JSON.stringify({pick:'current',reason:'保留已验证样本，另一版需补验'})}}));
});
try{
  const spec=(goal,level='不限')=>({goals:[goal],level,label:''});
  for(const [g] of capabilities)assert.ok(compile(spec(g)).plan.steps.length>1);
  const text='从浙商银行钱包首页进入我的，检查显示软钱包，返回首页。';
  const check=(text)=>api('ai/check',{text,level:'不限'});
  // 真实 HTTP，模拟服务不接触设备。密钥、测试数据和引号内文字都不能进入模型提示。
  const secret='test-key-in-memory',calls=[];
  let variant='ok';
  const endpoint=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    calls.push({url:req.url,bearer:req.headers.authorization==='Bearer '+secret,raw});
    res.setHeader('Content-Type','application/json');
    if(variant==='redirect'){res.writeHead(307,{Location:'/not-allowed'});return res.end();}
    if(variant==='denied'){res.writeHead(401);return res.end(secret);}
    const content=variant==='invalid'?secret:JSON.stringify({goals:variant==='unsafe'?['transfer']:['my'],
      gap:variant==='echo'?secret:'',...(variant==='action'?{tap:'send'}:{})});
    res.end(JSON.stringify({choices:[{message:{content}}]}));
  });
  endpoint.listen(0,'127.0.0.1');await once(endpoint,'listening');
  try{
    const baseUrl='http://127.0.0.1:'+endpoint.address().port+'/v1/';
    const config={mode:'api',baseUrl,key:secret,model:'example/chat'};
    const set=(options,status)=>api('ai/model',options,status);
    assert.equal((await api('studio')).provider.mode,'local');
    assert.equal((await fetch(origin+'/api/ai/model',{method:'POST'})).status,403);
    for(const change of [{baseUrl:'http://example.org/v1'},{baseUrl:baseUrl+'?key=x'},{baseUrl:'https://u:p@example.org'},{key:'a\nb'},{key:''},{model:''},{model:secret}]){
      await set({...config,...change},409);
    }
    assert.equal(calls.length,0);
    const active=await set(config);
    const {revision}=active;
    assert.equal(active.mode,'api');
    assert.ok(!JSON.stringify([active,await api('studio')]).includes(secret));
    const inspect=(v,status)=>api('ai/check',{text:v,level:'不限',revision},status);
    await api('ai/check',{text,level:'不限'},409);
    for(const t of ['输入密码后检查软钱包','检查软钱包 13800001234','转账并检查软钱包','检查软钱包 API Key = abcd']){
      assert.ok(!(await inspect(t)).ready);
    }
    assert.equal(calls.length,1);
    const ok=await inspect(text.replace('软钱包','软钱包和“仅本机”'));
    assert.ok(ok.ready&&ok.ticket&&ok.recipe.label==='仅本机'&&ok.engine==='API · example/chat');
    assert.equal(calls.length,2);
    for(const c of calls){
      assert.ok(c.bearer&&c.url==='/v1/chat/completions');
      const data=JSON.parse(c.raw);
      assert.equal(data.model,config.model);
      assert.deepEqual(Object.keys(JSON.parse(data.messages[1].content)).sort(),['options','text']);
      for(const v of [secret,'仅本机','10000000000','mock-1','walletId','knowledge'])assert.ok(!c.raw.includes(v));
    }
    for(variant of ['unsafe','echo','action','invalid','denied','redirect']){
      const blocked=await inspect(text,['unsafe','echo'].includes(variant)?200:409);
      assert.ok(!blocked.ticket&&!blocked.ready&&!JSON.stringify(blocked).includes(secret));
    }
    assert.equal(calls.length,8);
    variant='denied';
    const denied=await set({...config,revision,baseUrl:baseUrl+'chat/completions'},409);
    assert.ok(denied.error.includes('401')&&!JSON.stringify(denied).includes(secret));
    assert.equal(calls.at(-1).url,'/v1/chat/completions');
    assert.equal((await api('studio')).provider.revision,revision);
    assert.equal((await set({mode:'local',revision})).mode,'local');
    await inspect(text,409);
    assert.equal(calls.length,9);
  }finally{endpoint.close();}
  for(const t of ['测试','测试是否正常','转账给对方，检查显示软钱包','在我的检查软钱包显示100元','在我的检查软钱包显示10000000000'])assert.equal((await check(t)).ready,false);
  assert.equal((await fetch(origin+'/api/ai/run',{method:'POST'})).status,403);
  await api('ai/run',{ticket:'fake',confirm:true},409);
  const run=async (input,changed=false)=>{
    writeFileSync(env.MTEST_MOCK_STATE,JSON.stringify({screen:'home',studio:true,changed}));
    const p=await check(input);
    assert.ok(p.ready,JSON.stringify(p));
    const body={ticket:p.ticket,confirm:true};
    let j=await api('ai/run',body,202);
    await api('ai/run',body,409);
    for(let n=0;n<170&&j.status==='running';n++){
      await sleep(350);
      j=await api('ai/job?id='+j.id);
    }
    return j;
  };
  const ok=await run(text);
  assert.equal(ok.status,'pass',JSON.stringify(ok));
  assert.equal(ok.candidate,true,JSON.stringify(ok));
  const change=(body,status)=>api('team/change',body,status);
  await change({op:'publish',id:ok.runId});
  assert.ok((await change({op:'publish',id:ok.runId})).duplicate);
  const bad=await run(text.replace('显示软钱包','显示软钱包和“额外标题”'));
  assert.equal(bad.status,'fail',JSON.stringify(bad));
  assert.equal((await run(text,true)).status,'blocked');
  assert.equal((await api('studio')).candidates.length,1);
  const key='BANK-QA';
  const save=(base,s)=>change({op:'save',base,key,spec:s});
  await save(0,spec('my'));
  await change({op:'claim',key});
  await save(1,spec('my','二类'));
  env.MTEST_MEMBER='Bob';env.MTEST_REPORTS_DIR=join(root,'bob');
  const board=await api('team');
  assert.equal(board.tasks[0].owner,'Alice');
  assert.equal(board.reports.length,1);
  assert.equal(board.reports[0].steps.filter(s=>s.shot).length,2);
  assert.ok(!JSON.stringify(board.reports).includes('10000000'));
  await change({op:'claim',key},409);
  assert.ok((await save(1,spec('back'))).merged);
  const {review:id}=await save(1,spec('list'));
  assert.ok(id);
  await change({op:'resolve',id,pick:'proposed'},409);
  env.MTEST_TEAM_ROLE='reviewer';
  model.listen(0,'127.0.0.1');await once(model,'listening');
  env.MTEST_OLLAMA_PORT=String(model.address().port);env.MTEST_OLLAMA_MODEL='stub';
  assert.equal((await change({op:'advise',id})).advice.pick,'current');
  await change({op:'resolve',id,pick:'proposed'});
  assert.equal((await api('team')).tasks[0].versions.length,4);
  await withTeamLock(async()=>{await assert.rejects(withTeamLock(async()=>{}),/已有设备任务/);});
  assert.ok(!(await api('team')).lock);
  // 真正并发的两个 Node 进程及独立 Git 镜像，不能靠进程内串行队列掩盖冲突。
  await save(4,spec('summary'));
  const race=member=>new Promise((resolve,reject)=>{
    const script=`import{changeTeam}from'./src/team.ts';
      try{await changeTeam({op:'claim',key:'BANK-QA'});console.log('won');}
      catch(e){if(!e.message.includes('其他成员'))throw e;console.log('lost');}`;
    execFile(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],
      {env:{...env,MTEST_MEMBER:member,MTEST_REPORTS_DIR:join(root,member)}},(err,out)=>err?reject(err):resolve(out.trim()));
  });
  env.MTEST_TEAM_ROLE='admin';
  await change({op:'release',key});
  assert.deepEqual((await Promise.all([race('Carol'),race('David')])).sort(),['lost','won']);
  const before=await api('team');
  renameSync(remote,remote+'.offline');
  const cached=await api('team');
  assert.ok(cached.offline&&cached.head===before.head);
  await assert.rejects(withTeamLock(async()=>{throw Error('unexpected device action');}),/Git 操作失败/);
  renameSync(remote+'.offline',remote);
  assert.equal((await api('team')).offline,false);
  env.MTEST_TEAM_ROLE='viewer';
  await api('ai/model',{mode:'local'},403);
  await change({op:'claim',key},403);
  await api('ai/check',{text,level:'不限'},403);
  assert.equal(execFileSync('git',['--git-dir='+remote,'ls-tree','--name-only','mtest-team'],{encoding:'utf8'}).trim(),'team.json');
  assert.ok(!execFileSync('git',['--git-dir='+remote,'show','mtest-team:team.json'],{encoding:'utf8'}).includes('额外标题'));
  console.log('studio: simulated replay, evidence, isolated Git workspaces, review and locking passed');
}finally{
  model.close();server.close();
  rmSync(root,{recursive:true,force:true,maxRetries:5});
}
