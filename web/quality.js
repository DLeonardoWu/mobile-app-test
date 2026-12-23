// 复核计划是固定清单，业务结论与执行证据随台账更新。
let reviewSnapshot;
async function tabReview(){
  // 连续切换批次时复用同一份数据。手动刷新、从详情或其他页面返回时重新请求。
  if(!reviewSnapshot||refreshRequested||Date.now()-reviewSnapshot.at>15000){
    const data=await Promise.all([
      api('/api/review-plan'),api('/api/coverage'),api('/api/timeline'),api('/api/cases')
    ]);
    reviewSnapshot={at:Date.now(),data};
  }
  const [plan,catalog,days,cases]=reviewSnapshot.data;
  const targets=new Map((catalog?.rows||[]).filter(r=>r.scriptId).map(r=>[r.scriptId,r]));
  const files=new Map(cases.map(c=>[c.id,c]));
  const runs=new Map(days.flatMap(d=>d.runs).map(r=>[r.runId,r]));
  const manual=plan.manual||{};
  const checked=b=>b.ids.filter(id=>manual[id]==='checked').length;
  const reviewed=b=>checked(b)===b.ids.length;
  const next=plan.batches.find(b=>!reviewed(b));
  const current=plan.batches.find(b=>b.id===openRoute.group)||next||plan.batches[0];
  const total=plan.batches.flatMap(b=>b.ids).length;
  const done=plan.batches.reduce((sum,b)=>sum+checked(b),0);
  const pending=current.ids.filter(id=>manual[id]==='followup').length;
  const statuses=[['pending','未登记'],['followup','待跟进'],['checked','已核对']];
  const row=id=>{
    const file=files.get(id),target=targets.get(id),run=runs.get(file?.lastReplay?.runId);
    const title=target?.title||file?.title||'当前工作区缺少脚本';
    const note=plan.followUps[id]||run?.failure||file?.lastReplay?.failure||file?.lastReplay?.blocker;
    const compare=target?`<details class="review-criteria">
      <summary>对照目标步骤与预期</summary>
      <div><b>脚本</b> ${esc(file?.title||'当前工作区缺少脚本')}</div>
      <div><b>目标表第 ${esc(target.line)} 行</b> ${esc(target.feature)}</div>
      <ol>${(target.steps||[]).map(s=>`<li>${esc(s)}</li>`).join('')}</ol>
      <div><b>预期</b> ${esc(target.expected||'未填写')}</div>
      ${target.note?`<div><b>上次核查</b> ${esc(target.note)}</div>`:''}
    </details>`:'';
    return `<tr>
      <td>${file?`<button class="text-action mono" data-review-case="${esc(id)}">${esc(id)}</button>`:esc(id)}
        <div>${esc(title)}</div>${note?`<div class="review-note">${esc(note)}</div>`:''}${compare}</td>
      <td data-col="业务验收">${esc(target?.status||'独立脚本')}</td>
      <td data-col="最近回放">${run?badge(run.result):'暂无记录'}</td>
      <td data-col="截图附件">${run?`<span class="shot-tag ${run.evidence==='complete'?'has-shots':'shot-warning'}">${imageLabel(run)}</span>`:'—'}</td>
      <td data-col="原始证据">${run?`<button class="chip" data-review-run="${esc(run.runId)}">查看报告</button>`:'—'}</td>
      <td data-col="人工核对"><select class="mini" data-mark="${esc(id)}" aria-label="${esc(id)} 人工核对" ${plan.canWrite?'':'disabled'}>
        ${statuses.map(([value,label])=>`<option value="${value}" ${value===(manual[id]||'pending')?'selected':''}>${label}</option>`).join('')}
      </select></td>
    </tr>`;
  };
  main.innerHTML=hero('脚本复核','已看过证据并确认结论，包括已反馈的缺陷，选“已核对”。还需补证或判定原因，选“待跟进”。本机自动保存，可撤回。人工登记不改变回放结果和业务验收。')+
    `<div class="card review-summary"><div><strong>${done} / ${total}</strong> 条已登记人工核对
      <div class="bar"><i style="width:${100*done/total}%"></i></div></div>
      <div>${plan.batches.filter(reviewed).length} / ${plan.batches.length} 批已完成人工核对
        <div class="hint">基线 ${esc(plan.baseline)} · 真机核查和脚本回放单独统计</div></div>
      ${next?`<button class="primary" id="reviewNext">定位待复核批次 ${esc(next.id)} ${icon('right',15)}</button>`:''}</div>
    <section class="card">
      <div class="toolbar"><label for="reviewGroup"><strong>复核批次</strong></label>
        <select id="reviewGroup" class="mini">${plan.batches.map(b=>`<option value="${b.id}" ${current===b?'selected':''}>${b.id} · ${esc(b.title)}（${checked(b)}/${b.ids.length}）${reviewed(b)?' 已核对':''}</option>`).join('')}</select>
        <button class="chip" id="reviewPrev" ${current===plan.batches[0]?'disabled':''}>上一批</button>
        <button class="chip" id="reviewAfter" ${current===plan.batches.at(-1)?'disabled':''}>下一批</button>
        <input type="search" class="search" id="reviewFind" aria-label="跨批搜索" placeholder="全批次搜索编号或标题，例如 095"></div>
      <div class="review-goal">${esc(current.goal)}</div>
      <div id="reviewMarks" class="hint" role="status">${current.id} · ${plan.deviceChecked?.includes(current.id)?'已有 '+current.ids.length+' 条真机核查记录 · ':''}人工已核对 ${checked(current)} 条 · 待跟进 ${pending} 条 · 未登记 ${current.ids.length-checked(current)-pending} 条${plan.canWrite?'':' · 只读'}</div>
      <div id="reviewMatches"></div>
      <table class="review-table"><thead><tr><th>脚本与核对要点</th><th>业务验收</th><th>最近回放</th><th>截图附件</th><th>原始证据</th><th>人工核对</th></tr></thead>
        <tbody>${current.ids.map(row).join('')}</tbody></table>
    </section>`;
  const jump=group=>navigateTo({tab:'review',group});
  $('#reviewGroup').onchange=e=>jump(e.target.value);
  $('#reviewPrev').onclick=()=>jump(plan.batches[plan.batches.indexOf(current)-1].id);
  $('#reviewAfter').onclick=()=>jump(plan.batches[plan.batches.indexOf(current)+1].id);
  if(next)$('#reviewNext').onclick=()=>jump(next.id);
  $('.review-table').onchange=async e=>{
    const select=e.target,id=select.dataset.mark;
    if(!id||!plan.canWrite)return;
    const previous=manual[id]||'pending',view=currentView;
    const inputs=mainEl.querySelectorAll('[data-mark]');
    inputs.forEach(el=>el.disabled=true);
    try{
      const res=await fetch('/api/review-mark',{method:'POST',headers:{'Content-Type':'application/json','X-Mtest':'studio'},
        body:JSON.stringify({baseline:plan.baseline,id,status:select.value,previous})});
      const saved=await res.json();
      if(!res.ok)throw Error(saved.error||'保存失败');
      if(view!==currentView){reviewSnapshot=null;return;}
      reviewSnapshot.data[0]=saved;
      reviewSnapshot.at=Date.now();
      await navigateTo({tab:'review',group:current.id,scroll:$('.pane-body').scrollTop},'replace');
      const updated=$('[data-mark="'+id+'"]');
      updated?.focus({preventScroll:true});
      if(updated)$('#reviewMarks').textContent+=' · 已保存 '+id;
    }catch(err){
      select.value=previous;
      if(view===currentView)$('#reviewMarks').textContent=err.message;
    }finally{inputs.forEach(el=>el.disabled=false);}
  };
  $('#reviewFind').oninput=e=>{
    const q=e.target.value.trim().toLowerCase();
    const matches=plan.batches.flatMap(b=>b.ids.filter(id=>[id,b.id,b.title,targets.get(id)?.title,files.get(id)?.title]
      .some(value=>value?.toLowerCase().includes(q))).map(id=>({id,group:b.id})));
    $('#reviewMatches').innerHTML=q?(matches.map(m=>`<button class="chip" data-review-match="${m.group}">${m.group} · ${esc(m.id)}</button>`).join('')||'无匹配项'):'';
  };
  $('.pane-body').onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    const {reviewMatch,reviewCase,reviewRun}=b.dataset;
    if(reviewMatch)jump(reviewMatch);
    if(reviewCase)showCaseDetail(reviewCase);
    if(reviewRun)showReport(reviewRun,runs.get(reviewRun).caseId);
  };
}

function keyboardTable(checks){
  return `<div class="key-checks">${checks.map(k=>`<div><strong>${esc(k.title)}</strong>
    <span class="badge ${k.missing.length?'b-blocked':'b-pass'}">${k.required-k.missing.length} / ${k.required} 键</span>
    <div class="hint">${k.missing.length?'待校准 '+esc(k.missing.join(' ')):'已登记且坐标在屏幕内'}</div></div>`).join('')}</div>`;
}

function deviceCheckCard(d,i){
  if(d.state!=='device')return `<div class="card">设备 ${i+1} · ${esc(d.model)} · ${d.state==='unauthorized'?'未授权，请在手机上确认 USB 调试':'连接不可用，请检查 USB 连接'}</div>`;
  return `<section class="card"><h3>设备 ${i+1} · ${esc(d.model||'型号未知')}
    <span class="badge ${d.issues.length?'b-blocked':'b-pass'}">${d.issues.length?'待处理 '+d.issues.length+' 项':'基础条件匹配'}</span></h3>
    <div class="device-info">物理 ${esc(d.physical||'未知')}　当前 ${esc(d.screen||'未知')}　Android ${esc(d.android||'未知')}　应用 ${esc(d.version||'未识别')}　${d.registered?'本机已登记':'未匹配登记'}</div>
    ${d.issues.length?`<ul class="device-issues">${d.issues.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>`:''}
    ${d.profile?keyboardTable(d.keyboards):''}
    <div class="hint">${d.profile?'匹配配置 '+esc(d.profile)+'。未试按键盘，执行前仍需核对钱包、余额与用例条件。':'没有匹配的机型、分辨率和应用版本组合，未套用其他机型的键位。'}</div>
    </section>`;
}

function showDeviceCases(box,rows){
  const types=[
    ['navigation','通用导航','使用控件和方向手势，可优先选作换机验证样本。仍需在 SIT 环境逐一检查起始页、账户和断言。'],
    ['audit','业务复核专用','需要已校准的机型和独立业务样本。日期轮、交易记录定位还需逐项复核。'],
    ['sit','SIT 专用','当前限已登记、已校准的测试机。按脚本核对钱包、键盘、图像区域与恢复条件。'],
    ['funds','资金往返','仅限专用设备和成组执行，另需核对测试额度及账务。'],
    ['manual','人工核对','含人工确认步骤，换机无法消除这些依赖。'],
    ['other','其他脚本','含未开通面板回归、需补流程或预检未通过的脚本。点击编号查看具体条件。']
  ];
  box.innerHTML=`<h3>换机验证清单 <span class="sub">${rows.length} 个工程脚本</span></h3>
    <div class="hint">按当前执行路径分组。数量仅表示脚本范围，尚需新机实测。点击编号查看脚本，不会直接执行。</div>
    <div class="toolbar"><div id="deviceModes" class="device-modes"></div>
    <input id="deviceFind" type="search" class="search" aria-label="搜索换机清单" placeholder="跨组搜索编号或名称"></div>
    <div id="deviceList"></div>`;
  let mode=types.some(t=>t[0]===openRoute.deviceFilter?.mode)?openRoute.deviceFilter.mode:'navigation';
  const find=box.querySelector('#deviceFind'),list=box.querySelector('#deviceList'),modes=box.querySelector('#deviceModes');
  find.value=openRoute.deviceFilter?.query||'';
  function draw(){
    openRoute.deviceFilter={mode,query:find.value};
    const q=find.value.trim().toLowerCase();
    const matches=rows.filter(r=>!q||[r.id,r.title].some(v=>v.toLowerCase().includes(q)));
    const groups=types.map(([id,title,help])=>({id,title,help,items:matches.filter(r=>r.mode===id)}));
    modes.innerHTML=groups.map(g=>`<button class="chip ${!q&&mode===g.id?'on':''}" aria-pressed="${!q&&mode===g.id}" data-device-mode="${g.id}">${g.title} ${g.items.length}</button>`).join('');
    list.innerHTML=groups.filter(g=>q?g.items.length:g.id===mode).map(g=>
      `<div class="review-goal"><strong>${g.title}</strong>　${g.help}</div>`+
      `<div class="device-scripts">${g.items.map(r=>`<button class="text-action" data-device-case="${esc(r.id)}"><b>${esc(r.id)}</b><span>${esc(r.title)}</span></button>`).join('')||'此组暂无脚本'}</div>`
    ).join('')||'没有匹配的脚本';
  }
  find.oninput=draw;
  box.onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.deviceMode){mode=b.dataset.deviceMode;find.value='';draw();}
    if(b.dataset.deviceCase)showCaseDetail(b.dataset.deviceCase);
  };
  draw();
}

async function tabDevices(){
  const data=await api('/api/device-profiles'),base=data.baseline,cal=data.calibration;
  main.innerHTML=hero('设备适配','只读检查 ADB 连接、设备登记、应用版本与键位表。检测不会启动应用、切换账号或执行测试。')+
    `<section class="card probe-box"><div><h3>连接安卓测试机</h3>
    <div class="hint">接入 USB 并授权调试后点击检测。可核对多台手机，回归时只连接一台。</div></div>
    <button id="detectDevices" class="primary">${icon('search',16)} 检测已连接设备</button></section>
    <div id="probeResult" role="status" aria-live="polite"></div>
    <section class="card"><h3>当前 SIT 执行配置 <span class="badge b-blue">已核实设备 ${data.profiles.length} 台</span></h3>
      <div class="device-info">vivo ${esc(base.model)}　${esc(base.screen)}　数字人民币 ${esc(base.version)}</div>
      ${cal?`<div class="review-goal" id="calibrationInfo">${esc(cal.id)} · ${cal.issues.length?esc(cal.issues.join('、')):'配置检查通过'}<br>
        ${cal.points} 个固定点位 · ${cal.digits} 个限额数字键 · ${cal.recipientDigits} 个收款人数字键 · ${cal.regions} 个图像区域 · 开户提示识别 · 免密与限额滑杆 · 卡片排序
        <br>日期轮${cal.calendar?'已配置':'待校准'} · 资金键盘${cal.funds?'已配置':'待校准'} · 业务复核和资金往返仍限原测试机</div>`:''}
      ${keyboardTable(data.keyboards)}
      <div class="hint">换机后请先核对设备登记与应用版本，再校准登录、支付和金额键盘，最后验证滑动、日期选择和图像识别区域。</div>
    </section><section class="card" id="deviceCases">正在读取换机验证清单…</section>`;
  const button=$('#detectDevices'),result=$('#probeResult');
  button.onclick=async()=>{
    if(button.disabled)return;
    button.disabled=true;
    result.innerHTML='<div class="card">正在读取设备信息…</div>';
    try{
      const scan=await api('/api/device-probe');
      if(scan.error)throw Error(scan.error);
      result.innerHTML=scan.devices.map(deviceCheckCard).join('')||'<div class="card">未发现设备。请检查数据线、USB 调试授权和 ADB。</div>';
    }catch(e){if(e.name!=='AbortError')result.textContent=e.message;}
    finally{button.disabled=false;}
  };
  const box=$('#deviceCases');
  try{showDeviceCases(box,await api('/api/device-cases'));}
  catch(e){if(e.name!=='AbortError')box.textContent='清单读取失败，仍可检测设备。'+e.message;}
}
