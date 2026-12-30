// 目录以原表目标为唯一列表项。只有 scriptId 能用于读取回放和启动执行。
const targetFilters = {};
const targetName = r => r.title || r.id;
function matchesTarget(r,q) {
  if (!q) return true;
  const number = /^(?:case-)?(\d+)$/.exec(q);
  if (number) return Number(number[1]) === r.number;
  return [r.id,r.module,r.feature,r.title,r.desktopTitle,r.sourceConflict,r.criterion,r.scriptId,r.script,r.category,r.note,
    r.queue,r.audit?.scope,r.audit?.gap,r.lastReplay?.blocker,r.lastReplay?.failure,r.merchantCheck,
    r.receiptCheck?.message,r.receiptCheck?.need,r.dependency?.group,r.dependency?.need,
    r.sampleCheck?.message,r.sampleCheck?.need,r.replayScope,r.expected,...(r.steps||[])]
    .some(s=>s?.toLowerCase().includes(q));
}
function targetBadge(status) {
  const tone = {'通过':'pass','失败':'fail','部分验证':'blue','阻塞':'blocked'}[status] || 'none';
  return `<span class="badge b-${tone}">${esc(status)}</span>`;
}
function targetAction(r) {
  if (!r.queue && r.scriptId && r.status!=='暂跳') {
    if (r.fundGroup || r.canRun) return runControl({
      id:r.scriptId,app:r.app,fundGroup:r.fundGroup,singleWeb:r.canRun,
      sedimented:r.hasFlow,sitEffect:r.sitEffect,businessToken:r.businessToken
    },true);
    if (hasSection(r)) return partButton(sectionById.get(r.scriptId));
  }
  const label = r.status==='暂跳'?'暂不执行':r.ready?'限命令行':r.stage;
  return `<span class="unavailable" title="${esc(r.status==='暂跳'?r.note:r.preflight)}">${esc(label)}</span>`;
}
function replayBucket(r) {
  if (!r.scriptId) return 'unlinked';
  if (!r.lastReplay) return 'notRun';
  return ['pass','fail','blocked'].includes(r.lastReplay.result) ? r.lastReplay.result : 'running';
}
const scopeChoices = {
  temp:['temp · 下一批', r=>r.queue==='temp'],
  latest:['最近一批核查', r=>r.checked],
  prior:['有历史人工验收', r=>r.priorChecks?.length],
  gap:['自动通过但未验收通过', r=>r.lastReplay?.result==='pass'&&r.status!=='通过'&&r.status!=='暂跳'],
  limited:['限定范围回归', r=>r.canRun&&r.replayScope],
  manual:['需人工核对', r=>r.stage==='需人工核对'],
  pairs:['资金往返', r=>r.fundGroup],
  receiptMissing:['待补历史凭证', r=>r.canRun&&r.receiptCheck&&!r.receiptCheck.matched],
  receiptReady:['凭证已匹配待复跑', r=>r.canRun&&r.receiptCheck?.matched&&r.lastReplay?.result==='blocked'],
  packets:['现金红包联调', r=>r.sampleCheck?.family==='现金红包'],
  quickPay:['钱包快付联调', r=>r.sampleCheck?.family==='钱包快付'],
  needsData:['联调待补凭证', r=>r.sampleCheck&&!r.sampleCheck.matched],
  linked:['范围内已关联脚本', r=>r.scriptId&&r.status!=='暂跳'],
  explored:['已探索业务步骤', explored],
  sit:['SIT 专用回归', r=>r.canRun&&r.sitEffect],
  section:['仅可分段', hasSection],
  pending:['待编写', r=>r.stage==='待编写'],
  conflict:['编号冲突', r=>r.stage==='编号冲突'],
  added:['本批新增脚本', r=>r.added],
};
function targetRow(r) {
  const run = r.lastReplay;
  const last = run ? `<button class="latest-run" data-latest-replay="${esc(run.runId)}" data-ref="${esc(r.scriptId)}"
      title="查看自动报告 · ${esc(fmtTime(run.time))}">${badge(run.result)}<time>${esc(fmtTime(run.time).slice(5,16))}</time></button>`
    : r.scriptId ? badge(null) : '<span class="hint">无脚本</span>';
  return `<tr class="click" data-target="${esc(r.id)}">
    <td class="mono">${esc(r.id)}</td>
    <td><button class="target-name" data-detail>${esc(targetName(r))}</button><div class="t-sub">${esc(r.module)}</div></td>
    <td data-label="验收">${targetBadge(r.status)}</td>
    <td data-label="自动">${last}</td>
    <td>${r.runs?`<button class="history-count" data-runs aria-label="${esc(r.id)} 执行记录 ${r.runs} 次">${r.runs} 次 ${icon('right',13)}</button>`:'<span class="hint">—</span>'}</td>
    <td class="target-actions">${targetAction(r)}</td>
  </tr>`;
}
function filterSelect(id,label,items) {
  return `<select class="mini" id="${id}" aria-label="${label}"><option value="">${label}</option>${items.map(([value,name])=>
    `<option value="${esc(value)}">${esc(name)}</option>`).join('')}</select>`;
}
async function tabCoverage() {
  const [data] = await Promise.all([api('/api/coverage'),loadSections()]);
  if (!data) { main.innerHTML = hero('目标用例','尚未导入用例目录'); return; }
  const all = data.rows;
  const values = field => [...new Set(all.map(field).filter(Boolean))].map(v=>[v,v]);
  const scopes = Object.entries(scopeChoices).filter(([, [,test]])=>all.some(test)).map(([k,[label]])=>[k,label]);
  const extras = ['covProgress','covModule','covAudit','covBatch','covCategory'];
  const replayOptions = [...results,['attention','失败或阻塞'],['unlinked','无脚本']];
  if (all.some(r=>replayBucket(r)==='running')) replayOptions.push(['running','其他']);
  main.innerHTML = `<div class="headline target-heading">${hero('目标用例','')}
    <span id="covCount" aria-live="polite"></span></div>
    <section class="target-filters">
      <div class="target-bar">
        <label class="target-search">${icon('search',16)}<input id="covQuery" type="search" aria-label="搜索目标用例" placeholder="搜索编号、名称或模块"></label>
        ${filterSelect('covStatus','目标验收',Object.entries(data.counts).filter(([,n])=>n).map(([s,n])=>[s,s+' · '+n]))}
        ${filterSelect('covReplay','自动执行',replayOptions)}
        <label class="can-run"><input type="checkbox" id="covRunnable">仅可执行</label>
        <button class="chip" id="covMore" aria-controls="covExtra" aria-expanded="false">更多筛选</button>
        <button class="text-action" id="covClear">重置</button>
      </div>
      <div id="covExtra" hidden>
        ${filterSelect('covProgress','全部范围',scopes)}
        ${filterSelect('covModule','全部模块',values(r=>r.module))}
        ${filterSelect('covAudit','全部脚本范围',values(r=>r.audit?.scope))}
        ${filterSelect('covBatch','全部批次',values(r=>r.batch))}
        ${filterSelect('covCategory','全部原因',values(r=>r.category))}
      </div>
      <div id="covBlockers"></div>
    </section><div id="covRows"></div>`;

  const controls = [...document.querySelectorAll('.target-filters input,.target-filters select')];
  const f = targetFilters;
  function render() {
    const query=(f.covQuery||'').trim().toLowerCase();
    const scope=scopeChoices[f.covProgress]?.[1];
    const rows=all.filter(r =>
      (!f.covRunnable || r.canRun) &&
      (!f.covStatus || r.status===f.covStatus) &&
      (!f.covReplay || (f.covReplay==='attention' ? ['fail','blocked'].includes(replayBucket(r)) : replayBucket(r)===f.covReplay)) &&
      (!scope || scope(r)) &&
      (!f.covModule || r.module===f.covModule) &&
      (!f.covAudit || r.audit?.scope===f.covAudit) &&
      (!f.covBatch || r.batch===f.covBatch) &&
      (!f.covCategory || r.category===f.covCategory) && matchesTarget(r,query));
    const filtered=groupTargets(rows,f);
    const extraCount=extras.filter(id=>f[id]).length;
    $('#covExtra').hidden=!f.expanded;
    $('#covMore').setAttribute('aria-expanded',String(!!f.expanded));
    $('#covMore').textContent=(f.expanded?'收起筛选':'更多筛选')+(extraCount?' · '+extraCount:'');
    $('#covMore').classList.toggle('on',!!extraCount);
    $('#covClear').disabled=!controls.some(el=>f[el.id]);
    $('#covCount').textContent=filtered.length===all.length?`共 ${all.length} 条`:`${filtered.length} / ${all.length} 条`;
    const pager=pagerHtml('coverage',filtered.length);
    $('#covRows').innerHTML = filtered.length?`<div class="listwrap"><table>
      <thead><tr><th>编号</th><th>用例名称</th><th>目标验收</th><th>最近自动执行</th><th>执行记录</th><th>操作</th></tr></thead>
      <tbody>${slicePage('coverage',filtered).map(targetRow).join('')}</tbody></table></div>${pager}`:
      '<div class="card empty">没有符合条件的案例 <button class="chip" data-reset>清空筛选</button></div>';
  }
  function resetPage() { LS.coverage.page=1; delete f.covBlocker; render(); }
  for(const el of controls) {
    const property=el.type==='checkbox'?'checked':'value';
    el[property]=f[el.id]||'';
    f[el.id]=el[property];
    el.oninput=()=>{f[el.id]=el[property];resetPage();};
  }
  $('#covMore').onclick=()=>{f.expanded=!f.expanded;render();};
  $('#covClear').onclick=()=>{
    for(const el of controls) el[el.type==='checkbox'?'checked':'value']=f[el.id]='';
    f.expanded=false;
    resetPage();
  };
  $('#covBlockers').onchange=e=>{ f.covBlocker=e.target.value; LS.coverage.page=1;render(); };
  $('#covRows').onclick=e=>{
    if(e.target.closest('[data-reset]'))return $('#covClear').click();
    const row=e.target.closest('[data-target]');
    if(!row)return;
    const replay=e.target.closest('[data-latest-replay]');
    if(replay)return showReport(replay.dataset.latestReplay,replay.dataset.ref);
    if(e.target.closest('.target-actions button,a'))return;
    showTarget(row.dataset.target,e.target.closest('[data-runs]')?'runs':'detail');
  };
  rerender=render;
  render();
}

// 仅在筛到相应问题时提供细分条件，避免展开全部诊断项。
function groupTargets(rows,f) {
  const missing=f.covProgress==='receiptMissing';
  const group=missing ? r=>r.receiptCheck.family : f.covProgress==='pending' ? r=>r.dependency?.group :
    f.covReplay==='fail' ? r=>r.lastReplay?.failure : f.covReplay==='blocked' ? r=>r.lastReplay?.blocker : null;
  const labels=new Map();
  const key=r=>group(r)||'其他';
  if(group) for(const r of rows) labels.set(key(r),(labels.get(key(r))||0)+1);
  if(!labels.has(f.covBlocker))delete f.covBlocker;
  $('#covBlockers').innerHTML=(labels.size?filterSelect('covBlocker',missing?'全部凭证类型':'全部分组',
    [...labels].map(([k,n])=>[k,k+' · '+n])):'')+
    (missing?'<a href="/api/receipts/template?id=all" download>下载全部空模板</a>':'');
  if($('#covBlocker')) $('#covBlocker').value=f.covBlocker||'';
  return f.covBlocker?rows.filter(r=>key(r)===f.covBlocker):rows;
}

function evidenceCard(rows) {
  if (!rows?.length) return '';
  return '<div class="card" id="priorChecks"><h3>历史人工验收</h3>'+rows.map(r=>
    '<div class="hint">'+esc(r.date)+' · 第 '+r.round+' 批 · '+esc(r.source)+'</div><p>'+esc(r.note)+'</p>').join('')+
    '<div class="hint">保留当次验收范围。工程执行结果单独记录，可能与后续版本的脚本覆盖范围不同。</div></div>';
}

// 源码来自服务端按执行入口选取的模块，浏览器不接收本地文件路径。
function sourceViewer(d){
  const ts=d.typescript;
  if(!ts?.links.length)return '<p class="hint">当前工作区没有可定位的 TypeScript 入口。</p>';
  const options=ts.links.map((t,i)=>'<option value="'+i+'">'+esc(t.label+' · '+(t.symbol||t.entry))+'</option>').join('');
  return '<div class="source-bar"><div class="source-mode" role="group" aria-label="脚本格式">'+
    '<button type="button" data-format="ts" aria-pressed="true">TypeScript</button>'+
    '<button type="button" data-format="yaml" aria-pressed="false">YAML 配置</button></div>'+
    '<select aria-label="执行入口" id="source-entry">'+options+'</select>'+
    '<button type="button" class="chip" id="source-jump">定位入口</button></div>'+
    (ts.shared?'<p class="hint">此用例由通用 TypeScript 引擎回放，专属步骤在 YAML 配置中。</p>':'')+
    '<div class="script-file"><code></code><span></span></div>'+
    '<pre tabindex="0" class="source-code" aria-label="脚本源码"><code></code></pre>';
}
function syntaxLine(line){
  const match=/\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|\b(?:export|import|from|function|class|let|const|async|await|return|if|else|for|try|catch|finally|throw|new|type|interface|true|false|undefined|null)\b/g;
  let html='',index=0;
  for(const tok of line.matchAll(match)){
    const v=tok[0],style=v.startsWith('//')?'comment':/^[a-z]/.test(v)?'keyword':'literal';
    html+=esc(line.slice(index,tok.index))+'<span class="tok-'+style+'">'+esc(v)+'</span>';
    index=tok.index+v.length;
  }
  return html+esc(line.slice(index));
}
function bindSourceViewer(d){
  const pre=$('#case-script .source-code');
  if(!pre||pre.dataset.bound)return;
  pre.dataset.bound='1';
  const select=$('#source-entry'),jump=$('#source-jump'),buttons=document.querySelectorAll('#case-script [data-format]');
  let format='ts';
  function locate(){
    const line=pre.querySelector('.entry-line');
    pre.scrollTop=line?line.offsetTop-12:0;
    pre.scrollLeft=0;
  }
  function render(){
    const ts=format==='ts',link=d.typescript.links[Number(select.value)];
    for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.format===format));
    select.hidden=jump.hidden=!ts;
    const code=ts?d.typescript.files.find(f=>f.file===link.file).code:d.scriptYaml;
    const lines=(code||'').trimEnd().split(/\r?\n/);
    $('#case-script .script-file code').textContent=ts?link.file+' · L'+link.line:'cases/'+d.case.file;
    $('#case-script .script-file span').textContent=(ts?'当前工作区 · TypeScript':'用例定义 · YAML')+' · '+lines.length+' 行 · 已脱敏';
    pre.querySelector('code').innerHTML=lines.map((line,i)=>
      '<span class="src-line'+(ts&&i+1===link.line?' entry-line':'')+'" data-line="'+(i+1)+'">'+
      (ts?syntaxLine(line):esc(line))+'</span>').join('\n');
    locate();
  }
  for(const b of buttons)b.onclick=()=>{format=b.dataset.format;render();};
  select.onchange=render;jump.onclick=locate;render();
}

function scriptInfo(d) {
  const c=d.case, flow=d.flow;
  const steps=c.raw?.steps||[], pre=c.raw?.preconditions||{};
  const chain =
    '<div class="chain">' +
      '<div class="node hl"><div class="k">用例</div><div class="v mono">' + esc(c.id) + '</div><div class="d">' + steps.length + ' 步 · ' + (c.assertions || 0) + ' 断言</div></div>' +
      '<div class="arrow">→</div>' +
      (flow
        ? '<div class="node hl"><div class="k">流程资产</div><div class="v mono">' + esc(flow.id) + '</div><div class="d">' + (flow.intent_steps || []).length + ' 步 · ' + (d.flowSummary?.assertions || 0) + ' 断言 · ' + (flow.observations || []).length + ' 观测</div></div>'
        : '<div class="node miss"><div class="k">流程资产</div><div class="v">未沉淀</div><div class="d">执行后可用 asset import 登记</div></div>') +
      '<div class="arrow">→</div>' +
      '<div class="node"><div class="k">经过页面</div><div class="v">' + (d.pages || []).length + ' 个</div>' +
        '<div class="taglist">' + ((d.pages || []).length ? d.pages.map(p => '<span class="badge b-gray">' + esc(p) + '</span>').join('') : '<span class="hint">—</span>') + '</div></div>' +
      '<div class="arrow">→</div>' +
      '<div class="node"><div class="k">键盘表</div><div class="v">' + (d.kb || []).length + ' 张</div>' +
        '<div class="taglist">' + ((d.kb || []).length ? d.kb.map(k => '<span class="badge b-purple">' + esc(k) + '</span>').join('') : '<span class="hint">未使用</span>') + '</div></div>' +
      '<div class="arrow">→</div>' +
      '<div class="node"><div class="k">数据引用</div><div class="v">' + (d.data || []).length + ' 条</div>' +
        '<div class="taglist">' + ((d.data || []).length ? d.data.map(x => '<span class="badge b-blue" title="' + esc(x.ref) + '">' + esc(x.id) + '</span>').join('') : '<span class="hint">无</span>') + '</div></div>' +
      '<div class="arrow">→</div>' +
      '<div class="node"><div class="k">已知问题</div><div class="v">' + (d.issues || []).length + ' 条</div><div class="d">按 scope 过滤</div></div>' +
    '</div>';

  const stepsHtml = steps.map((s, i) =>
    '<div class="steprow"><div class="no">' + (i + 1) + '</div><div class="bd">' +
      '<div>' + esc(s.ai || s.id || '') + '</div>' +
      (d.routes?.[i]?.length ? '<div class="in">共用路径　<code>' + esc(d.routes[i].join(' → ')) + '</code></div>' : '') +
      (flow?.intent_steps?.[i]?.actions || []).map(op => '<div class="in">' + esc(op.type) + ' ' +
        esc(op.target?.id || op.target?.text || op.target?.desc || op.direction || '') + '</div>').join('') +
      (s.input ? '<div class="in">输入：<code>' + esc(s.input.type || '') + '</code>' + (s.input.ref ? ' ref=<code>' + esc(s.input.ref) + '</code>' : '') + (s.input.keyboard ? ' 键盘=<code>' + esc(s.input.keyboard) + '</code>' : '') + '</div>' : '') +
      (s.expect||[]).map(e=>e.type === 'manualCheck'
        ? '<div class="manual-check"><span class="badge b-purple">人工核对</span> '+esc(e.text)+'</div>'
        : '<div class="manual-check"><span class="badge b-blue">'+esc(e.type==='sitCheck'?'SIT 自动核对':e.type)+'</span> '+esc(e.text||e.id||e.activity||e.prefix||e.desc||'')+(e.format?' · '+esc(e.format):'')+'</div>').join('') +
    '</div></div>').join('');

  const dataHtml = (d.data || []).length
    ? '<table class="kv">' + d.data.map(x =>
        '<tr><td>' + esc(x.key) + '</td><td class="mono">' + esc(x.ref) + '</td><td>' + esc(x.resolved ?? '（取不到）') + '</td>' +
        '<td>' + (x.item ? (x.item.verified ? '<span class="badge b-pass">已核实</span>' : '<span class="badge b-blocked">未核实</span>') : '<span class="badge b-fail">缺失</span>') + '</td></tr>').join('') + '</table>'
    : '<div class="hint">该用例没有引用测试数据</div>';

  const issuesHtml = (d.issues || []).length
    ? d.issues.map(i => '<div class="issue"><div class="top"><span class="badge b-gray">' + esc(i.category) + '</span>' +
        '<b class="mono">' + esc(i.id) + '</b><span class="sym">' + esc(i.symptom) + '</span></div>' +
        '<div class="fix">→ ' + esc(i.workaround) + '</div></div>').join('')
    : '<div class="hint">没有与该用例相关的已知问题</div>';


  return `<section class="card script-source">
    <h3>${esc(c.id)} <span class="sub">${steps.length} 步 · ${c.assertions||0} 条断言</span></h3>
    <div>${esc(c.title)}</div>
    <details><summary>步骤与断言</summary><div class="steps">${stepsHtml||'无用例步骤'}</div></details>
    <details><summary>回放预检与依赖</summary>
      <p>${d.replayErrors.length?d.replayErrors.map(esc).join('<br>'):'预检通过，运行时仍需核对设备与起始页面。'}</p>
      <p>起始页面　${esc(pre.startPage||'—')}　应用状态　${esc(pre.app?.state||'—')}</p>
      ${chain}<h3>数据引用</h3><div class="scroll">${dataHtml}</div>
      <h3>相关已知问题</h3>${issuesHtml}
    </details>
    ${sourceViewer(d)}
  </section>`;
}
function targetInfo(r) {
  const item=(key,value)=>value?`<dt>${key}</dt><dd>${esc(value)}</dd>`:'';
  const receipt=r.receiptCheck;
  return `<section class="card spec">
    <h3>目标步骤 <span class="sub">原表第 ${r.line} 行 · ${esc(r.priority)}优先级</span></h3>
    <dl>${reportText.criteria(r).map(([key,value])=>item(key,value)).join('')}
      <dt>操作步骤</dt><dd><ol>${(r.steps||[]).map(s=>`<li>${esc(s)}</li>`).join('')}</ol></dd>
      </dl></section>
    <section class="card spec">
      <h3>核查结论 ${targetBadge(r.status)} <span class="sub">${esc(r.category)}</span></h3>
      <p>${esc(r.note)}</p>
      ${r.audit?`<p><b>脚本范围 · ${esc(r.audit.scope)}</b>　${esc(r.audit.gap)}</p>`:''}
      ${r.replayScope?`<p><b>自动检查</b>　${esc(r.replayScope)}</p>`:''}
      ${r.dependency?`<p><b>${esc(r.dependency.group)}</b>　${esc(r.dependency.need)} ${esc(r.dependency.snapshot)}</p>`:''}
      ${receipt?`<p><b>历史凭证核对</b>　${esc(receipt.need)} · ${esc(receipt.message)}
        ${receipt.matched?'':`<a href="/api/receipts/template?id=${encodeURIComponent(r.scriptId)}" download>下载本条空模板</a>`}</p>`:''}
      ${r.sampleCheck?`<p><b>联调凭证</b>　${esc(r.sampleCheck.need)} · ${esc(r.sampleCheck.message)}</p>`:''}
      ${r.merchantCheck?`<p><b>商户凭证预检</b>　${esc(r.merchantCheck)}</p>`:''}
      ${r.conflict?`<p><b>编号说明</b>　${esc(r.conflict)}。${r.scriptId?`当前使用 ${esc(r.scriptId)}。`:''}
        ${r.exists&&r.scriptId!==r.id?'<button class="text-action" data-original>查看旧脚本及历史记录</button>':''}</p>`:''}
    </section>`;
}
function executionHistory(d,r) {
  const runs=d?.runs||[];
  const rows=runs.map(run=>`<button class="case-run" data-run="${esc(run.runId)}">
    ${badge(run.result)}<span>${esc(sourceNames[run.source]||sourceNames.unknown)}</span>
    <time>${esc(fmtTime(run.time))}</time><span>${run.steps||0} 步</span>
    <span class="mono">${esc(run.runId)}</span><span>查看报告 ${icon('right',14)}</span></button>`).join('');
  return `<section class="card"><h3>执行记录 <span class="sub">${esc(d?.case.id)} · 共 ${runs.length} 次</span></h3>
    ${rows||'<p class="hint">暂无执行记录</p>'}</section>`+
    evidenceCard(d?.priorChecks||r?.priorChecks)+(d&&sectionById.has(d.case.id)?sectionHistory(sectionById.get(d.case.id)):'');
}

// target 路由始终按原表编号查映射，case 路由保留实际脚本身份（包含通用、旧版脚本）。
async function loadCaseDetail(id,part='detail',entry='') {
  const byTarget=openRoute.type==='target';
  const [catalog]=await Promise.all([api('/api/coverage'),loadSections()]);
  const target=catalog?.rows.find(r=>(byTarget?r.id:r.scriptId)===id);
  if(byTarget&&!target)throw Error('未找到目标用例 '+id);
  const scriptId=byTarget?target.scriptId:id;
  const old=!target&&catalog?.rows.find(r=>r.id===id&&r.conflict);
  const d=scriptId?await api('/api/case-detail?caseId='+encodeURIComponent(scriptId)):null;
  if(d && (d.case.id!==scriptId || (target&&target.app!==d.case.app)))throw Error('脚本与目标不匹配，请刷新核对');
  let action='', info='';
  if(target) {
    const changed=target.canRun && d?.replayErrors.length;
    action=changed?'<span class="unavailable">预检未通过</span>':targetAction(target);
    info=targetInfo(target);
    if(changed)info=`<p class="case-reason">${d.replayErrors.map(esc).join('<br>')}</p>`+info;
    else if(!target.canRun&&target.status!=='暂跳')
      info=`<p class="case-reason">${esc(target.preflight)}</p>`+info;
  } else {
    const row=(await api('/api/cases')).find(s=>s.id===id&&s.app===d.case.app);
    if(old) action='<button class="chip" data-current>查看现行目标</button>';
    else if(row) action=runControl(row,true);
    info=`<section class="card"><h3>${old?'旧版脚本':'通用脚本'}</h3>
      <p>${old?esc(old.conflict)+'。历史报告单独保留。':'该脚本未关联原表目标。'}</p>
      <ol>${(d.case.raw?.steps||[]).map(step=>`<li>${esc(step.ai||step.id)}</li>`).join('')}</ol></section>`;
  }
  const context=d?.knowledge||(target?.ruleId?await api('/api/context?flow='+encodeURIComponent(target.id)):null);
  const hasRefs=(d?.case.app||target?.app)==='cn.gov.pbc.dcep';
  info=knowledgeView.block(context)+
    (hasRefs?'<details class="card rf-related" id="relatedScripts"><summary>相关参考 · 其他脚本及可复用步骤</summary><div class="rf-content"></div></details>':'')+info;
  const needs=d?.case.raw?.preconditions?.requirements;
  if(needs?.length)info+=`<details class="card"><summary>脚本执行前提</summary>
    <ul>${needs.map(s=>`<li>${esc(s)}</li>`).join('')}</ul></details>`;
  const title=target?targetName(target):d.case.title;
  const subtitle=target?[target.id,target.module,target.feature].filter(Boolean).join(' · '):id;
  const panes=[
    ['detail','用例详情',info],
    ['runs','执行记录',executionHistory(d,target)],
    ['script','脚本内容',d?scriptInfo(d):'<section class="card"><p>该目标尚未关联脚本。</p></section>'],
  ];
  main.innerHTML=crumb()+`<div class="target-detail">
    <div class="case-heading">${hero(title,subtitle)}<div class="case-tools">${action}</div></div>
    <div class="case-tabs" role="group" aria-label="用例信息">${panes.map(([key,label])=>
      `<button data-pane="${key}" aria-controls="case-${key}">${label}${key==='runs'?` <span>${d?.runs?.length||0}</span>`:''}</button>`
    ).join('')}</div>
    ${panes.map(([key,,body])=>`<div id="case-${key}" hidden>${body}</div>`).join('')}
  </div>`;
  function selectPane(key) {
    for(const b of document.querySelectorAll('.case-tabs button')){
      const selected=b.dataset.pane===key;
      b.setAttribute('aria-pressed',String(selected));
      $('#case-'+b.dataset.pane).hidden=!selected;
    }
    if(key==='script'&&d)bindSourceViewer(d);
  }
  if(hasRefs)referenceView.related($('#relatedScripts'),scriptId||id);
  selectPane(panes.some(([k])=>k===part)?part:'detail');
  if(part==='script'&&entry&&d){
    const n=d.typescript.links.findIndex(l=>l.entry===entry),select=$('#source-entry');
    if(n>=0&&select){select.value=String(n);select.onchange();select.scrollIntoView({block:'nearest'});}
  }
  $('.target-detail').onclick=e=>{
    const btn=e.target.closest('button');
    if(!btn)return;
    if(btn.hasAttribute('data-original'))return showCaseDetail(target.id);
    if(btn.hasAttribute('data-current'))return showTarget(old.id);
    if(btn.dataset.run)return showReport(btn.dataset.run,scriptId);
    if(btn.dataset.pane) {
      const key=btn.dataset.pane;
      selectPane(key);
      openRoute.values=[id,key];
      history.replaceState(openRoute,'',routeHash(openRoute));
    }
  };
}
