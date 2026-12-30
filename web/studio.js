/* 两个工作台共用现有导航、报告、转义和请求取消逻辑。 */
const workDraft={text:'',level:'不限',load:null,share:null};
async function workPost(path,body){
  const view=currentView;
  const r=await fetch('/api/'+path,{method:'POST',headers:{'content-type':'application/json','x-mtest':'studio'},body:JSON.stringify(body)});
  const data=await r.json();
  if(view!==currentView)throw new DOMException('页面已切换','AbortError');
  if(!r.ok)throw Error(data.error||'请求失败');
  return data;
}
const workLevels=selected=>['不限','二类','四类'].map(l=>`<option ${selected===l?'selected':''}>${l}</option>`).join('');
const workButton=(label,action,id='',strong=false)=>`<button type="button" class="${strong?'primary':'chip'}" data-work="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
const workNote=(text,err=false)=>`<div class="work-note${err?' alert':''}">${esc(text)}</div>`;
const workRoles={admin:'管理员',reviewer:'复核人',tester:'测试员',viewer:'只读成员'};
const workEmpty=msg=>`<div class="work-empty">${esc(msg)}</div>`;
const workExplain=(options,spec)=>spec.goals.map(id=>options.find(o=>o.id===id)?.title||id).join('、')+(spec.label?' · 包含“'+spec.label+'”':'');
const workSpec=(options,spec)=>`<b>${esc(workExplain(options,spec))}</b><small>浙商银行 · ${esc(spec.level)}${spec.sample?' · '+esc(spec.sample):''}</small>`;
function modelLabel(provider){
  if(provider.mode==='api')return 'API · '+provider.model;
  return provider.model?'Ollama · '+provider.model:'规则模式 · 本机模型未连接';
}
function modelSettings(provider,w){
  const active=provider.mode==='api';
  return `<section class="card work-config" id="modelSettings" hidden>
    <div class="work-flex"><h3>模型设置</h3><small>只用于自主测试的自然语言质检</small>
      <button type="button" class="chip push" id="closeModel">收起</button></div>
    <p id="modelCurrent"></p>
    ${w?`<fieldset id="modelFields">
      <div class="work-model-fields">
        <label>接口地址 Base URL<input id="modelUrl" type="url" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1" maxlength="512"></label>
        <label>模型 ID<input id="modelName" autocomplete="off" spellcheck="false" placeholder="服务商提供的模型名称" maxlength="160"></label>
        <label>API Key<input id="modelKey" type="password" autocomplete="off" placeholder="仅本次服务有效" maxlength="2048"></label>
      </div>
      <small>使用兼容 OpenAI 的 Chat Completions 接口。地址可填至 /v1 或完整路径。仅本机回环地址可用 HTTP。</small>
      <div class="work-flex"><button type="button" id="applyModel" class="primary">测试连接并启用 API</button>
        <button type="button" id="localModel" class="chip" ${active?'':'hidden'}>清除密钥并切回本机</button>
        <span id="modelResult" role="status"></span></div>
    </fieldset>
    <p>测试连接会向指定服务发送一条固定示例，可能计费。密钥仅存在本机管理台内存中，重启后清除。请使用获准处理测试描述的服务。</p>`:'只读成员无法更改连接。'}
  </section>`;
}
function workRecord(job){
  const outcome=job.status==='running'?'正在试跑':job.status==='pass'?'本次通过':job.status==='blocked'?'执行阻塞':'断言或操作失败';
  return `<div class="work-flex"><h3>${outcome}</h3>${badge(job.status)}
    <span class="push">${job.step||0} / ${job.count} 步</span></div>
    <progress max="${job.count}" value="${job.step||0}"></progress>
    <b>${esc(job.title)}</b>${workNote(job.feedback,['blocked','fail'].includes(job.status))}
    <div class="work-flex">${job.runId?workButton('查看步骤报告','report',job.runId):''}
    ${job.status!=='running'?workButton('调整用例','adjust',job.id):''}</div>`;
}
async function tabStudio(){
  const st=await api('/api/studio'),w=st.me.write;
  const examples=[
    ['交易筛选',st.example],
    ['我的钱包','从浙商银行钱包首页进入我的，检查显示软钱包，返回首页。'],
    ['交易详情','进入交易记录并打开交易详情，检查当前状态、时间和凭证号字段。'],
    ['卡背入口','从浙商银行钱包首页进入卡背，检查卡背显示交易记录，返回首页。']
  ];
  main.innerHTML=`<div class="work" id="studio">
    <div class="work-head"><div>${hero('AI 自主测试','描述预期，核对生成的检查步骤，再在本机 SIT 设备上试跑。')}</div>
    <div class="work-flex"><span class="work-tag ${st.model?'':'off'}" id="modelStatus">${esc(modelLabel(st.provider))}</span>
    <button type="button" class="chip" id="toggleModel" aria-controls="modelSettings" aria-expanded="false">模型设置</button></div></div>
    ${modelSettings(st.provider,w)}
    <div class="work-grid"><section class="card">
      <div class="work-flex"><h3><span class="work-num">1</span>描述用例</h3><span class="push">浙商银行 · 只读</span></div>
      <div class="work-flex work-examples"><small>试试</small>${examples.map(([label],i)=>workButton(label,'example',i)).join('')}</div>
      <div id="modelNotice" class="work-note" hidden></div>
      <label class="work-area"><textarea id="workText" maxlength="500" aria-label="自然语言用例" placeholder="${esc(st.example)}">${esc(workDraft.text)}</textarea><small id="workLength"></small></label>
      <div class="work-flex"><label>钱包等级 <select id="workLevel">${workLevels(workDraft.level)}</select></label>
        <button class="primary push" id="checkAI" data-work="check" ${w?'':'disabled'}>${icon('studio',16)} 质检并生成步骤</button></div>
      <p>${w?'请写明页面、操作及可观察的预期。不要填入账号、密码、验证码或个人资料。':'当前为只读成员，可以查看本机候选及试跑报告。'}</p>
      <details><summary>试跑如何判断通过？</summary>
        <p>先检索业务规则，模型或本地规则最多选出三个检查项。本机从已复核的流程中生成操作和断言，等待你确认。</p>
        <p>真机逐步操作、核对界面并留图。所有断言通过，且已返回同一钱包、余额未变，才保存为候选。失败后请先查看步骤报告。</p></details>
      <details><summary>支持的只读检查（${st.options.length} 项）</summary>
        <ul>${st.options.map(o=>`<li>${esc(o.title)}</li>`).join('')}</ul></details>
    </section>
    <section class="card work-preview" id="workPreview" aria-live="polite"></section></div>
    <section class="card"><div class="work-flex"><h3>候选脚本 <span class="work-count">${st.candidates.length}</span></h3>
    <small>通过后按计划去重，独立于工程验收</small></div>
    ${st.candidates.map((c,i)=>`<div class="work-row"><div>${workSpec(st.options,c.recipe)}<small>${esc(c.id)} · ${fmtTime(c.created)}</small></div>
      <div class="work-flex">${workButton('报告','report',c.runId)}${w?workButton('复跑','candidate',i,true):''}${w&&!c.recipe.label?workButton('发到团队','share',i):''}</div></div>`).join('')||workEmpty('还没有候选脚本。完整试跑通过后会在这里保存。')}</section>
    <section class="card"><h3>最近试跑</h3><div id="workHistory"></div></section></div>`;
  const root=$('#studio'),preview=$('#workPreview'),input=$('#workText'),level=$('#workLevel');
  let plan,version=0,live=st.jobs.find(j=>j.status==='running');
  const settings=$('#modelSettings'),toggle=$('#toggleModel'),fields=$('#modelFields');
  function toggleSettings(open){
    settings.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
    if(!open&&w)$('#modelKey').value='';
  }
  function showProvider(p){
    const remote=p.mode==='api',tag=$('#modelStatus'),notice=$('#modelNotice');
    st.provider=p;tag.textContent=modelLabel(p);tag.classList.toggle('off',!p.model);
    $('#modelCurrent').textContent=remote?'正在使用 '+p.origin+' · '+p.model+'。更换服务时请重新填写三项。':
      p.model?'正在使用本机 Ollama。也可以连接团队的模型服务。':'未连接本机 Ollama，当前仅支持规则匹配。无需安装本机模型即可接入 API。';
    notice.hidden=!remote;
    notice.textContent=remote?'质检会向 '+p.origin+' 发送用例描述和检查选项。请勿填写敏感信息。截图和引号内的附加断言留在本机。':'';
    if(w)$('#localModel').hidden=!remote;
  }
  toggle.onclick=()=>toggleSettings(settings.hidden);
  $('#closeModel').onclick=()=>toggleSettings(false);
  showProvider(st.provider);
  if(w){
    async function configure(mode){
      const result=$('#modelResult'),key=$('#modelKey');
      const payload={mode,revision:st.provider.revision};
      if(mode==='api'){
        Object.assign(payload,{key:key.value.trim(),baseUrl:$('#modelUrl').value.trim(),model:$('#modelName').value.trim()});
        if(!payload.key||!payload.baseUrl||!payload.model){result.textContent='请填写接口地址、模型 ID 和 API Key。';return;}
      }
      key.value='';fields.disabled=true;
      result.textContent=mode==='api'?'正在验证示例分类…':'正在切换…';
      try{
        const next=await workPost('ai/model',payload);
        if(!root.isConnected)return;
        showProvider(next);
        if(mode==='local')$('#modelName').value=$('#modelUrl').value='';
        change();
        result.textContent=mode==='api'?'连接和示例分类通过，已启用。':'已清除密钥，切回本机。';
      }catch(e){result.textContent=e.message;}
      finally{fields.disabled=false;}
    }
    $('#applyModel').onclick=()=>configure('api');
    $('#localModel').onclick=()=>configure('local');
  }
  function historyRows(){
    $('#workHistory').innerHTML=st.jobs.map(j=>`<div class="work-row"><div>${badge(j.status)} <b>${esc(j.title)}</b>
      <small>${fmtTime(j.created)} · ${esc(j.member)} · ${esc(j.engine)}</small><small>${esc(j.feedback)}</small></div>
      <div class="work-flex">${j.runId?workButton('步骤报告','report',j.runId):''}${w&&!live?workButton('重新检查','again',j.id):''}</div></div>`).join('')||workEmpty('还没有执行记录。');
  }
  historyRows();
  function change(){
    version++;plan=null;
    workDraft.text=input.value;workDraft.level=level.value;
    $('#workLength').textContent=input.value.length+' / 500';
    $('#checkAI').disabled=!w||!!live;
    if(!live)preview.innerHTML=`<h3><span class="work-num">2</span>核对与执行</h3>
      <div class="work-idle">${icon('studio',34)}<strong>等待用例质检</strong>
      <p>这里会列出实际执行步骤和断言。<br>试跑前请让唯一登记的设备停在浙商银行钱包正面首页。</p></div>`;
  }
  input.oninput=level.onchange=change;change();
  const show=()=>preview.scrollIntoView({block:'nearest'});
  async function check(source){
    const v=++version;plan=null;
    preview.innerHTML=workNote('正在检查用例质量与路径，请稍候…');
    $('#checkAI').disabled=true;
    try{
      const r=await workPost('ai/check',source?{caseId:source.caseId||source.id,spec:source.recipe}:{text:input.value,level:level.value,revision:st.provider.revision});
      if(v!==version)return;
      if(!r.ready){
        preview.innerHTML=`<h3>需要调整</h3>${r.issues.map(i=>workNote(i,true)).join('')}${knowledgeView.block(r.knowledge,'相关业务依据')}<p>参考写法</p><p>${esc(r.example)}</p>`;
      }else{
        plan=r;
        preview.innerHTML=`<div class="work-flex"><h3><span class="work-num">2</span>核对与执行</h3><small class="push">${esc(r.engine)}</small></div>
          ${workSpec(st.options,r.recipe)}
          ${knowledgeView.block(r.knowledge,'本次只读检查依据')}
          <ol>${r.steps.map(s=>`<li>${esc(s.name)}<small>${s.checks.map(esc).join('<br>')}</small></li>`).join('')}</ol>
          <p>仅验证以上步骤。若有遗漏，请先改写用例。执行后会核对原钱包和余额，并在本机保存步骤截图。</p>
          ${workButton('确认步骤并试跑','start','',true)}`;
      }
      preview.insertAdjacentHTML('beforeend',referenceView.block(r));
      show();
    }catch(e){if(v===version&&root.isConnected)preview.innerHTML=workNote(e.message,true);}
    finally{if(v===version&&root.isConnected)$('#checkAI').disabled=!w||!!live;}
  }
  async function monitor(job){
    live=job;
    input.disabled=level.disabled=$('#checkAI').disabled=true;
    preview.innerHTML=workRecord(job);
    if(job.status==='running'){
      setTimeout(async()=>{
        if(!root.isConnected)return;
        try{await monitor(await api('/api/ai/job?id='+encodeURIComponent(job.id)));}
        catch(e){if(root.isConnected)preview.innerHTML=workNote('进度读取失败，请刷新确认。任务不会自动重试。',true)+workButton('刷新','reload');}
      },1200);
    }else{
      live=null;input.disabled=level.disabled=false;$('#checkAI').disabled=!w;
      const next=await api('/api/studio');
      st.jobs=next.jobs;historyRows();
      if(job.candidate){
        await navigateTo({tab:'studio'},'refresh');
        const panel=$('#workPreview');
        if(panel)panel.innerHTML=workRecord(job);
      }
    }
  }
  root.onclick=async e=>{
    const btn=e.target.closest('[data-work]');if(!btn)return;
    const {work,id}=btn.dataset;
    if(work==='report')return showReport(id);
    if(work==='reload')return refreshView();
    if(live||!w)return;
    if(work==='example'){input.value=examples[id][1];change();input.focus();}
    if(work==='adjust'){change();input.focus();}
    if(work==='check')await check();
    if(work==='candidate'||work==='again'){
      const c=work==='candidate'?st.candidates[id]:st.jobs.find(j=>j.id===id);
      prepare(c);await check(c);
    }
    if(work==='share'){workDraft.share=st.candidates[id];return switchTab('team');}
    if(work==='start'&&plan){
      btn.disabled=true;const ticket=plan.ticket;plan=null;
      live=true;
      try{await monitor(await workPost('ai/run',{ticket,confirm:true}));}
      catch(err){live=null;if(root.isConnected)preview.innerHTML=workNote(err.message,true)+workButton('刷新','reload');}
    }
  };
  function prepare(c){
    input.value='从浙商银行钱包首页检查'+workExplain(st.options,c.recipe)+'，返回首页。';
    level.value=c.recipe.level;change();
  }
  if(live)await monitor(live);
  else if(workDraft.load&&w){
    const source=workDraft.load;workDraft.load=null;prepare(source);await check(source);
  }
}
async function shareTeamReport(btn){
  if(!confirm('共享执行结果、步骤状态、断言类型和耗时？截图、实际值与备注只留在本机。'))return;
  btn.disabled=true;
  try{
    const r=await workPost('team/change',{op:'publish',id:btn.dataset.id});
    btn.nextElementSibling.textContent=r.duplicate?'该报告已共享':'已保存到协作仓库';
  }catch(e){btn.disabled=false;btn.nextElementSibling.textContent=e.message;}
}
