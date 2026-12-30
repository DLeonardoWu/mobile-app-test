// 视图只呈现本地 API 的统计；目标、工程脚本和运行记录各有自己的分母。
const icons = {
  review:'M9 4H5v17h14V4h-4M9 2h6v4H9zM8 13l3 3 5-6',
  devices:'M6 2h12v20H6zM11 18h2M9 5h6',
  studio:'M11 3c0 5-3 8-8 8 5 0 8 3 8 9 0-6 3-9 8-9-5 0-8-3-8-8Z M19 2v5m-2.5-2.5h5 M19 16v5m-2.5-2.5h5',
  team:'M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2 M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M16 3a4 4 0 0 1 0 7.5 M17 13a6 6 0 0 1 5 6v1',
  overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  coverage:'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-4 0v4h4',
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
function goTargets(filters={}) {
  return navigateTo({tab:'coverage'},'push',()=>{
    for (const key of Object.keys(targetFilters)) delete targetFilters[key];
    Object.assign(targetFilters,filters);
    if(filters.covProgress)targetFilters.expanded=true;
    LS.coverage.page=1;
  });
}
function goReports(day='',result='') {
  return navigateTo({tab:'reports'},'push',()=>{
    tlDay=day; tlResult=result; tlQuery=''; tlEvidence=''; LS.timeline.page=1;
  });
}

function kpi(label,num,caption,glyph,color,action,id='') {
  return `<button ${id?'id="'+id+'"':''} class="metric tone-${color}" onclick="${action}">
    <span>${label}</span><i>${icon(glyph,19)}</i>
    <strong>${num}</strong><small>${caption}</small>${icon('right',15)}</button>`;
}
// 环图和筛选共用相同分母，只取有映射的目标最近一次自动执行。
function replayStats(rows) {
  const stats={total:0,pass:0,fail:0,blocked:0,notRun:0,running:0};
  for(const row of rows) {
    if(!row.scriptId || row.status==='暂跳')continue;
    stats.total++;
    stats[replayBucket(row)]++;
  }
  return stats;
}
function resultRing(s) {
  const rows=s.running?[...results,['running','其他']]:results;
  let start=0;
  const arcs=rows.map(([key])=>{
    const end=start+100*s[key]/(s.total||1);
    const arc=`var(--${key}) ${start}% ${end}%`;
    start=end;
    return arc;
  });
  const parts=rows.map(([key,label])=>`<button onclick="goTargets({covProgress:'linked',covReplay:'${key}'})" class="result-line">
    <i class="dot" style="background:var(--${key})"></i>${label}<b>${s[key]}</b>${icon('right',14)}</button>`);
  return `<section class="card result-card"><h3>最近自动执行<span class="sub">每条目标取最近一次回放</span></h3>
    <div class="ring-layout"><button class="ring" onclick="goTargets({covProgress:'linked'})" aria-label="已关联脚本的 ${s.total} 条目标用例" style="background:${s.total?'conic-gradient('+arcs+')':'var(--notRun)'}"><span><strong>${s.total}</strong>已关联目标</span></button>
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
const explored = row=>['通过','失败','部分验证'].includes(row.status);
function progressBlock(d) {
  if(!d) return '<section class="card">尚未导入目标用例目录。</section>';
  const latest=d.latest;
  const linked=d.rows.filter(r=>r.scriptId&&r.status!=='暂跳').length;
  const ratio=d.inScope?100*linked/d.inScope:0;
  const cells=[
    ['已探索业务步骤',d.rows.filter(explored).length,'含部分验证','covProgress','explored'],
    ['已关联脚本',linked,'含人工核对脚本','covProgress','linked'],
    ['可单条执行',d.rows.filter(r=>r.canRun).length,'可启动，含限定范围','covRunnable',true],
    ['目标验收通过',d.counts['通过'],'按原表预期判定','covStatus','通过']
  ];
  return `<section class="card target-progress"><div class="progress-main">
    <h3>目标用例进度<span class="sub">共 ${d.total} 条 · 暂跳 ${d.counts['暂跳']} 条 · 当前范围 ${d.inScope} 条</span><button class="text-action push" onclick="goTargets()">查看全部 ${icon('arrow',15)}</button></h3>
    <div class="milestones">${cells.map(([name,n,hint,field,value])=>`<button onclick="goTargets({${field}:${esc(JSON.stringify(value))}})"><span>${name}</span><b>${n}</b><small>${hint}</small></button>`).join('')}</div>
    <div class="hint stage-note">脚本覆盖按已关联目标计算，包含需补凭证和人工核对的脚本。目标验收单独按原表预期判定。</div>
    <div class="progress-title"><span>脚本覆盖 ${linked} / ${d.inScope} · ${ratio.toFixed(1)}%</span>${d.pending?`<button class="text-action push" onclick="goTargets({covProgress:'pending'})">待编写 ${d.pending} ${icon('right',13)}</button>`:`<span class="push">目标验收通过 ${d.counts['通过']} / ${d.inScope}</span>`}
      ${d.unresolved?`<button class="text-action" onclick="goTargets({covProgress:'conflict'})">编号冲突 ${d.unresolved} ${icon('right',13)}</button>`:''}</div>
    <div class="bar"><i style="width:${ratio}%"></i></div></div>
    ${latest?`<button class="latest" id="roundCard" onclick="goTargets({covProgress:'latest'})">
      <span>第 ${latest.round} 批核查 ${icon('arrow',16)}</span>
      <b>${latest.total} <small>条目标</small></b>
      <span>${Object.entries(latest.counts).filter(([,v])=>v).map(([k,v])=>esc(k)+' '+v).join(' · ')}</span>
      <small>${esc(d.date)}</small></button>`:''}</section>`;
}
async function tabOverview() {
  loading();
  const view=currentView;
  const [panel,targets,timeline]=await Promise.allSettled([api('/api/overview'),api('/api/coverage'),api('/api/timeline'),loadSections()]);
  if(view!==currentView) return;
  if(panel.status==='rejected') throw panel.reason;
  const o=panel.value, s=o.summary, t=o.today;
  const date=t?.date||new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Hong_Kong'});
  const target=targets.status==='fulfilled'?progressBlock(targets.value):'<div class="card">目标用例加载失败，请刷新重试。</div>';
  const rows=targets.value?.rows||[], stats=replayStats(rows), concluded=stats.pass+stats.fail+stats.blocked;
  const attention=rows.filter(r=>r.status!=='暂跳'&&['fail','blocked'].includes(r.lastReplay?.result))
    .sort((a,b)=>b.lastReplay.time.localeCompare(a.lastReplay.time));
  const prior=rows.filter(r=>r.priorChecks?.length);
  const empty='<div class="empty">暂无记录</div>';
  const recent=o.recent.map(r=>`<button class="feed-row" data-record="${esc(r.runId)}" data-case="${esc(r.caseId)}">
    ${badge(r.result)}<span><b>${esc(r.name)}</b><small>${esc(r.caseId)}</small></span><time>${esc(fmtTime(r.time).slice(5,16))}</time>${icon('right',14)}</button>`).join('');
  const problems=attention.slice(0,6).map(r=>`<button class="feed-row" data-target="${esc(r.id)}">
    ${badge(r.lastReplay.result)}<span><b>${esc(targetName(r))}</b><small>${esc(r.id)} · ${esc(r.lastReplay.failure||r.lastReplay.blocker||r.module)}</small></span>${icon('right',14)}</button>`).join('');
  const a=o.anchorHealth, data=o.dataHealth;
  const groups=(o.bySource||[]).map(g=>`<div class="audit-row"><b>${esc(sourceNames[g.source]||sourceNames.unknown)}</b>
    <span>${g.total} 次 · 通过 ${g.pass} · 失败 ${g.fail} · 阻塞 ${g.blocked}</span></div>`).join('');
  main.innerHTML=`<div class="dashboard">
    <div class="headline">${hero('测试总览','')}<span class="muted">${icon('calendar',16)} ${esc(date)}</span>
    <button class="primary push" onclick="switchTab('batch')">${icon('play',17)} 批量回归</button></div>
    <div class="metrics">
     ${kpi('今日执行',t?.runs??'—',t?`覆盖 ${t.cases} 个 · 首次执行 ${t.first} 个`:'按本地报告统计','play','blue',`goReports('${date}')`,'daily')}
     ${kpi('累计执行次数',s.runs,'关联 '+s.executed+' 个脚本','reports','violet','goReports()')}
     ${kpi('目标自动回放通过率',concluded?Math.round(stats.pass*100/concluded)+'%':'—',`${stats.pass} 通过 / ${concluded} 条已有结论`,'check','green',"goTargets({covProgress:'linked',covReplay:'pass'})")}
     ${kpi('待处理目标',stats.fail+stats.blocked,`${stats.fail} 失败 · ${stats.blocked} 阻塞`,'alert','amber',"goTargets({covProgress:'linked',covReplay:'attention'})")}
    </div>
    <div class="chart-grid"><section id="executionTrend" class="card"><h3>执行趋势</h3><div class="empty">趋势加载失败</div></section>${resultRing(stats)}</div>
    ${target}
    <div class="feed-grid">
     <section class="card"><h3>最近执行<button class="text-action push" onclick="goReports()">全部报告 ${icon('arrow',15)}</button></h3>${recent||empty}</section>
     <section class="card"><h3>待处理用例<button class="text-action push" onclick="goTargets({covProgress:'linked',covReplay:'attention'})">查看全部 ${icon('arrow',15)}</button></h3>${problems||empty}
      <button class="history-link" id="priorSummary" onclick="goTargets({covProgress:'prior'})">历史人工验收 · ${prior.length} 条<span>仅有历史验收 ${prior.filter(r=>!r.runs).length} 条</span>${icon('right',15)}</button></section></div>
    <details class="card"><summary>执行来源与资产健康度</summary><div class="grid2">
     <section><h3>执行来源<span class="sub">包含未关联记录，按已结束的次数统计</span></h3>${groups}
     <div class="audit-row"><b>脚本流程</b>已建 ${s.sedimented} / ${s.cases}</div>
     <div class="audit-row"><b>测试数据</b>共 ${data.items} 条 · 未核实 ${data.unverified} · 未标记 ${data.untagged}</div></section>
     <section><h3>锚点状态<span class="sub">${a.exercised} / ${a.total} 已校验 · 需关注 ${a.shaky}</span></h3>
     ${(a.worst||[]).map(w=>`<div class="audit-row"><b>${esc(w.page)} · ${esc(w.intent)}</b>${Math.round(w.rate*100)}% · 命中 ${w.hits} / ${w.hits+w.misses}<small>${esc(w.kind)}　${esc(w.value)}</small></div>`).join('')||'<div class="hint">尚无失效记录</div>'}</section>
    </div></details></div>`;
  if(timeline.status==='fulfilled') drawTrend(timeline.value,date);
  $('.dashboard').addEventListener('click',e=>{
    const goal=e.target.closest('[data-target]');
    if(goal)return showTarget(goal.dataset.target);
    const row=e.target.closest('[data-case]');
    if(row?.dataset.record) showReport(row.dataset.record,row.dataset.case);
    else if(row) showCaseDetail(row.dataset.case);
  });
}

// 每次切页保存可见位置。筛选词保留在当前页面内存，不写入地址栏。
let currentView=0, refreshRequested=false, navController, openRoute=null;
const tabTitles={studio:'AI 自主测试',team:'多人协作',overview:'测试总览',coverage:'目标用例',batch:'批量回归',assets:'资产库',data:'测试数据',reports:'执行报告',review:'脚本复核',devices:'设备适配'};
function readLocation(){
  const args=location.hash.slice(1).split('/').map(x=>{try{return decodeURIComponent(x)}catch{return ''}});
  const tab=args[0]==='cases'?'coverage':Object.hasOwn(tabTitles,args[0])?args[0]:'overview';
  const [type,...values]=args.slice(1);
  if(tab==='assets'&&/^[a-z][a-z0-9-]*$/.test(type||'')&&!values.length)return {tab,group:type};
  if(tab==='review'&&(/^B\d{2}$/.test(type)||['B04-B07','temp','skipped'].includes(type)))return {tab,group:type};
  if(['target','case','report','page'].includes(type)&&values.length&&values.every(x=>/^[a-zA-Z0-9._-]+$/.test(x)))
    return {tab,type,values};
  return {tab};
}
function rememberList(){
  if(!openRoute) return;
  const view={...openRoute,scroll:$('.pane-body')?.scrollTop||0,
    lists:structuredClone(LS),filters:{...targetFilters},tlDay,tlResult,tlQuery,tlEvidence,pageQ,pageApp,assetSub,dataKind,dataEnv,dataTag,multiCard};
  history.replaceState(view,'');
}
function switchTab(tab){return navigateTo({tab});}
function showTarget(id,part='detail'){return navigateTo({tab:'coverage',type:'target',values:[id,part]});}
function showCaseDetail(id){return navigateTo({tab:TAB,type:'case',values:[id]});}
function showReport(runId,caseId){return navigateTo({tab:TAB,type:'report',values:[runId,...(caseId?[caseId]:[])]});}
function showPage(app,page){return navigateTo({tab:TAB,type:'page',values:[app,page]});}
function routeHash({tab,type,values=[],group}){
  return '#'+[tab,...(type?[type,...values]:group?[group]:[])].map(encodeURIComponent).join('/');
}
function goBack(){
  if(openRoute?.returnTo) history.back();
  else switchTab(TAB);
}
async function navigateTo(route,mode='push',applyFilters){
  if(route.tab==='cases')route={...route,tab:'coverage'};
  if(mode==='push') {
    rememberList();
    applyFilters?.();
    if(route.type) {
      route.returnTo=true;
      route.previousLabel=['target','case'].includes(openRoute?.type)
        ? ({runs:'执行记录',script:'脚本内容'}[openRoute.values[1]]||'用例详情') : tabTitles[TAB];
    }
  }
  const {tab,type,values=[]}=route;
  openRoute={tab,type,values,group:route.group,returnTo:!!route.returnTo,previousLabel:route.previousLabel};
  if(tab==='devices'&&!type)openRoute.deviceFilter=route.deviceFilter;
  if(mode==='pop'&&route.lists){
    Object.assign(LS,route.lists);
    Object.keys(targetFilters).forEach(k=>delete targetFilters[k]);
    Object.assign(targetFilters,route.filters);
    ({tlDay,tlResult,tlQuery,tlEvidence,pageQ,pageApp,assetSub,dataKind,dataEnv,dataTag,multiCard}=route);
  }
  const url=routeHash(openRoute);
  if(mode!=='pop') history[mode==='push'?'pushState':'replaceState'](openRoute,'',url);
  clearTimeout(batchTimer);batchView++;currentBatch='';
  navController?.abort();navController=new AbortController();
  const view=++currentView;
  refreshRequested=mode==='refresh';
  if(TAB==='data' && tab!=='data'){dataCache=null;dataQuery='';}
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
  refreshRestoreNotice();
  const fn=type?{target:loadCaseDetail,case:loadCaseDetail,report:loadReport,page:loadPageDetail}[type]
    :{overview:tabOverview,coverage:tabCoverage,batch:tabBatch,assets:tabAssets,data:tabData,reports:tabReports,studio:tabStudio,team:tabTeam,review:tabReview,devices:tabDevices}[tab];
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

let restoreBusy=false,restoreVersion=0,releaseHold=false;
async function refreshRestoreNotice(){
  if(restoreBusy)return;
  const version=++restoreVersion,box=$('#restoreNotice');
  try{
    const res=await fetch('/api/sit-restore',{cache:'no-store'});
    if(!res.ok)throw Error();
    const info=await res.json();
    if(version!==restoreVersion || restoreBusy)return;
    releaseHold=!!(info.pending&&info.release);
    if(!info.pending){
      if(!box.classList.contains('resolved'))box.hidden=true;
      return;
    }
    box.classList.remove('resolved');
    box.hidden=false;
    const prompt=info.problem||info.prompt||`请手动切回浙商银行${info.level}钱包（尾号 ${info.tail}），在正面首页显示余额。核对一致后归档标记，不会切换账号或重跑。`;
    box.innerHTML=`<div><strong>${esc(info.id||'SIT')} · 恢复待确认</strong>
      <span class="restore-time">${esc(fmtTime(info.time))}</span><div>${esc(prompt)}</div>
      <div id="restoreFeedback">${info.canWrite?'':'当前为只读角色，请联系有操作权限的成员。'}</div></div>
      <div class="case-tools">${info.runId?'<button class="chip" id="restoreReport">查看报告</button>':''}
      ${!info.problem&&info.canWrite?'<button class="run-one" id="confirmRestore">'+(info.release?'核对解挂结果':'核对并解除')+'</button>':''}</div>`;
    if($('#restoreReport'))$('#restoreReport').onclick=()=>showReport(info.runId,info.id);
    if($('#confirmRestore'))$('#confirmRestore').onclick=async function(){
      if(restoreBusy)return;
      restoreBusy=true;
      this.disabled=true;
      this.textContent='正在核对…';
      const feedback=$('#restoreFeedback');
      feedback.textContent='正在读取已登记测试机的当前钱包，请保持亮屏。';
      try{
        const result=await postBatch('confirm-restore',{runId:info.runId,confirm:true});
        if(!result.confirmed)throw Error('未收到确认结果，请刷新查看恢复状态。');
        releaseHold=false;
        box.classList.add('resolved');
        box.innerHTML=`<div><strong>${esc(info.id)} · 已解除</strong><div>原钱包及余额已核实，恢复记录已归档。原报告保留，未启动回归。</div></div><button class="chip">关闭</button>`;
        box.querySelector('button').onclick=()=>{box.hidden=true;box.classList.remove('resolved');};
        if(!activeSingle&&$('#singleStatus').textContent.includes('上次恢复尚未确认'))$('#singleStatus').hidden=true;
      }catch(err){
        feedback.textContent=err.message;
        this.disabled=false;
        this.textContent=info.release?'核对解挂结果':'核对并解除';
      }finally{restoreBusy=false;}
    };
  }catch{
    if(version===restoreVersion&&!restoreBusy&&!box.hidden && $('#restoreFeedback'))
      $('#restoreFeedback').textContent='未能更新恢复状态，请刷新页面。';
  }
}

function initDashboard(){
  setupSingle();
  restoreSingleProgress();
  document.querySelectorAll('nav button').forEach(b=>{
    b.innerHTML=icon(b.dataset.tab,19)+tabTitles[b.dataset.tab]+(b.dataset.tab==='review'?'<small class="temporary">临时</small>':'');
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
    if (row.target) showTarget(row.id);
    else showCaseDetail(row.id);
  }
  function filter(){
    const q=input.value.trim().toLowerCase();
    matches=cache.filter(r=>r.target?matchesTarget(r,q):q&&!/^\d+$/.test(q)&&[r.id,r.title].some(v=>v?.toLowerCase().includes(q))).slice(0,14);
    active=0;
    body.innerHTML=matches.map((r,i)=>`<button data-index="${i}" class="${i===0?'highlight':''}"><span class="mono">${esc(r.id)}</span><span>${esc(r.title)}</span><small>${r.target?'目标用例':'通用脚本'}</small></button>`).join('')||'<div class="empty">没有匹配用例</div>';
  }
  $('#quickSearch').onclick=async()=>{
    dialog.showModal();input.value='';input.focus();body.innerHTML='<div class="empty">读取用例…</div>';cache=[];matches=[];
    try {
      const [targets,cases]=await Promise.all([api('/api/coverage'),api('/api/cases')]);
      if(!dialog.open)return;
      const rows=targets?.rows||[];
      const known=new Set(rows.flatMap(r=>[r.id,r.scriptId]));
      cache=[...rows.map(r=>({...r,target:true})),...cases.filter(c=>!known.has(c.id))];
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
    if(e.key==='Escape'&&!document.querySelector('dialog[open]')){if($('#lightbox').classList.contains('show'))$('#lightbox').classList.remove('show');else if(openRoute?.type)goBack();}
    if(e.key==='Enter'&&e.target.matches('tr.click,.runrow[role="button"]'))e.target.click();
  });
  window.addEventListener('popstate',e=>{dialog.close();navigateTo(e.state?.tab?e.state:readLocation(),'pop');});
  navigateTo(readLocation(),'replace');
}

// 单条和批量使用相同的工作进程、设备锁与服务端预检。切页不中断任务。
let activeSingle=false;
let sectionList=[], sectionById=new Map();
async function loadSections() {
  sectionList=await api('/api/sections');
  sectionById=new Map(sectionList.flatMap(s=>s.targets.map(id=>[id,s])));
}
function hasSection(row) {
  return !row.queue && row.status!=='暂跳' && !row.fundGroup && !row.canRun && !liveAction(row.scriptId) && sectionById.has(row.scriptId);
}
function partButton(s) {
  if (!s) return '';
  return `<button class="chip part-open" type="button" data-section="${s.id}" title="${esc(s.scope)}">${icon('play',13)} 分段检查</button>`;
}
function sectionDetails(s) {
  return `<p>${esc(s.scope)}</p><p><b>起始条件</b>　${esc(s.start)}</p>
    <p><b>未覆盖</b>　${esc(s.remaining)}</p>
    <p><b>最近分段结果</b>　${s.runs[0]?badge(s.runs[0].result)+' '+esc(fmtTime(s.runs[0].time)):'尚无独立真机记录'}</p>
    <div class="hint">关联 ${s.targets.length} 条脚本 · 只记录本段结果，不计入整条回放或目标验收。</div>`;
}
function openSection(id) {
  const s=sectionList.find(p=>p.id===id);
  if (!s) return;
  const box=$('#sectionDialog');
  box.innerHTML=`<h3 id="sectionName">${esc(s.title)}</h3>${sectionDetails(s)}
    <ol>${s.steps.map(t=>'<li>'+esc(t)+'</li>').join('')}</ol>
    <div class="case-tools"><button class="run-one" data-execute="${s.id}" data-package="${s.app}" ${activeSingle?'disabled':''}>${icon('play',14)} 执行本段</button>
    <button class="chip" onclick="this.closest('dialog').close()">取消</button></div>`;
  box.onclose=()=>{if (!box.open) box.replaceChildren();};
  box.showModal();
}
function fundsSummary(f) {
  if(!f) return '';
  const yuan=n=>'¥'+(n/100).toFixed(2);
  const balance=f.remaining===null?'待核账':'剩余 '+yuan(f.remaining);
  return `<details class="card check-log"><summary>SIT 资金核对 · 累计 ${yuan(f.spent)} / ${yuan(f.cap)} · ${balance}</summary>
    <p>按本机台账逐笔汇总，回转也计入额度。已核对双方 ${f.matched} 笔，未扣款 ${f.cleared} 笔，待确认 ${f.held} 笔。</p>
    <p class="hint">依据本机已有记录核对收付款方向、余额变化和回转。台账中有 ${f.saved} 笔记录了本地保存通知。未独立核对银行侧账单。</p>
    ${f.evidence?`<p>${esc(fmtTime(f.evidence.at))} 充钱包输入 0.01 元并回读后关闭，未提交，余额未变。第八批通知图片元数据${f.evidence.media?'与保存记录一致':'尚未核实'}。</p>`:''}
    ${f.issues.map(msg=>'<p>'+esc(msg)+'</p>').join('')}
    <div class="case-tools">${f.entries.map(e=>'<span class="badge b-none">'+esc(e.id)+' · '+esc(e.state)+'</span>').join('')}</div></details>`;
}
function sectionHistory(only) {
  const items=(only?[only]:sectionList).flatMap(s=>s.runs.map(r=>({...r,title:s.title})))
    .sort((a,b)=>b.time.localeCompare(a.time));
  if (!items.length && !only) return '';
  return `<details class="card check-log" ${only?'open':''}><summary>分段检查记录 · ${items.length} 次</summary>
    ${only?sectionDetails(only):'<p class="hint">共享检查只记一次，不影响下方的完整脚本记录。</p>'}
    ${items.map(r=>`<button class="runrow" data-part-report="${esc(r.runId)}" data-part-id="${esc(r.caseId)}">
      ${badge(r.result)}<b class="mono">${esc(r.caseId)}</b><span class="nm">${esc(r.title)}</span>
      <small>${r.steps} 步</small><small>${esc(fmtTime(r.time))}</small></button>`).join('')}</details>`;
}
function singleEligible(row) {
  return row.singleWeb && row.sedimented && !row.manualChecks && !row.replayErrors?.length;
}
const smallPayAmount={'CASE-015':'0.01','CASE-016':'0.01','CASE-017':'0.01','CASE-070':'0.01','CASE-018':'1.01','CASE-019':'1.00','CASE-020':'0.99'};
const boundaryAmount={'CASE-024':'1.01','CASE-025':'0.99','CASE-026':'1.00','CASE-027':'1.01','CASE-038':'0.01','CASE-061':'1.00'};
const bankAction={'CASE-128':'扫码转钱','CASE-129':'扫码转钱','CASE-130':'扫码转钱','CASE-131':'扫码转钱','CASE-035':'转钱包','CASE-028':'转钱包','CASE-031':'调序并 POS 消费','CASE-096':'充钱包','CASE-099':'充钱包','CASE-107':'转银行卡','CASE-113':'转银行卡',
  'CASE-123':'转钱包','CASE-132':'转钱包','CASE-133':'转钱包','CASE-134':'转钱包','CASE-135':'转钱包','CASE-136':'转钱包'};
const packetIds=['CASE-141','CASE-143','CASE-144','CASE-145','CASE-146','CASE-150','CASE-151'];
const liveAction=id=>id==='CASE-146'?'确认发群红包 0.02 元':id==='CASE-144'?'确认绑卡补差额发红包 1.00 元':packetIds.includes(id)?'确认发专属红包 1.00 元':Object.hasOwn(bankAction,id)?'确认'+bankAction[id]+' 0.01 元':Object.hasOwn(boundaryAmount,id)?'确认发起 '+boundaryAmount[id]+' 元转账':Object.hasOwn(smallPayAmount,id)?'确认 POS 消费 '+smallPayAmount[id]+' 元':['CASE-072-PAY','CASE-073','CASE-074','CASE-124-CROSS'].includes(id)?'确认实付 0.01 元':
  ['CASE-389-TRANSFER','CASE-390-CHARGE','CASE-391-DEPOSIT'].includes(id)?'确认错密一次':'';
const newAccountRun=id=>['CASE-005','CASE-012','CASE-084','CASE-085','CASE-388','DCEP-REGISTER-001','DCEP-OPEN-WALLET-001'].includes(id);
function runControl(row,compact=false,retest=false) {
  if(liveAction(row.id)&&row.replayErrors?.[0]?.startsWith('本轮已核账'))
    return `<span class="unavailable" title="${esc(row.replayErrors[0])}">本轮已核账</span>`;
  if(singleEligible(row)) {
    if(row.sitEffect) return `<button type="button" class="run-one sit-launch" data-sit="${esc(row.id)}" data-token="${esc(row.businessToken||row.id)}" data-package="${esc(row.app)}" data-scope="${esc(row.sitEffect)}" title="${esc(row.sitEffect)}" ${activeSingle?'disabled':''}>${icon('play',14)}${retest||row.businessToken?.includes('@')?'一键复测':row.id==='CASE-066'?'挂失并检查':row.id==='CASE-068'?'解挂并复查':liveAction(row.id)?'执行并核账':newAccountRun(row.id)?'新号回归':compact?'执行':'执行并恢复'}</button>`;
    return `<button type="button" class="run-one" data-execute="${esc(row.id)}" data-package="${esc(row.app)}"
      aria-label="执行 ${esc(row.id)}" title="在唯一在线的测试机上立即回放本条导航脚本，执行前请确认应用和起始页" ${activeSingle?'disabled':''}>${icon('play',14)}${retest?'一键复测':'执行'}</button>`;
  }
  if(row.fundGroup)return `<button class="chip" onclick="navigateTo({tab:'batch'},'push')">查看资金往返</button>`;
  const part=sectionById.get(row.id);
  if (part && row.app===part.app) return partButton(part);
  const why=!row.sedimented?'缺少流程':row.manualChecks?'需人工核对':row.replayErrors?.length?'预检未通过':'限命令行';
  const help=row.replayErrors?.[0] || '仅开放已登记的无输入导航流程';
  return `<span class="unavailable" title="${esc(help)}">${why}${compact?'':' · '+esc(help)}</span>`;
}

// 刷新或重开管理台时只订阅已有任务。恢复进度不提交任何动作。
async function restoreSingleProgress() {
  try {
    const res=await fetch('/api/batches',{cache:'no-store'});
    if(!res.ok||activeSingle)return;
    const current=(await res.json()).find(b=>b.result==='running'&&b.summary?.total===1&&!b.funds);
    if(!current?.batchId||activeSingle)return;
    const response=await fetch('/api/batch?batchId='+encodeURIComponent(current.batchId),{cache:'no-store'});
    if(!response.ok||activeSingle)return;
    const b=await response.json();
    if(b.batchId!==current.batchId||b.result!=='running'||b.funds||b.items?.length!==1||!b.items[0].id||activeSingle)return;
    await executeOne(null,{batchId:b.batchId,id:b.items[0].id});
  } catch { /* 初始检查不影响页面加载 */ }
}

async function executeOne(btn,observed) {
  if(activeSingle || btn?.disabled)return;
  const id=observed?.id??btn.dataset.execute;
  activeSingle=true;
  const box=$('#singleStatus');
  const toggle=()=>{
    document.querySelectorAll('[data-execute],[data-sit]').forEach(b=>b.disabled=activeSingle);
    if($('#reviewBusy'))$('#reviewBusy').hidden=!activeSingle;
  };
  toggle();
  let batchId=observed?.batchId;
  function paint(message,item=null) {
    box.hidden=false;
    box.innerHTML=`<div><strong>${id.startsWith('CHECK-')?'分段 · ':''}${esc(id)}</strong> ${item?badge(item.status):''}
      <div class="hint">${esc(message)}</div></div>
      ${item?.runId&&!activeSingle?'<button class="chip" id="openSingle">查看报告</button>':''}
      ${activeSingle?'':'<button class="chip" id="closeSingle" aria-label="关闭执行提示">关闭</button>'}`;
    if($('#openSingle')) $('#openSingle').onclick=()=>{box.hidden=true;showReport(item.runId,id);};
    if($('#closeSingle')) $('#closeSingle').onclick=()=>{box.hidden=true;};
  }
  paint(observed?'正在读取已有回归进度…':'正在检查设备与运行条件…');
  try {
    if(!observed){
      const launched=await postBatch('start',{app:btn.dataset.package,ids:[id],retries:0,confirmSit:btn.dataset.confirmSit==='yes',confirmBusiness:btn.dataset.confirmBusiness});
      batchId=launched.batchId;
    }
    if(!batchId) throw Error('未收到执行任务编号');
    for(;;) {
      const res=await fetch('/api/batch?batchId='+encodeURIComponent(batchId),{cache:'no-store'});
      if(!res.ok)throw Error('无法读取任务进度');
      const batch=await res.json(), item=batch.items?.[0];
      if(!item || item.id!==id)throw Error('执行信息不匹配');
      if(batch.result!=='running') {
        activeSingle=false;
        paint(item.reason || (item.status==='pass'?'执行完成，已记录报告':'请查看步骤结果'),item);
        if((!openRoute?.type && ['overview','coverage','reports','review'].includes(TAB)) || ['case','target'].includes(openRoute?.type)) refreshView();
        break;
      }
      paint(item.step?'第 '+item.step+' / '+item.stepCount+' 步 · '+item.intent:'正在确认应用和起始页面',item);
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
  } catch(err) {
    activeSingle=false;
    paint((batchId?'进度读取中断，请到批量回归核查，勿重复执行。':'')+err.message);
  } finally {activeSingle=false;toggle();refreshRestoreNotice();}
}

function setupSingle() {
  document.addEventListener('click',e=>{
    const sit=e.target.closest('[data-sit]');
    if (sit) {
      e.stopPropagation();
      if (activeSingle||sit.disabled) return;
      const box=$('#sectionDialog');
      const action=liveAction(sit.dataset.sit);
      const id=sit.dataset.sit;
      const start=id==='CASE-068'?'请保持软钱包列表中的已挂失钱包可见。':'请保持登记的测试机亮屏，在浙商银行钱包首页展示余额。';
      const confirm=action||({
        'CASE-195':'同意协议并申请查询一次','CASE-093':'确认提交一次测试反馈','CASE-005':'新号挂失、解挂并恢复','CASE-066':'确认挂失，保留列表','CASE-068':'核对挂失并解挂',
        'CASE-388':'创建新号并验证错误提示','DCEP-REGISTER-001':'仅注册新号并核对',
        'CASE-012':'创建新号并开立钱包','DCEP-OPEN-WALLET-001':'创建新号并开立钱包',
        'CASE-084':'创建新号并注销本次新钱包','CASE-085':'创建新号并注销本次新钱包'
      })[id]||'执行并核对恢复';
      box.innerHTML=`<h3 id="sectionName">${esc(sit.dataset.sit)} · SIT 独立回归</h3>
        ${newAccountRun(sit.dataset.sit)?'<p><strong>会创建测试账号。执行后只恢复原登录，新号将保留。</strong></p>':''}
        <p>${esc(sit.dataset.scope)}</p><p>${start}</p>
        <p>${action?'<strong>将操作手机当前登录的测试钱包。授权仅限本次，提交后不可自动重试。</strong>':'只使用本机已验证的 SIT 数据，不发生交易。'}执行期间请勿操作手机。若恢复未确认，请按报告核对，勿重复执行。</p>
        ${releaseHold?'<p class="case-reason">068 钱包解挂待核身，暂停真机执行。请先在上方核对解挂结果。</p>':''}
        <div class="case-tools"><button class="run-one" ${releaseHold?'disabled':''} data-execute="${esc(sit.dataset.sit)}" data-package="${esc(sit.dataset.package)}" data-confirm-sit="yes" data-confirm-business="${action||id==='CASE-195'?esc(sit.dataset.token):''}">${esc(confirm)}</button>
        <button class="chip" onclick="this.closest('dialog').close()">取消</button></div>`;
      box.onclose=()=>{if(!box.open)box.replaceChildren();};
      box.showModal();
      return;
    }
    const part=e.target.closest('[data-section]');
    if (part) { e.stopPropagation(); openSection(part.dataset.section); return; }
    const log=e.target.closest('[data-part-report]');
    if (log) { e.stopPropagation(); showReport(log.dataset.partReport,log.dataset.partId); return; }
    const button=e.target.closest('[data-execute]');
    if(!button)return;
    e.stopPropagation();
    if(releaseHold){
      $('#restoreNotice').scrollIntoView({block:'nearest'});
      return;
    }
    button.closest('dialog')?.close();
    executeOne(button);
  },true);
}
