// 同一份本地检索结果用于资产库、案例详情和 AI 质检。这里没有执行入口。
const referenceView=(()=>{
  let last='';
  const examples=['绑卡钱包余额不足，发专属红包','保存收款码到相册，切号扫码付款','手机号收款开关验证'];
  const status={pass:'通过',fail:'失败',blocked:'阻塞'};
  const field=(k,v)=>v?`<div class="rf-field"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`:'';
  const list=(arr,fn)=>arr?.length?`<ol>${arr.map(fn).map(x=>'<li>'+x+'</li>').join('')}</ol>`:'';
  const button=(r,title,pane='detail',fn='')=>`<button type="button" class="text-action" data-ref-id="${esc(r.id)}" data-ref-pane="${pane}" data-ref-entry="${esc(fn)}">${esc(title)}</button>`;
  const report=(r,id,label)=>`<button class="text-action" type="button" data-ref-report="${esc(id)}" data-ref-script="${esc(r.id)}">${esc(label)}</button>`;
  function item(r,i,expand){
    const {design:d,script:s,evidence:e}=r;
    const held=r.queue==='temp'?'temp':r.queue==='skipped'?'暂跳':'';
    const latest=e.latest,extra=e.supplement;
    const parts=[held,r.status&&'业务'+r.status,extra?'有现场补核':d.scope].filter(Boolean);
    const risks=[d.conflict,d.limit,d.exclude,!r.aligned?'脚本与流程标题或步数不一致，先检查版本。':''].filter(Boolean);
    return `<details class="rf-hit" ${expand&&i===0?'open':''}>
      <summary><span class="rf-rank">${i+1}</span><span class="rf-main"><b>${esc(r.title)}</b>
        <span class="rf-meta">${esc(r.id)} · ${esc(r.matches.join('、'))}</span>
        <span class="rf-meta">${esc(parts.join(' · '))}${parts.length?' · ':''}${latest?'最近自动'+esc(status[latest.result])+' '+esc(latest.date):'无本机自动记录'}</span></span>
        <span class="rf-arrow" aria-hidden="true">›</span></summary>
      <div class="rf-body">
        <div class="rf-links">${button(r,'用例详情')}${button(r,'查看脚本','script')}
          ${latest?report(r,latest.id,'自动报告'):''}${extra&&extra.available?report(r,extra.id,'现场补核'):''}
          ${e.manual&&e.manual.id!==extra?.id?report(r,e.manual.id,'最近人工记录'):''}</div>
        ${r.missing.length?`<p class="rf-warn">检索词未匹配到「${esc(r.missing.join('、'))}」，请单独核实差异。</p>`:''}
        ${extra?`<p class="rf-warn">${esc(extra.note)} 现场补核与独立自动执行分别记录。${extra.available?'':'本机未保存此补核报告。'}</p>`:''}
        <div class="rf-pair">
          <section><h4>细化案例</h4>
            <dl>${field('原表',r.sourceTitle)}${field('前置',d.given)}</dl>
            ${list(d.steps,esc)}
            <dl>${field('预期',d.expected)}${field('恢复',s.restore)}</dl>
          </section>
          <section><h4>复用脚本</h4>
            <dl>${field('条件',s.condition)}</dl>
            ${s.steps.map(a=>`<p><b>第 ${a.number} 步 · ${esc(a.name)}</b><br>${esc(a.check)}</p>`).join('')}
            <div class="rf-functions">${s.links.map(l=>button(r,l.label+' · '+l.symbol+'() ↗','script',l.entry)).join('')}</div>
          </section>
        </div>
        ${risks.length?`<div class="rf-warn"><b>复用边界</b> ${esc([...new Set(risks)].join(' '))}</div>`:''}
        ${r.issues.length?`<details class="rf-issues"><summary>相关已知问题 · ${r.issues.length}</summary>${r.issues.map(x=>`<p><b>${esc(x.symptom)}</b><br>${esc(x.workaround)}</p>`).join('')}</details>`:''}
        <div class="rf-meta">本机历史自动通过 ${e.passes} / ${e.count} 次，包含旧版本。推荐不作为放行依据。</div>
      </div></details>`;
  }
  function results(data,expand=false){
    if(data.referenceError)return `<p class="case-reason">${esc(data.referenceError)}</p>`;
    const rows=data.references||[];
    if(!rows.length)return '<p class="rf-empty">没有足够相关的脚本。请补充业务对象、操作或预期。</p>';
    return `<div class="rf-list">${rows.map((r,i)=>item(r,i,expand)).join('')}</div>`;
  }
  function block(data){
    if(!data.references?.length&&!data.referenceError)return '';
    return `<details class="rf-related"><summary>参考脚本 · ${data.references.length} 条</summary>${results(data)}</details>`;
  }
  function related(host,id){
    host.ontoggle=async()=>{
      if(!host.open||host.dataset.loaded)return;
      host.dataset.loaded='1';
      const region=host.querySelector('.rf-content');
      region.textContent='正在查找其他脚本…';
      try{region.innerHTML=results(await api('/api/references?flow='+encodeURIComponent(id)));}
      catch(e){region.textContent=e.message;delete host.dataset.loaded;}
    };
  }
  function draw(root){
    root.innerHTML=`<section class="card rf-search">
      <h3>按业务查脚本</h3>
      <p>输入需求、案例编号或函数名，查看原表预期、操作断言和复用边界。只检索本机资产。</p>
      <form><input type="search" aria-label="脚本检索" placeholder="例如 余额不足时用银行卡补足发红包" maxlength="500" required>
        <button class="primary" type="submit">检索脚本</button></form>
      <div class="rf-examples">${examples.map((q,i)=>`<button class="chip" data-ref-example="${i}">${esc(q)}</button>`).join('')}</div>
      <div class="rf-output" aria-live="polite"></div>
    </section>`;
    const input=root.querySelector('input'),output=root.querySelector('.rf-output'),form=root.querySelector('form');
    let seq=0;
    form.onsubmit=async event=>{
      event.preventDefault();
      const text=input.value.trim(),v=++seq;
      if(!text)return;
      last=text;
      output.textContent='正在匹配当前脚本和本机记录…';
      try{
        const data=await api('/api/references?task='+encodeURIComponent(text));
        if(v===seq&&output.isConnected)output.innerHTML=results(data,true);
      }catch(e){if(v===seq)output.textContent=e.message;}
    };
    for(const b of root.querySelectorAll('[data-ref-example]'))b.onclick=()=>{input.value=examples[b.dataset.refExample];form.requestSubmit();};
    input.oninput=()=>{seq++;last='';output.textContent='';};
    if(last){input.value=last;form.requestSubmit();}
  }
  document.addEventListener('click',event=>{
    const b=event.target.closest('[data-ref-id],[data-ref-report]');
    if(!b)return;
    const {refId,refEntry,refPane,refReport,refScript}=b.dataset;
    if(refReport)return showReport(refReport,refScript);
    navigateTo({tab:TAB,type:'case',values:[refId,refPane,...(refEntry?[refEntry]:[])]});
  });
  return {block,draw,related};
})();
