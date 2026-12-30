const knowledgeView=(function assetKnowledge(){
  const fields={given:'前置条件',expect:'验收标准',exclude:'易错点',restore:'恢复与收尾'};
  const facts=r=>`<dl class="kn-facts">${Object.entries(fields).map(([key,label])=>`<div><dt>${label}</dt><dd>${esc(r[key])}</dd></div>`).join('')}</dl>${r.pending?`<p class="kn-pending">${esc(r.pending)}</p>`:''}`;
  const issues=list=>list?.length?`<div class="kn-issues">${list.map(i=>`<details>
    <summary>${esc(i.symptom)}</summary><p>${esc(i.workaround)}</p>
    <small>${esc(i.id)} · ${esc(i.via||i.scopes?.join(' · ')||'global')} ${esc(i.date||'')}</small></details>`).join('')}</div>`:'';
  const url=id=>'#assets/'+encodeURIComponent(id);
  function block(k,label='关联业务规则',gaps){
    if(!k?.rules?.length&&!k?.issues?.length)return '';
    return `<details class="kn-context"><summary>${esc(label)} <span>${k.rules.map(r=>esc(r.title)).join('、')} · ${k.issues.length} 条已知问题</span></summary>
      ${k.rules.map(r=>`<div class="kn-caption"><a href="${url(r.id)}">${esc(r.title)} ↗</a> <small>${esc(r.via)} · ${esc(r.source)}</small></div>${facts(r)}`).join('')}
      ${k.required.length?`<strong>必核步骤 ${gaps?(gaps.length?'· 有缺口':'· 断言齐全'):''}</strong><ol class="kn-steps">${k.required.map(t=>`<li class="${gaps?.includes(t.key)?'kn-gap':''}">${gaps?.includes(t.key)?'待核 · ':''}第 ${t.seq} 步　${esc(t.intent||t.key)}</li>`).join('')}</ol>`:''}
      ${k.errors?.length?`<p class="kn-pending">${k.errors.map(esc).join(' · ')}</p>`:''}
      <small>匹配版本 ${esc(k.version)} · ${k.pages.map(esc).join(' / ')}</small>${issues(k.issues)}
    </details>`;
  }
  function report(r){
    const {current,meta}=r,recorded=meta.knowledge;
    const hits=(recorded||current)?.issues.filter(i=>r.suggestions?.includes(i.id))||[];
    const help=hits.length?`<section class="kn-context"><strong>根据失败信息匹配的排查建议</strong> · ${recorded?'当次规则':'当前规则'}${hits.map(i=>`<p>${esc(i.workaround)}</p><small>${esc(i.id)}</small>`).join('')}</section>`:'';
    if(!recorded)return help+(current?.rules.length?block(current,'当前规则 · 历史执行未记录引用'):'');
    return help+block(recorded,recorded.readOnly?'当次只读检查依据':'当次执行依据',meta.evidenceGaps)+
      (current&&recorded.version!==current.version?block(current,'执行后规则已更新'):'');
  }
  let selected='',query='';
  function draw(root,board){
    const {rules,canEdit}=board;
    if(openRoute.group&&rules.some(r=>r.id===openRoute.group)&&selected!==openRoute.group){
      selected=openRoute.group;query='';
    }
    if(!rules.some(r=>r.id===selected))selected=rules.find(r=>r.id==='phone')?.id||rules[0]?.id;
    root.innerHTML=`<div class="kn-grid">
      <div class="kn-index"><div class="kn-tools"><input type="search" id="kn-search" placeholder="搜业务、关键词或编号" aria-label="搜索业务规则" value="${esc(query)}">
      <div><small id="kn-count"></small>${canEdit?'<button type="button" class="text-action" id="kn-new">＋ 新增规则</button>':''}</div></div>
      <div class="kn-list"></div></div><div id="kn-body"></div></div>`;
    const list=root.querySelector('.kn-list'),body=root.querySelector('#kn-body');
    function index(){
      const s=query.trim().toLowerCase(),matching=rules.filter(r=>[r.title,r.id,r.expect,r.given,r.exclude,r.restore,r.pos?.merchant||'',...r.terms,...r.cases,...r.related,...r.appliesTo??[]]
        .some(x=>x.toLowerCase().includes(s)));
      if(matching.length&&!matching.some(r=>r.id===selected))selected=matching[0].id;
      $('#kn-count').textContent=matching.length+' / '+rules.length+' 条规则';
      list.innerHTML=matching.map(r=>`<button type="button" data-rule="${esc(r.id)}" aria-pressed="${r.id===selected}"><span>${esc(r.title)}</span><small>${r.appliesTo?'共用':r.cases.length||'关键词'}</small></button>`).join('');
      if(!matching.length){
        body.innerHTML='<div class="card">没有匹配的规则。可缩短关键词，或清空搜索。</div>';return;
      }
      const active=list.querySelector('[aria-pressed=true]');
      if(active)active.scrollIntoView({block:'nearest',inline:'nearest'});
      show(rules.find(r=>r.id===selected));
    }
    function show(r){
      const linked=assetsCache.issues.filter(item=>item.app==='cn.gov.pbc.dcep'&&r.related.includes(item.id));
      const links=rules.filter(x=>r.appliesTo?.includes(x.id)||x.appliesTo?.includes(r.id));
      const cases=r.appliesTo?r.appliesTo.filter(id=>id.startsWith('CASE-')):r.cases;
      const sample=cases.find(id=>id.startsWith('CASE-'))||cases[0]||links[0]?.cases[0]||r.terms[0];
      body.innerHTML=`<section class="card kn-detail">
        <div class="kn-head"><div><h2>${esc(r.title)}</h2><small>${esc(r.source)} · ${esc(r.id)}</small></div>
        ${canEdit?'<button class="chip" id="kn-edit">编辑规则</button>':''}</div>
        ${r.pos?`<form id="pos-target"><strong>POS 受理配置</strong> · <a href="${esc(board.posPage)}" target="_blank" rel="noopener noreferrer">打开测试平台 ↗</a>
          ${canEdit?`<details ${board.posReady?'':'open'}><summary>${board.posReady?'已提供平台凭据 · 更换账号':'提供测试平台凭据'}</summary>
          <div><label>账号<input name="username" maxlength="128" autocomplete="off"></label>
          <label>密码<input name="password" type="password" maxlength="128" autocomplete="off"></label></div>
          <small>填写后点「读取商户」。凭据仅在本次服务内存中使用，重启后需重新提供。</small></details>`:''}
          <div><label>测试环境<select name="environment" ${canEdit?'':'disabled'}>${board.posEnvironments.map(v=>`<option ${v===r.pos.environment?'selected':''}>${esc(v)}</option>`).join('')}</select></label>
          <label>商户全名<input name="merchant" list="pos-names" required maxlength="80" value="${esc(r.pos.merchant)}" ${canEdit?'':'readonly'} autocomplete="off"><datalist id="pos-names"></datalist></label>
          ${canEdit?'<button type="button" class="chip">读取商户</button><button type="submit" class="primary">保存配置</button>':''}</div>
          <small role="status">切换环境后读取商户，或粘贴平台选项全名。保存不会支付。SIT 脚本只接受 sit 环境。</small>
        </form>`:''}
        ${facts(r)}
        ${links.length?`<div class="kn-tags"><small>${r.appliesTo?'适用业务':'共用规则'}</small>${links.map(x=>`<a href="${url(x.id)}">${esc(x.title)} ↗</a>`).join('')}</div>`:''}
        <div class="kn-tags"><small>匹配</small>${r.terms.map(t=>`<span>${esc(t)}</span>`).join('')}</div>
        ${r.avoid?.length?`<div class="kn-tags kn-avoid"><small>排除</small>${r.avoid.map(t=>`<span>${esc(t)}</span>`).join('')}</div>`:''}
        <form id="kn-probe"><label for="kn-input">试查业务依据</label><div><input id="kn-input" maxlength="320" required value="${esc(sample)}" placeholder="案例编号或不含敏感信息的需求"><button class="primary">试查</button></div>
        <small>输入编号或描述新用例，查看匹配的规则与问题。不会操作手机。</small></form><div id="kn-hit" aria-live="polite"></div>
        ${r.appliesTo&&!cases.length?'':`<details class="kn-group" ${cases.length<=15?'open':''}><summary>${r.appliesTo?'单独关联案例':'关联案例'} <span>${cases.length}</span></summary>
        <div class="kn-tags">${cases.map(id=>id.startsWith('CASE-')?`<a href="#coverage/target/${encodeURIComponent(id.slice(0,8))}/detail">${esc(id)}</a>`:`<a href="#coverage/case/${encodeURIComponent(id)}">${esc(id)}</a>`).join('')||'通过关键词匹配新需求'}</div></details>`}
        ${r.pages.length?`<details class="kn-group"><summary>相关页面 <span>${r.pages.length}</span></summary><div class="kn-tags">${r.pages.map(p=>`<a href="#assets/page/cn.gov.pbc.dcep/${encodeURIComponent(p)}">${esc(p)}</a>`).join('')}</div></details>`:''}
        <details class="kn-group" open><summary>专项已知问题 <span>${linked.length}</span></summary>${issues(linked)||'<small>暂无专项问题</small>'}</details>
      </section>`;
      if(canEdit)$('#kn-edit').onclick=()=>editor(r);
      if(r.pos&&canEdit){
        const form=$('#pos-target'),env=form.elements.environment,name=form.elements.merchant;
        const read=form.querySelector('[type=button]'),save=form.querySelector('[type=submit]'),info=form.querySelector('[role=status]');
        env.onchange=()=>{
          name.value=env.value===r.pos.environment?r.pos.merchant:'';
          $('#pos-names').replaceChildren();
          info.textContent='请选择 '+env.value+' 环境下的商户。';
        };
        read.onclick=async()=>{
          read.disabled=save.disabled=env.disabled=true;
          info.textContent='正在读取 '+env.value+' 商户…';
          try{
            const {username,password}=form.elements;
            const {names}=await workPost('knowledge',{action:'posMerchants',environment:env.value,username:username.value,password:password.value});
            username.value=password.value='';
            board.posReady=true;
            form.querySelector('details').open=false;
            form.querySelector('summary').textContent='已提供平台凭据 · 更换账号';
            form.querySelector('datalist').replaceChildren(...names.map(n=>new Option(n,n)));
            info.textContent='已读取 '+names.length+' 个唯一商户。点击商户全名选择或搜索。';
            name.focus();name.select();
          }catch(e){info.textContent=e.message;}
          finally{read.disabled=save.disabled=env.disabled=false;}
        };
        form.onsubmit=async e=>{
          e.preventDefault();
          if(form.elements.username.value||form.elements.password.value){read.click();return;}
          save.disabled=read.disabled=true;
          try{
            await workPost('knowledge',{...r,version:board.version,pos:{environment:env.value,merchant:name.value.trim()}});
            selected=r.id;query='';
            await navigateTo({tab:'assets',group:selected},'replace');
            $('#pos-target [role=status]').textContent='已保存。执行前会重新核实商户，旧确认已失效。';
          }catch(err){info.textContent=err.message;save.disabled=read.disabled=false;}
        };
      }
      $('#kn-probe').onsubmit=async e=>{
        e.preventDefault();
        const field=$('#kn-input'),out=$('#kn-hit'),button=e.currentTarget.querySelector('button');
        const value=field.value.trim(),m=value.match(/^(?:case-?)?(\d{1,3})(-[a-z0-9-]+)?$/i);
        if(!value||/[\d０-９](?:[ -]?[\d０-９]){5}|https?:|@|[<>]/i.test(value)){out.textContent='请输入不含账号、密码或链接的案例描述。';return;}
        let id='';
        if(m){
          const key='CASE-'+m[1].padStart(3,'0');
          id=rules.flatMap(x=>x.cases).find(x=>m[2]?x===key+m[2].toUpperCase():x===key||x.startsWith(key+'-'));
          if(!id){out.textContent='该编号尚未关联业务规则。';return;}
        }else if(/^(DCEP|SMOKE|CHECK)-/i.test(value))id=value.toUpperCase();
        button.disabled=true;
        try{
          const k=await api('/api/context?'+new URLSearchParams(id?{flow:id}:{task:value}));
          out.innerHTML=k.rules.length?(k.problem?`<p class="kn-pending">${esc(k.problem)}</p>`:'')+block(k,'命中 '+k.rules.length+' 条规则'):'没有匹配的业务规则。';
          const d=out.querySelector('details');if(d)d.open=true;
        }catch(err){out.textContent=err.message;}finally{button.disabled=false;}
      };
    }
    function editor(r){
      const form=document.createElement('form');
      form.className='card kn-edit';
      const inputs={...(!r?{id:'英文编号，如 bill-query'}:{}),title:'规则名称',terms:'关键词，按逗号分隔',avoid:'排除词（可选，按逗号分隔）',...fields,source:'依据，如复核记录或需求版本'};
      form.innerHTML=`<h2>${r?'编辑规则':'新增规则'}</h2><p>先用关键词匹配业务，再按排除词提示错误的验证方式。保存到本地，不会增加执行权限或改写历史报告。</p>
        ${Object.entries(inputs).map(([key,name])=>`<label>${name}${key in fields?`<textarea rows="2" maxlength="260" required name="${key}">${esc(r?.[key]||'')}</textarea>`:`<input name="${key}" ${key==='avoid'?'':'required'} maxlength="${key==='title'||key==='id'?48:260}" value="${esc(['terms','avoid'].includes(key)?r?.[key]?.join('，')||'':r?.[key]||'')}">`}</label>`).join('')}
        ${!r?`<details><summary>关联页面（可选）</summary><div class="kn-tags">${board.pages.map(p=>`<label><input type="checkbox" name="pages" value="${esc(p)}">${esc(p)}</label>`).join('')}</div></details>`:''}
        <p role="alert"></p><button class="primary">保存规则</button> <button class="chip" type="button">取消</button>`;
      body.replaceChildren(form);form.querySelector('input').focus();
      form.querySelector('button[type=button]').onclick=index;
      form.onsubmit=async e=>{
        e.preventDefault();
        const fd=new FormData(form),data=Object.fromEntries(fd),button=form.querySelector('button.primary');
        for(const key of ['terms','avoid'])data[key]=data[key].split(/[,，、]/).map(t=>t.trim()).filter(Boolean);
        button.disabled=true;
        try{
          const saved=await workPost('knowledge',{...data,id:r?.id||data.id,create:!r,pages:fd.getAll('pages'),version:board.version});
          query='';selected=saved.id;
          await navigateTo({tab:'assets',group:selected},'replace');
          const head=$('.kn-head');
          if(head)head.insertAdjacentHTML('afterend','<p role="status">规则已保存，后续检索和质检使用新版本。</p>');
        }catch(err){form.querySelector('[role=alert]').textContent=err.message;button.disabled=false;}
      };
    }
    $('#kn-search').oninput=e=>{query=e.target.value;index();};
    if(canEdit)$('#kn-new').onclick=()=>editor(null);
    list.onclick=e=>{
      const b=e.target.closest('[data-rule]');if(!b)return;
      selected=b.dataset.rule;
      openRoute.group=selected;history.replaceState(openRoute,'',url(selected));index();
    };
    index();
  }
  return {block,report,draw};
})();
