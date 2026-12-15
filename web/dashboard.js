// 视图只呈现本地 API 的统计；目标、工程脚本和运行记录各有自己的分母。
const icons = {
  overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  coverage:'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-4 0v4h4',
  cases:'M5 5H3v16h13v-2 M8 3h13v14H8z M11 8h7m-7 4h5',
  batch:'M5 4v16l13-8L5 4z M21 5v14',
  assets:'m2 7 10-5 10 5-10 5-10-5z M2 12l10 5 10-5M2 17l10 5 10-5',
  data:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
  reports:'M5 2h9l5 5v15H5z M14 2v6h5 M9 17v-3m3 3V9m3 8v-5',
  arrow:'M5 12h14m-6-6 6 6-6 6',
  right:'m9 6 6 6-6 6', refresh:'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0 M16 16l5 5',
  play:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M10 8.5l5.5 3.5-5.5 3.5z',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2',
  check:'M21 12a9 9 0 1 1-9-9c2 0 3 .3 4 1 M8 11l4 4 9-10',
  alert:'M12 3 2 20h20L12 3z M12 9v4m0 3v.2',
  calendar:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18',
  monitor:'M2 4h20v13H2z M8 21h8m-4-4v4'
};
function icon(name,size=18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}
const results = [['pass','通过'],['fail','失败'],['blocked','阻塞'],['notRun','未执行']];
function goCases(scope='all',query='') {
  return navigateTo({tab:'cases'},'push',()=>{
    caseScope=scope; caseQ=query; caseApp=''; LS.cases.page=1;
  });
}
function goTargets(filters={}) {
  return navigateTo({tab:'coverage'},'push',()=>{
    for (const key of Object.keys(targetFilters)) delete targetFilters[key];
    Object.assign(targetFilters,filters);
    LS.coverage.page=1;
  });
}
function goReports(day='',result='') {
  return navigateTo({tab:'reports'},'push',()=>{
    tlDay=day; tlResult=result; tlQuery=''; LS.timeline.page=1;
  });
}

function kpi(label,num,caption,glyph,color,action,id='') {
  return `<button ${id?'id="'+id+'"':''} class="metric tone-${color}" onclick="${action}">
    <span>${label}</span><i>${icon(glyph,19)}</i>
    <strong>${num}</strong><small>${caption}</small>${icon('right',15)}</button>`;
}
function resultRing(s) {
  const counts=results.map(([key])=>s[key]);
  const inProgress=Math.max(0,s.cases-counts.reduce((a,b)=>a+b,0));
  const rows=inProgress?[...results,['running','其他']]:results;
  let start=0;
  const arcs=rows.map(([key])=>{
    const count=s[key]??inProgress;
    const end=start+100*count/(s.cases||1);
    const arc=`var(--${key}) ${start}% ${end}%`;
    start=end;
    return arc;
  });
  const parts=rows.map(([key,label])=>`<button onclick="goCases('${key}')" class="result-line">
    <i class="dot" style="background:var(--${key})"></i>${label}<b>${s[key]??inProgress}</b>${icon('right',14)}</button>`);
  return `<section class="card result-card"><h3>工程用例分布<span class="sub">按最近结果</span></h3>
    <div class="ring-layout"><button class="ring" onclick="goCases()" aria-label="全部 ${s.cases} 个工程用例" style="background:${s.cases?'conic-gradient('+arcs+')':'var(--notRun)'}"><span><strong>${s.cases}</strong>工程用例</span></button>
    <div class="result-legend">${parts.join('')}</div></div></section>`;
}

let trendPeriod=7;
function drawTrend(timeline,day) {
  const root=$('#executionTrend');
  if(!root) return;
  const byDate=new Map(timeline.map(d=>[d.date,d.runs]));
  const end=Date.parse(day+'T00:00:00Z');
  const days=Array.from({length:trendPeriod},(_,i)=>{
    const date=new Date(end-(trendPeriod-i-1)*86400000).toISOString().slice(0,10);
    const runs=byDate.get(date)||[];
    const group = {pass:0, fail:0, blocked:0, running:0};
    for(const r of runs) group[Object.hasOwn(group,r.result)?r.result:'running']++;
    return {date,group,total:runs.length};
  });
  const max=Math.max(1,...days.map(d=>d.total));
  const step=Math.max(1,Math.ceil(max/4/(max>24?5:1)))*(max>24?5:1);
  const top=step*4;
  const tick=[4,3,2,1,0].map(i=>`<div class="tick"><span>${step*i}</span></div>`).join('');
  const columns=days.map(({date,group,total},i)=>{
    const label=`${date} · ${total} 次 · 通过 ${group.pass} · 失败 ${group.fail} · 阻塞 ${group.blocked}`;
    const bar=Object.entries(group).map(([k,v])=>v?`<i style="height:${v/top*100}%;background:var(--${k})"></i>`:'').join('');
    return `<button class="day-col" ${total?'':'disabled'} title="${label}" aria-label="${label}" data-day="${date}">
      <span class="day-volume">${total||''}</span>${bar}<span class="day-label ${i%2===0?'even':''}">${date.slice(5).replace('-','/')}</span></button>`;
  }).join('');
  root.innerHTML=`<h3>执行趋势<span class="sub">共 ${days.reduce((a,b)=>a+b.total,0)} 次</span>
    <span class="seg push">${[7,14].map(n=>`<button class="${n===trendPeriod?'on':''}" aria-pressed="${n===trendPeriod}" data-days="${n}">近 ${n} 天</button>`).join('')}</span></h3>
    <div class="legend">${[...results.slice(0,3),...(days.some(d=>d.group.running)?[['running','其他']]:[])].map(([k,t])=>`<span><i class="dot" style="background:var(--${k})"></i>${t}</span>`).join('')}</div>
    <div class="plot"><div class="ticks">${tick}</div><div class="columns period-${trendPeriod}">${columns}</div></div>`;
  root.onclick=e=>{
    const btn=e.target.closest('button');
    if(btn?.dataset.days){trendPeriod=Number(btn.dataset.days);drawTrend(timeline,day);}
    if(btn?.dataset.day) goReports(btn.dataset.day);
  };
}
function progressBlock(d) {
  if(!d) return '<section class="card">尚未导入目标用例目录。</section>';
  const ratio=d.inScope?100*d.scopedAuthored/d.inScope:0;
  const latest=d.latest;
  return `<section class="card target-progress"><div class="progress-main">
    <h3>目标用例进度<span class="sub">共 ${d.total} 条 · 已暂跳 ${d.counts['暂跳']} 条</span><button class="text-action push" onclick="goTargets()">查看全部 ${icon('arrow',15)}</button></h3>
    <div class="progress-title"><b>${d.scopedAuthored}</b><span> / ${d.inScope} 已编写</span><strong>${ratio.toFixed(1)}%</strong></div>
    <div class="bar"><i style="width:${ratio}%"></i></div>
    <div class="key-links"><button onclick="goTargets({covStage:'预检通过'})">预检通过 <b>${d.ready}</b></button>
      <button onclick="goTargets({covStage:'需人工核对'})">人工核对 <b>${d.rows.filter(r=>r.stage==='需人工核对').length}</b></button>
      <button onclick="goTargets({covPending:true})">未编写 <b>${d.inScope-d.scopedAuthored}</b></button></div></div>
    ${latest?`<button class="latest" id="roundCard" onclick="goTargets({covLatest:true})">
      <span>第 ${latest.round} 批核查 ${icon('arrow',16)}</span>
      <b>${latest.total} <small>条</small></b>
      <span>${Object.entries(latest.counts).filter(([,v])=>v).map(([k,v])=>esc(k)+' '+v).join(' · ')}</span>
      <small>${esc(d.date)}</small></button>`:''}</section>`;
}

async function tabOverview() {
  loading();
  const view=currentView;
  const [panel,targets,timeline]=await Promise.allSettled(['/api/overview','/api/coverage','/api/timeline'].map(api));
  if(view!==currentView) return;
  if(panel.status==='rejected') throw panel.reason;
  const o=panel.value, s=o.summary, t=o.today;
  const date=t?.date||new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Hong_Kong'});
  const target=targets.status==='fulfilled'?progressBlock(targets.value):'<div class="card">目标用例加载失败，请刷新重试。</div>';
  const empty='<div class="empty">暂无记录</div>';
  const recent=o.recent.map(r=>`<button class="feed-row" data-record="${esc(r.runId)}" data-case="${esc(r.caseId)}">
    ${badge(r.result)}<span><b>${esc(r.name)}</b><small>${esc(r.caseId)}</small></span><time>${esc(fmtTime(r.time).slice(5,16))}</time>${icon('right',14)}</button>`).join('');
  const problems=o.blockers.slice(0,6).map(r=>`<button class="feed-row" data-case="${esc(r.caseId)}">
    ${badge(r.result)}<span><b>${esc(r.title)}</b><small>${esc(r.reason||r.caseId)}</small></span>${icon('right',14)}</button>`).join('');
  const a=o.anchorHealth, data=o.dataHealth;
  const groups=(o.bySource||[]).map(g=>`<div class="audit-row"><b>${esc(sourceNames[g.source]||sourceNames.unknown)}</b>
    <span>${g.total} 次 · 通过 ${g.pass} · 失败 ${g.fail} · 阻塞 ${g.blocked}</span></div>`).join('');
  main.innerHTML=`<div class="dashboard">
    <div class="headline">${hero('测试总览','')}<span class="muted">${icon('calendar',16)} ${esc(date)}</span>
    <button class="primary push" onclick="switchTab('batch')">${icon('play',17)} 批量回归</button></div>
    <div class="metrics">
     ${kpi('今日执行',t?.runs??'—',t?`覆盖 ${t.cases} 个 · 首次执行 ${t.first} 个`:'按本地报告统计','play','blue',`goReports('${date}')`,'daily')}
     ${kpi('累计执行',s.runs,'关联 '+s.executed+' 个工程用例','reports','violet','goReports()')}
     ${kpi('最近通过率',(s.pass+s.fail+s.blocked)?s.passRate+'%':'—',`${s.pass} 通过 / ${s.pass+s.fail+s.blocked} 个已有结论`,'check','green',"goCases('pass')")}
     ${kpi('待处理',s.fail+s.blocked,`${s.fail} 失败 · ${s.blocked} 阻塞`,'alert','amber',"goCases('attention')")}
    </div>
    <div class="chart-grid"><section id="executionTrend" class="card"><h3>执行趋势</h3><div class="empty">趋势加载失败</div></section>${resultRing(s)}</div>
    ${target}
    <div class="feed-grid">
     <section class="card"><h3>最近执行<button class="text-action push" onclick="goReports()">全部报告 ${icon('arrow',15)}</button></h3>${recent||empty}</section>
     <section class="card"><h3>待处理用例<button class="text-action push" onclick="goCases('attention')">查看全部 ${icon('arrow',15)}</button></h3>${problems||empty}
      <button class="history-link" id="priorSummary" onclick="openPrior()">历史人工验收 · ${s.withPrior||0} 条<span>仅有历史验收 ${s.onlyPrior||0} 条</span>${icon('right',15)}</button></section></div>
    <details class="card"><summary>执行来源与资产健康度</summary><div class="grid2">
     <section><h3>执行来源<span class="sub">包含未关联记录，按已结束的次数统计</span></h3>${groups}
     <div class="audit-row"><b>脚本流程</b>已建 ${s.sedimented} / ${s.cases}</div>
     <div class="audit-row"><b>测试数据</b>共 ${data.items} 条 · 未核实 ${data.unverified} · 未标记 ${data.untagged}</div></section>
     <section><h3>锚点状态<span class="sub">${a.exercised} / ${a.total} 已校验 · 需关注 ${a.shaky}</span></h3>
     ${(a.worst||[]).map(w=>`<div class="audit-row"><b>${esc(w.page)} · ${esc(w.intent)}</b>${Math.round(w.rate*100)}% · 命中 ${w.hits} / ${w.hits+w.misses}<small>${esc(w.kind)}　${esc(w.value)}</small></div>`).join('')||'<div class="hint">尚无失效记录</div>'}</section>
    </div></details></div>`;
  if(timeline.status==='fulfilled') drawTrend(timeline.value,date);
  $('.dashboard').addEventListener('click',e=>{
    const row=e.target.closest('[data-case]');
    if(row?.dataset.record) showReport(row.dataset.record,row.dataset.case);
    else if(row) showCaseDetail(row.dataset.case);
  });
}

function targetHeader(d) {
  const latest=d.latest, counts=d.counts;
  return `<div class="target-info">
    <span>目标 <b>${d.total}</b></span><span>当前范围 <b>${d.inScope}</b></span><span>已写脚本 <b>${d.authored}</b></span>
    <span>已建流程 <b>${d.flows}</b></span><span>预检通过 <b>${d.ready}</b></span><span>待对齐 <b>${d.unresolved}</b></span>
    <span class="push">${esc(d.date)}</span>
   </div><div class="filter-pills" id="targetStates">
   ${Object.entries({'全部':d.total,...counts}).filter(([,n])=>n).map(([name,n])=>`<button class="chip" data-status="${name==='全部'?'':esc(name)}">${esc(name)} <b>${n}</b></button>`).join('')}
   </div>
   <div class="filter-pills">
    ${latest?`<label id="roundCard"><input id="covLatest" type="checkbox"> 第 ${latest.round} 批核查 · ${latest.total} 条</label>`:''}
    <label><input type="checkbox" id="covAdded"> 最近新增脚本 · ${d.added}</label>
    <label><input type="checkbox" id="covPending"> 范围内未编写 · ${d.inScope-d.scopedAuthored}</label>
    <button class="text-action push" onclick="goTargets()">清空条件</button>
   </div>`;
}

// 每次切页保存可见位置。筛选词保留在当前页面内存，不写入地址栏。
let currentView=0, refreshRequested=false, navController, openRoute=null;
const tabTitles={overview:'测试总览',cases:'工程用例',coverage:'目标用例',batch:'批量回归',assets:'资产库',data:'测试数据',reports:'执行报告'};
function readLocation(){
  const args=location.hash.slice(1).split('/').map(x=>{try{return decodeURIComponent(x)}catch{return ''}});
  const tab=Object.hasOwn(tabTitles,args[0])?args[0]:'overview';
  const [type,...values]=args.slice(1);
  if(['case','report','page'].includes(type)&&values.length&&values.every(x=>/^[a-zA-Z0-9._-]+$/.test(x)))
    return {tab,type,values};
  return {tab};
}
function rememberList(){
  if(!openRoute) return;
  const view={...openRoute,scroll:$('.pane-body')?.scrollTop||0,
    lists:structuredClone(LS),filters:{...targetFilters},caseQ,caseApp,caseScope,tlDay,tlResult,tlQuery,pageQ,pageApp,assetSub,dataKind,dataEnv,dataTag,multiCard};
  history.replaceState(view,'');
}
function switchTab(tab){return navigateTo({tab});}
function showCaseDetail(id){return navigateTo({tab:TAB,type:'case',values:[id]});}
function showReport(runId,caseId){return navigateTo({tab:TAB,type:'report',values:[runId,...(caseId?[caseId]:[])]});}
function showPage(app,page){return navigateTo({tab:TAB,type:'page',values:[app,page]});}
function goBack(){
  if(openRoute?.returnTo) history.back();
  else switchTab(TAB);
}
async function navigateTo(route,mode='push',applyFilters){
  if(mode==='push') {
    rememberList();
    applyFilters?.();
    if(route.type) route.returnTo=true;
  }
  const {tab,type,values=[]}=route;
  openRoute={tab,type,values,returnTo:!!route.returnTo};
  if(mode==='pop'&&route.lists){
    Object.assign(LS,route.lists);
    Object.keys(targetFilters).forEach(k=>delete targetFilters[k]);
    Object.assign(targetFilters,route.filters);
    ({caseQ,caseApp,caseScope,tlDay,tlResult,tlQuery,pageQ,pageApp,assetSub,dataKind,dataEnv,dataTag,multiCard}=route);
  }
  const url='#'+[tab,...(type?[type,...values]:[])].map(encodeURIComponent).join('/');
  if(mode!=='pop') history[mode==='push'?'pushState':'replaceState'](openRoute,'',url);
  clearTimeout(batchTimer);batchView++;currentBatch='';
  navController?.abort();navController=new AbortController();
  const view=++currentView;
  refreshRequested=mode==='refresh';
  TAB=tab;
  document.body.dataset.view=type||tab;
  document.title=tabTitles[tab]+' · mtest';
  document.querySelectorAll('nav button').forEach(b=>{
    b.classList.toggle('active',b.dataset.tab===tab);
    if(b.dataset.tab===tab) {
      b.setAttribute('aria-current','page');
      b.scrollIntoView({inline:'nearest',block:'nearest'});
    } else b.removeAttribute('aria-current');
  });
  $('#currentTab').textContent=tabTitles[tab];
  const fn=type?{case:loadCaseDetail,report:loadReport,page:loadPageDetail}[type]
    :{overview:tabOverview,cases:tabCases,coverage:tabCoverage,batch:tabBatch,assets:tabAssets,data:tabData,reports:tabReports}[tab];
  rerender=()=>{};
  loading();
  $('#refresh').classList.add('busy');
  try {
    await fn(...values);
    if(view!==currentView) return;
    if(route.scroll&&$('.pane-body')) $('.pane-body').scrollTop=route.scroll;
    $('#synced').textContent=fmtTime(new Date().toISOString()).slice(-8)+' 更新';
  }catch(err){
    if(view===currentView&&err.name!=='AbortError') fail(err);
  }finally{
    if(view===currentView) {
      refreshRequested=false;
      $('#refresh').classList.remove('busy');
    }
  }
}
function refreshView(){
  if(!openRoute)return;
  assetsCache={routes:[],pages:null,kb:null,issues:null};
  navigateTo({...openRoute,scroll:$('.pane-body')?.scrollTop||0},'refresh');
}

function initDashboard(){
  document.querySelectorAll('nav button').forEach(b=>{
    b.innerHTML=icon(b.dataset.tab,19)+tabTitles[b.dataset.tab];
    b.onclick=()=>switchTab(b.dataset.tab);
  });
  $('#refresh').innerHTML=icon('refresh',17);
  $('#refresh').onclick=refreshView;
  $('#quickSearch').innerHTML=icon('search',17)+'<span>搜索用例</span><kbd>Ctrl K</kbd>';
  const dialog=$('#finder'),input=$('#findText'),body=$('#findList');
  let cache=[],matches=[],active=0;
  function select(index) {
    const row=matches[index];if(!row)return;
    dialog.close();
    if (row.target) goTargets({covQuery:String(row.number)});
    else showCaseDetail(row.id);
  }
  function filter(){
    const q=input.value.trim().toLowerCase();
    const numeric=/^\d+$/.test(q);
    matches=cache.filter(r=>!q||(numeric?Number(q)===r.number:[r.id,r.title,r.module,r.feature].some(s=>s?.toLowerCase().includes(q)))).slice(0,14);
    active=0;
    body.innerHTML=matches.map((r,i)=>`<button data-index="${i}" class="${i===0?'highlight':''}"><span class="mono">${esc(r.id)}</span><span>${esc(r.title)}</span><small>${r.target?'目标':'工程'}</small></button>`).join('')||'<div class="empty">没有匹配用例</div>';
  }
  $('#quickSearch').onclick=async()=>{
    dialog.showModal();input.value='';input.focus();body.innerHTML='<div class="empty">读取用例…</div>';cache=[];matches=[];
    try {
      const [targets,cases]=await Promise.all([api('/api/coverage'),api('/api/cases')]);
      if(!dialog.open)return;
      cache=[...(targets?.rows||[]).map(r=>({...r,target:true})),...cases.map(c=>({...c,number:Number(c.id.match(/^CASE-(\d+)/)?.[1])}))];
      filter();
    }catch{body.textContent='用例加载失败，请刷新重试';}
  };
  body.onclick=e=>{const row=e.target.closest('[data-index]');if(row)select(Number(row.dataset.index));};
  input.oninput=filter;
  input.onkeydown=e=>{
    if(e.isComposing||!matches.length)return;
    if(e.key==='Enter')select(active);
    if(['ArrowDown','ArrowUp'].includes(e.key)){
      e.preventDefault();
      active=(active+matches.length+(e.key==='ArrowDown'?1:-1))%matches.length;
      [...body.children].forEach((row,i)=>row.classList.toggle('highlight',i===active));
      body.children[active].scrollIntoView({block:'nearest'});
    }
  };
  dialog.onclick=e=>{if(e.target===dialog)dialog.close()};
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(!dialog.open)$('#quickSearch').click();}
    if(e.key==='Escape'&&!dialog.open){if($('#lightbox').classList.contains('show'))$('#lightbox').classList.remove('show');else if(openRoute?.type)goBack();}
    if(e.key==='Enter'&&e.target.matches('tr.click,.runrow[role="button"]'))e.target.click();
  });
  window.addEventListener('popstate',e=>{dialog.close();navigateTo(e.state?.tab?e.state:readLocation(),'pop');});
  navigateTo(readLocation(),'replace');
}
