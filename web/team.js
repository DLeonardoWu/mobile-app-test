async function tabTeam(){
  const [b,st]=await Promise.all([api('/api/team'),api('/api/studio')]);
  const {me,offline,lock}=b,w=me.write&&!offline,options=st.options;
  const pending=b.reviews.filter(r=>!r.resolved);
  const describe=spec=>workSpec(options,spec);
  const button=workButton;
  const local=b.recent.filter(item=>!b.reports.some(r=>r.runId===item.runId));
  const role=workRoles[me.role];
  const title=me.shared?'团队 Git 仓库':'本机 Git 仓库';
  const counts=[['tasks','协作任务',b.tasks.length],['reviews','冲突复核',pending.length],['reports','共享报告',b.reports.length]];
  const published=[...b.reports].reverse();
  const available=st.candidates.filter(c=>!c.recipe.label);
  const linkTo=workDraft.share;workDraft.share=null;
  main.innerHTML=`<div class="work" id="team">
    <div class="work-head"><div>${hero('多人协作',me.name+' · '+role+'　 /　 '+title+' · '+(b.head?b.head.slice(0,9):'尚无提交'))}</div>
    <div class="work-flex"><span class="work-tag ${offline||!me.shared?'off':''}">${offline?'离线快照':me.shared?'已同步':'仅本机'}</span>${button('重新同步','sync')}</div></div>
    ${offline?workNote('无法同步，当前为本机缓存。请核对网络、私库与 Git 权限。恢复连接后再试。',true):''}
    ${!me.shared?`<details class="work-help"><summary>连接团队私库后可与其他成员同步。查看配置方法</summary>
      <p>每位成员在本机启动前设置 MTEST_TEAM_REMOTE（专用私有 Git 地址）、MTEST_MEMBER（唯一别名）、MTEST_TEAM_ROLE（角色），然后重启面板。共享分支为 mtest-team。本机试用数据不会自动上传。</p></details>`:''}
    ${lock?workNote(lock.by+' 正在占用团队 SIT 设备与账号 · '+fmtTime(lock.at),true)+(me.role==='admin'&&w?button('核实后释放','unlock',lock.token):''):''}
    <div role="status" id="teamMessage"></div>
    <div class="work-switch">${counts.map(([id,label,n])=>`<button data-work="panel" data-id="${id}">${label} <span class="work-count">${n}</span></button>`).join('')}</div>
    <div data-panel="tasks" class="work-grid team-grid">
      <section class="card"><h3>任务与测试数据</h3>
      ${b.tasks.map((t,i)=>{
        const v=t.versions.at(-1),mine=t.owner===me.name;
        const reports=published.filter(x=>x.caseId===v.caseId);
        return `<div class="team-item"><div class="work-flex"><code>${esc(t.key)} · v${esc(v.rev)}</code>
          <small class="push">${t.owner?esc(t.owner)+' 已领取':'待领取'}</small></div>
          ${describe(v.spec)}<small>${esc(v.by)} 更新于 ${fmtTime(v.at)} · 同一计划有 ${reports.length} 份报告</small>
          <div class="work-flex">${w?(!t.owner?button('领取','claim',i,true):mine||me.role==='admin'?button('归还','release',i):'')+
            (mine&&!lock?button('核对并试跑','load',i,true):'')+button('编辑','edit',i):''}</div>
          <details><summary>版本记录</summary>${[...t.versions].reverse().map(x=>`<div class="work-row"><div>${describe(x.spec)}<small>v${esc(x.rev)} · ${esc(x.by)} · ${fmtTime(x.at)} · ${esc(x.caseId)}</small></div>
            ${w&&x.rev!==v.rev?button('载入此版','restore',i+'-'+x.rev):''}</div>`).join('')}</details></div>`;
      }).join('')||workEmpty('暂无任务。新建一条检查，团队成员就可以领取和试跑。')}
      </section>
      <section class="card" id="teamEditor"><h3 id="teamFormTitle">新建协作任务</h3>
        <form id="teamForm"><fieldset ${w?'':'disabled'}>
        <label>任务代号<input id="teamKey" placeholder="例如 WALLET-LIST" required maxlength="30"></label>
        ${available.length?`<label>从本机候选导入<select id="teamImport"><option value="">自行选择检查项</option>${available.map((c,i)=>`<option value="${i}">${esc(c.title)}</option>`).join('')}</select></label>`:''}
        <label>测试样本<select id="teamSample"><option value="">任一符合条件的已核实钱包</option>${b.samples.map(x=>`<option value="${esc(x.id)}">${esc(x.id)} · ${esc(x.level)}</option>`).join('')}</select></label>
        <label>钱包等级<select id="teamLevel">${workLevels('不限')}</select></label>
        <div class="work-flex"><b>只读检查</b><small>按勾选顺序，最多三项</small></div>
        <div id="teamGoals">${options.map(o=>`<label><input type="checkbox" value="${esc(o.id)}">${esc(o.title)}</label>`).join('')}</div>
        <p>只共享样本代号、等级和检查计划。成员在各自的本机登记、核实钱包。指定样本时，登录对象必须匹配。</p>
        <div class="work-flex"><button class="primary" id="teamSave">保存到协作仓库</button>${button('重置','reset')}</div>
        </fieldset></form>
      </section></div>
    <section class="card" data-panel="reviews" hidden><h3>版本冲突</h3>
      ${[...pending,...b.reviews.filter(r=>r.resolved).reverse()].map(r=>{
        const t=b.tasks.find(x=>x.key===r.key),v=t.versions[r.target-1],base=t.versions[r.base-1];
        const latest=t.versions.length===r.target;
        return `<div class="team-item">
          <div class="work-flex"><b>${esc(r.key)}</b><small>${esc(r.by)} 提交于 ${fmtTime(r.at)}</small>
          <span class="work-count push">${r.resolved?'已复核':'待复核'}</span></div>
          <p>共同版本　${base?'v'+esc(r.base)+' · '+esc(workExplain(options,base.spec))+' · '+esc(base.spec.level):'同时创建'}</p>
          <div class="work-grid"><div class="team-choice"><small>仓库版本 v${esc(r.target)} · ${esc(v.by)}</small>${describe(v.spec)}</div>
          <div class="team-choice"><small>提交版本 · ${esc(r.by)}</small>${describe(r.proposed)}</div></div>
          ${r.advice?workNote(r.advice.model+' 建议采用'+(r.advice.pick==='current'?'仓库版本':'提交版本')+'。'+r.advice.reason):''}
          ${r.resolved?workNote(r.resolved.by+' 已'+(r.resolved.pick==='current'?'保留仓库版本':'采用提交版本')+' · '+fmtTime(r.resolved.at)):
            `${!latest?workNote('仓库已有更新，请关闭旧评审并根据最新版本重新提交。',true):''}
            <div class="work-flex">${w&&latest?button('模型评审','advise',r.id):''}
            ${w&&me.review?button('保留仓库版本','current',r.id)+(latest?button('采用提交版本','proposed',r.id,true):''):'等待复核人确认'}</div>`}</div>`;
      }).join('')||workEmpty('没有待处理的版本冲突。两人修改同一字段时，双方方案会保留在这里。')}</section>
    <section class="card" data-panel="reports" hidden>
      <h3>共享执行报告</h3>
      <p>共享步骤结果、断言类型、耗时与截图数量。原图、账号信息、实际值和备注保留在执行人的本机。</p>
      ${w?`<div class="work-flex"><select aria-label="本机报告" id="teamReport"><option value="">选择最近未共享的本机报告</option>
        ${local.map(x=>`<option value="${esc(x.runId)}">${esc(x.caseId)} · ${fmtTime(x.time)} · ${esc(RESULT[x.result]?.[1])}</option>`).join('')}</select>${button('共享脱敏报告','publish','',true)}</div>`:''}
      ${published.map(r=>`<details class="team-item"><summary>${badge(r.result)} <b>${esc(r.caseId)}</b>　${fmtTime(r.started)} · ${esc(r.by)} · ${r.steps.length} 步</summary>
        <p>${esc(r.runId)} · ${r.source==='replay'?'自动回放':'人工记录'} · 本机截图 ${r.steps.filter(s=>s.shot).length} 张 · ${esc(r.reason)}</p>
        ${r.steps.map(s=>`<div class="work-row"><b>第 ${esc(s.seq)} 步　${badge(s.status)}</b><span>${s.checks.map(a=>esc(a.fact)+(a.ok?' ✓':' ×')).join(' / ')}　${esc(s.ms)} ms</span></div>`).join('')}
        ${r.checks.map(a=>esc(a.fact)+(a.ok?' ✓':' ×')).join(' / ')}
        </details>`).join('')||workEmpty('尚未共享报告。也可以从本机执行报告详情中发布。')}
    </section></div>`;
  const root=$('#team'),msg=$('#teamMessage'),key=$('#teamKey'),level=$('#teamLevel'),sample=$('#teamSample');
  let base=0,goals=[],busy=false,active='tasks';
  const boxes=[...root.querySelectorAll('#teamGoals input')];
  function message(text,error=false){msg.innerHTML=workNote(text,error);msg.scrollIntoView({block:'nearest'});}
  function panel(id){
    active=id;
    root.querySelectorAll('[data-panel]').forEach(x=>x.hidden=x.dataset.panel!==id);
    root.querySelectorAll('[data-work=panel]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.id===id)));
  }
  panel('tasks');
  sample.onchange=()=>{
    const s=b.samples.find(x=>x.id===sample.value);
    if(s)level.value=s.level;
    level.disabled=!!s;
  };
  function updateBoxes(){
    boxes.forEach(x=>{x.checked=goals.includes(x.value);x.disabled=!x.checked&&goals.length>=3;});
  }
  boxes.forEach(x=>x.onchange=()=>{goals=x.checked?[...goals,x.value]:goals.filter(g=>g!==x.value);updateBoxes();});
  function fill(spec){
    goals=[...spec.goals];updateBoxes();
    sample.value=spec.sample||'';level.value=spec.level;sample.onchange();
    if(spec.sample&&!sample.value){
      const missing=new Option('本机缺少登记样本，请重新选择',spec.sample,true,true);
      missing.disabled=true;sample.add(missing);sample.value=spec.sample;
      message('本机没有对应的已登记样本，请核对后再选。',true);
    }
  }
  function edit(t,v){
    base=t?.versions.length||0;key.readOnly=!!t;key.value=t?.key||'';
    $('#teamFormTitle').textContent=t?'编辑任务 · 基于 v'+base:'新建协作任务';
    if($('#teamImport'))$('#teamImport').value='';
    fill(v?.spec||{goals:[],level:'不限'});
    $('#teamEditor').scrollIntoView({block:'nearest'});
  }
  if($('#teamImport'))$('#teamImport').onchange=e=>{if(e.target.value)fill(available[e.target.value].recipe);};
  if(linkTo){key.value=linkTo.id;fill(linkTo.recipe);message('已载入本机候选，确认测试数据后保存。');}
  async function change(body,button,success){
    if(!w||busy)return;
    busy=true;button.disabled=true;
    const old=button.textContent;
    button.textContent=body.op==='advise'?'模型评审中…':'同步中…';
    try{
      const result=await workPost('team/change',body);
      const next=result.review?'reviews':active;
      await navigateTo({tab:'team'},'refresh');
      if(!$('#teamMessage'))return;
      if(next!=='tasks')$('#team [data-work="panel"][data-id="'+next+'"]').click();
      $('#teamMessage').innerHTML=workNote(result.review?'内容冲突，已保留双方版本。可发起模型评审。':result.merged?'不同字段已合并并生成新版本。':success);
    }catch(e){if(root.isConnected)message(e.message,true);}
    finally{busy=false;button.disabled=false;button.textContent=old;}
  }
  $('#teamForm').onsubmit=e=>{
    e.preventDefault();
    if(!goals.length)return message('请至少选择一个检查项。',true);
    return change({op:'save',key:key.value.trim().toUpperCase(),base,spec:{sample:sample.value,level:level.value,goals,label:''}},$('#teamSave'),'协作任务已保存。');
  };
  root.onclick=async e=>{
    const btn=e.target.closest('[data-work]');if(!btn||busy)return;
    const {work,id}=btn.dataset;
    if(work==='panel')return panel(id);
    if(work==='sync')return refreshView();
    if(!w)return;
    const t=b.tasks[id],v=t?.versions.at(-1);
    if(work==='reset')return edit();
    if(work==='edit')return edit(t,v);
    if(work==='restore'){
      const [i,n]=id.split('-');return edit(b.tasks[i],b.tasks[i].versions[n-1]);
    }
    if(work==='load'){workDraft.load={caseId:v.caseId,recipe:v.spec};return switchTab('studio');}
    if(work==='claim'||work==='release')return change({op:work,key:t.key},btn,work==='claim'?'已领取任务。':'已归还任务。');
    if(work==='unlock'&&confirm('确认所有工作台均已停止，钱包及余额已核实，且没有待恢复动作？'))return change({op:work,id,confirm:true},btn,'已释放团队占用。');
    if(work==='advise')return change({op:work,id},btn,'模型建议已保存，请人工复核。');
    if(['proposed','current'].includes(work)&&confirm('确认此次版本选择？双方原始方案将保留。'))return change({op:'resolve',id,pick:work},btn,'已记录复核结论。');
    if(work==='publish'){
      const run=$('#teamReport').value;
      if(!run)return message('请先选择本机报告。',true);
      return change({op:'publish',id:run},btn,'已共享脱敏报告。');
    }
  };
}
