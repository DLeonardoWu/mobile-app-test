// 报告展示用词。只翻译已知的动作、定位器和断言，保留断言中的业务原文。
const reportText = (() => {
  const names = {
    tap:'点击',wait:'等待',back:'返回上一页',swipe:'滑动',scrollUntil:'滚动查找',calendarDay:'选择日期',
    dismiss:'关闭弹窗',input:'输入',assert:'检查结果',navigation:'页面操作',route:'页面跳转',
    sit:'测试环境操作','sit-pair':'测试钱包往返操作',manual:'手工记录',arrive:'到达',
    left:'向左',right:'向右',up:'向上',down:'向下',
    home:'钱包首页',card_back:'钱包背面',wallet_top:'钱包管理',wallet_info:'钱包信息',identity:'实名信息',
    identity_policy:'个人信息保护政策',transactions:'交易记录',transaction_detail:'交易详情',feedback:'问题反馈',my:'我的',settings:'更多设置',
    offline_error:'设备离线',network_error:'网络连接失败',
    H5Activity:'交易网页',DcepWebActivity:'应用内网页',MainActivity:'应用首页',RechargeWalletActivity:'充钱包页面',
    main_front_iv_top_org_bg:'钱包正面机构区域',main_back_bottom_tv_return_front:'回到钱包正面',
    ll_pay_and_collect:'收付款入口',main_front_ll_org_info:'钱包所属机构',nav_my_item:'我的',
    web_view:'网页内容区',nav_home_item:'首页',cl_main_no_wallet:'未开通钱包提示',
    main_back_iv_top_logo:'钱包背面机构标识',main_cv_qr_code:'收款码',title_left_ly:'左上角返回按钮',
    ll_charge:'充钱包',recharge_input_edit:'充值金额输入框',iv_welcome_page_cancel:'关闭欢迎页',
    ll_transfer:'转钱',common_view_decp_account_et:'登录账号输入框',ll_to_bank:'转银行卡',
    deposit_et_amount:'转出金额输入框',deposit_ll_card_name_group:'收款银行卡',
    cl_me_wallet_manager:'软钱包管理',tv_me_phone:'账号手机号',recharge_wallet_name:'充值钱包名称',
    recharge_footer:'充值页面底部',main_back_rv_function:'钱包功能列表',
    status:'交易状态',date:'日期',maskedName:'脱敏姓名',maskedId:'脱敏证件号',
    id:'控件编号',text:'文字',desc:'控件描述',textContains:'包含文字',className:'控件类型',
  };
  const facts = {
    text_visible:'页面显示文字',text_absent:'页面未显示文字',text_contains:'页面文字包含',text_contain:'页面文字包含',
    element_present:'控件已显示',value_equals:'值等于',activity_equals:'当前页面为',document_body:'检查协议正文',
    transaction_period:'核对交易日期范围',rows_start_with:'每笔交易名称开头为',field_format:'核对字段格式',
    business_check:'业务核对',sit_check:'测试环境核对',manual_check:'人工检查',
  };
  const lookup=(dict,key)=>Object.hasOwn(dict,key)?dict[key]:key;
  const label=key=>lookup(names,key);
  function target(value){
    const s=String(value??'');
    const id=s.match(/^(?:[\w.]+:)?id\/([\w]+)$/);
    if(id)return Object.hasOwn(names,id[1])?names[id[1]]:'页面控件（'+id[1]+'）';
    return label(s);
  }
  function operation(value){
    const [cmd,...args]=String(value||'').trim().split(/\s+/);
    if(/^input\(/.test(cmd))return '输入内容';
    if(!Object.hasOwn(names,cmd)&&cmd!=='到达')return target(value);
    if(cmd==='wait'&&args[0]==='消失')return '等待“'+target(args.slice(1).join(' '))+'”消失';
    const direction=['up','down','left','right'].includes(args[0])?label(args.shift()):'';
    const index=/^第\d+项$/.test(args.at(-1))?'（'+args.pop()+'）':'';
    const name=target(args.join(' '));
    return direction+label(cmd)+(name?'“'+name+'”':'')+index;
  }
  const route=text=>String(text||'').split(/\s*→\s*/).map(label).join(' → ');
  function action(step){
    if(!step.anchor)return operation(step.action);
    const match=step.anchor.match(/^(\w+)="(.*)"$/);
    return match?label(match[1])+'“'+target(match[2])+'”':target(step.anchor);
  }
  function assertion({fact,value}){
    const s=String(value??'');
    let v=s;
    if(fact==='field_format')v=s.replace(/ \((\w+)\)$/,(_,format)=>'（'+label(format)+'）');
    if(['activity_equals','element_present'].includes(fact))v=target(s);
    if(fact==='business_check'||fact==='sit_check'||fact==='manual_check')return lookup(facts,fact)+' · '+v;
    return lookup(facts,fact)+(v?'“'+v+'”':'');
  }
  function message(value){
    return String(value||'').replace(/\b([a-z_]+)=([^,，；\n]+)/g,(m,fact,v)=>
      Object.hasOwn(facts,fact)?assertion({fact,value:v}):m);
  }
  function heading(id,title,name,run){
    if(!id)return name||run;
    const fallback=String(name||'').trim();
    const sub=title||(fallback.startsWith(id)?fallback.slice(id.length).replace(/^[\s·:：-]+/,''):fallback);
    return id+(sub&&sub!=='replay'?' · '+sub:'');
  }
  // 原表有些标题只有“改密”等泛称，需要和业务模块一起读。
  function targetTitle(row){
    return [row.id,row.module,row.title].filter(Boolean).join(' · ');
  }
  function criteria(row){
    return [['细化表第 '+row.line+' 行',row.title],['桌面表同号标题（与功能点错位）',row.desktopTitle],['功能点',row.feature],['原表差异',row.sourceConflict],['当前验收口径',row.criterion],['前置条件',row.prerequisite],['入口',row.entry],['原表预期',row.expected],['注意事项',row.caution]].filter(([,v])=>v);
  }
  return {heading,targetTitle,criteria,route,operation,action,assertion,message};
})();
