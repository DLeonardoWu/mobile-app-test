// 复核计划是固定清单，业务结论与执行证据随台账更新。
function reviewControl(script){
  if(!script)return '<span class="hint">未关联脚本</span>';
  if(script.fundGroup)return '<button class="chip" onclick="switchTab(\'batch\')">资金往返组</button>';
  if(singleEligible(script)){
    const scope=script.id==='CASE-121-C2C'?'仅验证付款前提示':script.id==='SMOKE-NAV'?'需无钱包首页':script.id==='SMOKE-SETTINGS'?'需已有钱包首页':newAccountRun(script.id)?'将创建新账号':liveAction(script.id)||'';
    return runControl(script,true,true)+(scope?`<div class="review-limit">${esc(scope)}</div>`:'');
  }
  const reason=script.replayErrors?.[0]||(script.manualChecks?'有人工步骤':!script.sedimented?'未生成流程':'未开放单条执行');
  const locked=liveAction(script.id)&&reason.startsWith('本轮已核账');
  const settled=script.id.startsWith('CASE-3')?'已错密一次，需另备钱包':
    Object.hasOwn(boundaryAmount,script.id)||Object.hasOwn(bankAction,script.id)||packetIds.includes(script.id)?'本轮已核账':'本轮付款已核账';
  return `<button class="run-one" disabled title="${esc(reason)}">一键复测</button><div class="review-limit">${esc(locked?settled:reason)}</div>`;
}
function proofLabel(proof,run){
  if(!run)return '<span class="hint">未独立执行</span>';
  if(!proof)return '<span class="hint">待核对版本</span>';
  const detail=[[proof.missing,'缺图'],[proof.fallback,'同一步替代'],[proof.invalid,'失效'],[proof.same,'同图待核'],[proof.unmatched,'未匹配']].filter(([v])=>v.length).map(([v,t])=>t+' '+v.length);
  if(proof.fallback.length)detail.unshift('附件 '+(proof.original.length+proof.fallback.length)+'/'+proof.total);
  return `<span class="shot-tag ${proof.complete?'has-shots':'shot-warning'}">原图 ${proof.original.length}/${proof.total}</span>
    <div class="review-limit">${detail.join(' · ')||(proof.complete?'独立通过':'执行未通过')}</div>`;
}
async function tabReview(){
  const {plan,catalog,rows:cases,extras,proofs}=await api('/api/review-board?group='+encodeURIComponent(openRoute.group||''));
  const targets=new Map((catalog?.rows||[]).filter(r=>r.scriptId).map(r=>[r.scriptId,r]));
  const files=new Map(cases.map(c=>[c.id,c]));
  const runs=new Map(extras.map(r=>[r.runId,r]));
  for(const c of cases)if(c.lastReplay)runs.set(c.lastReplay.runId,{...c.lastReplay,caseId:c.id,source:'replay'});
  const manual=plan.manual||{};
  const checked=b=>b.ids.filter(id=>manual[id]==='checked').length;
  const reviewed=b=>checked(b)===b.ids.length;
  const groups=plan.groups||plan.batches;
  const next=groups.find(b=>/^B\d{2}$/.test(b.id)&&!reviewed(b));
  const section=groups.filter(b=>['B04','B05','B06','B07'].includes(b.id));
  const joint={id:'B04-B07',title:'联合核对',ids:section.flatMap(b=>b.ids),
    goal:'同一脚本的旧编号和现行编号合并计数。只核对该脚本的单次执行，手工补核单列。'};
  const current=openRoute.group===joint.id?joint:groups.find(b=>b.id===openRoute.group)||next||plan.batches[0];
  const prev=groups[groups.indexOf(current===joint?section[0]:current)-1];
  const after=groups[groups.indexOf(current===joint?section.at(-1):current)+1];
  const total=groups.flatMap(b=>b.ids).length;
  const done=groups.reduce((sum,b)=>sum+checked(b),0);
  const pending=current.ids.filter(id=>manual[id]==='followup').length;
  const statuses=[['pending','未登记'],['followup','待跟进'],['checked','已核对']];
  const sourceFor=id=>plan.reviewEvidence?.[id]?.caseId||id;
  const evidenceFor=id=>{
    const source=sourceFor(id),recent=runs.get(files.get(source)?.lastReplay?.runId);
    return recent?.caseId===source&&recent.source==='replay'?recent:null;
  };
  const summary=()=>{
    const unique=[...new Set(current.ids.map(sourceFor))];
    const n=unique.filter(k=>proofs[k]?.complete&&proofs[k].runId===files.get(k)?.lastReplay?.runId).length;
    const ready=unique.filter(k=>files.has(k)&&singleEligible(files.get(k))).length;
    const accepted=unique.filter(k=>targets.get(k)?.status==='通过').length;
    const transfers=unique.filter(k=>Object.hasOwn(smallPayAmount,k)||Object.hasOwn(boundaryAmount,k)||Object.hasOwn(bankAction,k)||packetIds.includes(k));
    const settled=transfers.filter(k=>targets.get(k)?.stage==='本轮已核账'||files.get(k)?.businessToken?.includes('@')).length;
    const scope=current.id==='B08'?
      ' · 付钱码 POS 消费 '+transfers.length+' 条 · 资金核对 '+settled+'/'+transfers.length+' · 逐笔核对验密方式和设置恢复。':
      ['B09','B10','B11','B12','B13','B14'].includes(current.id)?
      ' · 目标验收通过 '+accepted+' 条'+(transfers.length?' · 资金核对 '+settled+'/'+transfers.length:'')+
        (current.id==='B09'?'（含超限拦截，详情见各行）':current.id==='B10'?' · 资金核对含支付失败后的钱包核查，实际扣款卡以银行凭证为准。':
          current.id==='B11'?' · 反馈提交与返回原钱包分别核对。':current.id==='B12'?' · 转账、收钱码和到账播报分开核验。':
          current.id==='B13'?' · 分开记录发放、领取和退款。':' · 核对本人实名钱包查询和停用流程。生活缴费已移至 temp，数字身份暂跳。'):'';
    return `当前 ${unique.length} 个不同脚本 · 静态预检可单条执行 ${ready} 个 · 最近独立执行通过且原图齐全 ${n} 个`+scope;
  };
  const row=id=>{
    const file=files.get(id),ref=plan.reviewEvidence?.[id];
    const source=ref?.caseId||id;
    const target=targets.get(source),run=evidenceFor(id),pinned=runs.get(ref?.runId);
    const related=runs.get(ref?.supplement)||pinned;
    const supplement=related?.caseId===source&&related.source==='manual'&&(!run||run.runId===ref?.runId||related.time>=run.time)?related:null;
    const proof=run&&proofs[source]?.runId===run.runId?proofs[source]:null;
    const kind=source!==id?'现行脚本':'';
    const batch=current===joint?section.find(b=>b.ids.includes(id)).id+' · ':'';
    const script=files.get(source);
    const scriptLink=key=>files.has(key)?`<button class="text-action mono" data-review-case="${esc(key)}">${esc(key)}</button>`:esc(key);
    const title=target?`<strong class="review-target">${esc(reportText.targetTitle(target))}</strong>
      <div class="review-script">执行脚本 ${scriptLink(source)} · ${esc(script?.title||target.script||'当前工作区缺少脚本')}</div>`
      :`${source!==id?esc(id)+' · 关联脚本 ':''}${scriptLink(source)}<div>${esc(script?.title||'当前工作区缺少脚本')}</div>`;
    const verdict=target?.status||(run?.result==='pass'&&proof?.complete?'脚本达标':run?.result==='pass'?'待核图':supplement?'仅现场核对':'待核对');
    const note=target?.queue?'':target?.note||plan.followUps[id]||run?.failure||run?.blocker;
    const stopped=run&&run.runId===ref?.runId&&ref.stop&&run.result!=='pass';
    const stamp=run?'<div class="review-limit" title="'+esc(run.runId)+'">'+(target?.queue?'历史报告 · ':'')+esc(fmtTime(run.time).slice(5,16))+'</div>':'';
    const interrupted=stopped?'<div class="review-limit">'+esc(ref.stop)+' · 自动报告'+(run.result==='fail'?'失败':'阻塞')+'</div>':'';
    const result=target?.queue?'暂不执行'+stamp+interrupted:
      !run?'无自动记录':badge(stopped?'blocked':run.result)+interrupted+stamp;
    const checkedSteps=supplement?.result==='pass'&&supplement.steps>0?' · '+supplement.steps+' 步通过':'';
    const earlier=run&&run.runId===ref?.runId?(ref.earlier||[]).map(({runId,label})=>{
      const part=runs.get(runId);
      if(part?.caseId!==source||part.source!=='manual')return '';
      return `<div class="review-extra"><a href="#reports/report/${encodeURIComponent(runId)}/${encodeURIComponent(source)}">${esc(label)}</a> · ${badge(part.result)}</div>`;
    }).join(''):'';
    const extra=earlier+(supplement?`<div class="review-extra"><a href="#reports/report/${encodeURIComponent(supplement.runId)}/${encodeURIComponent(source)}">查看现场补核${esc(checkedSteps)}</a> · ${supplement.result==='fail'?badge('fail')+' · ':''}${esc(fmtTime(supplement.time).slice(5,16))} · 不计独立执行</div>`:'');
    const audit=target?.audit;
    const partialPass=target?.status==='通过'&&audit?.steps.some(v=>/未覆盖|部分对应|未独立自动验收/.test(v));
    const scope=target?.queue?`<div class="review-scope">${esc(target.preflight)}</div>`:audit?`<div class="review-scope"><b>${esc(audit.scope)}</b> ${partialPass?'台账已通过，当前脚本仍需补全。':''}${esc(audit.gap)}</div>`:'';
    const compare=target?`<details class="review-criteria">
      <summary>对照目标步骤与预期</summary>
      ${target.ruleId?`<a href="#assets/${encodeURIComponent(target.ruleId)}">查看业务规则与已知问题 ↗</a>`:''}
      ${reportText.criteria(target).map(([key,value])=>`<div><b>${esc(key)}</b> ${esc(value)}</div>`).join('')}
      ${source!==id?`<div><b>旧脚本（未用于本次验收）</b> ${scriptLink(id)} · ${esc(file?.title||'当前工作区缺少脚本')}</div>`:''}
      <ol>${(target.steps||[]).map(s=>`<li>${esc(s)}</li>`).join('')}</ol>
      ${audit?`<div class="review-map"><b>当前脚本与原表步骤对照</b>（静态范围，不代表当次执行）<br>${audit.steps.map((ref,i)=>`<span>原表 ${i+1} · ${esc(ref)}</span>`).join('')}</div>`:''}
      ${target.note?`<div><b>上次核查</b> ${esc(target.note)}</div>`:''}
    </details>`:'';
    return `<tr>
      <td>${batch}${title}${target?.sourceConflict&&!target.criterion?`<div class="review-scope"><b>原表差异</b> ${esc(target.sourceConflict)}</div>`:''}${target?.criterion?`<div class="review-scope"><b>当前验收口径</b> ${esc(target.criterion)}</div>`:""}${scope}${note?`<div class="review-note">${esc(note)}</div>`:''}${extra}${compare}</td>
      <td data-col="业务验收">${esc(verdict)}</td>
      <td data-col="本次执行">${kind?`<div class="sub">${esc(kind)}</div>`:''}${result}</td>
      <td data-col="截图附件">${proofLabel(proof,run)}</td>
      <td data-col="原始证据" class="review-actions">${target?.queue?'<span class="hint">暂不执行</span>':reviewControl(script)}${run?`<button class="chip" data-review-run="${esc(run.runId)}">${target?.queue?'查看历史报告':'查看报告'}</button>`:''}</td>
      <td data-col="人工核对"><select class="mini" data-mark="${esc(id)}" aria-label="${esc(id)} 人工核对" ${plan.canWrite?'':'disabled'}>
        ${statuses.map(([value,label])=>`<option value="${value}" ${value===(manual[id]||'pending')?'selected':''}>${label}</option>`).join('')}
      </select></td>
    </tr>`;
  };
  main.innerHTML=hero('脚本复核','已看过证据并确认结论，包括已反馈的缺陷，选“已核对”。还需补证或判定原因，选“待跟进”。本机自动保存，可撤回。点击「一键复测」执行本行脚本。台账可含人工核对，独立执行只看最近一次自动报告，全程原图按当前脚本总步数计算。')+
    `<div class="card review-summary"><div><strong>${done} / ${total}</strong> 条已登记人工核对
      <div class="bar"><i style="width:${100*done/total}%"></i></div></div>
      <div>${groups.filter(b=>/^B\d{2}$/.test(b.id)&&reviewed(b)).length} / ${plan.batches.length} 批已完成人工核对
        <div class="hint">基线 ${esc(plan.baseline)} · 121 合并计数，暂存和暂跳单独分组</div></div>
      ${next?`<button class="primary" id="reviewNext">定位待复核批次 ${esc(next.id)} ${icon('right',15)}</button>`:''}</div>
    <section class="card">
      <div class="toolbar"><label for="reviewGroup"><strong>复核批次</strong></label>
        <select id="reviewGroup" class="mini">${[joint,...groups].map(b=>`<option value="${b.id}" ${current===b?'selected':''}>${b===joint?'B04–B07':b.id} · ${esc(b.title)}（${checked(b)}/${b.ids.length}）${reviewed(b)?' 已核对':''}</option>`).join('')}</select>
        <button class="chip" id="reviewPrev" ${!prev?'disabled':''}>上一批</button>
        <button class="chip" id="reviewAfter" ${!after?'disabled':''}>下一批</button>
        <input type="search" class="search" id="reviewFind" aria-label="跨批搜索" placeholder="全批次搜索编号或标题，例如 095"></div>
      <div class="review-goal">${esc(current.goal)}</div>
      ${plan.posProbe&&current.id==='B08'?`<p class="review-goal"><strong>付钱码 POS 实测</strong>　每条使用独立订单。019 的等额验密口径待确认。　<a href="#assets/merchant-pos">查看环境和商户 ↗</a>　<a href="#reports/report/${encodeURIComponent(plan.posProbe)}">查看渠道试付报告 ↗</a></p>`:''}
      <p><strong>${summary()}</strong></p>
      <div id="reviewBusy" class="review-goal" role="status" ${activeSingle?'':'hidden'}>当前设备正在执行单条用例，结束后自动恢复复测按钮。请勿重复提交。</div>
      <div id="reviewMarks" class="hint" role="status">${current.id} · ${current===joint?'按清单计数，共用报告不重复计入执行次数 · ':plan.deviceChecked?.includes(current.id)?'已有真机核查记录 · ':''}人工已核对 ${checked(current)} 条 · 待跟进 ${pending} 条 · 未登记 ${current.ids.length-checked(current)-pending} 条${plan.canWrite?'':' · 只读'}</div>
      <div id="reviewMatches"></div>
      <table class="review-table"><thead><tr><th>业务目标与执行脚本</th><th>业务验收</th><th>最近独立执行</th><th>全程原图</th><th>复测与报告</th><th>人工核对</th></tr></thead>
        <tbody>${current.ids.map(row).join('')}</tbody></table>
    </section>`;
  const jump=group=>navigateTo({tab:'review',group});
  $('#reviewGroup').onchange=e=>jump(e.target.value);
  $('#reviewPrev').onclick=()=>jump(prev.id);
  $('#reviewAfter').onclick=()=>jump(after.id);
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
      if(view!==currentView)return;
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
    const matches=groups.flatMap(b=>b.ids.filter(id=>{
      const source=plan.reviewEvidence?.[id]?.caseId||id,target=targets.get(source);
      return [id,b.id,b.title,source,target&&reportText.targetTitle(target),target?.feature,files.get(id)?.title,files.get(source)?.title]
        .some(value=>value?.toLowerCase().includes(q));
    }).map(id=>({id,group:b.id})));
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
