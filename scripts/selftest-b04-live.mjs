import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const root=mkdtempSync(join(tmpdir(),'b04-live-'));
Object.assign(process.env,{MTEST_ADB:join(root,'disabled'),MTEST_ASSETS_DIR:join(root,'assets'),MTEST_REPORTS_DIR:root,MTEST_DATA_FILE:join(root,'data.yaml')});
try{
  const {LiveBook,pinForTest}=await import('../src/b04Book.ts');
  const {assertDraft,liveDelta,liveRecipient,dismissRejection,confirmedDepositCard,confirmPinPage,transferResult}=await import('../src/b04Live.ts');
  const {pinRejection}=await import('../src/openingEvent.ts');
  const {SitDevice}=await import('../src/sitDevice.ts');
  const {livePlans}=await import('../src/b04Plan.ts');
  const {sitApp,sitSource}=await import('../src/sitPlan.ts');
  const {planBatch}=await import('../src/batch.ts');
  const pay='CASE-072-PAY',other='CASE-124-CROSS',wrong='CASE-389-TRANSFER',charge='CASE-390-CHARGE',deposit='CASE-391-DEPOSIT';
  const payer='0201000000000001',peer='0111000000000825',bank='兴业银行';
  const account=(id,walletId)=>({id,verified:true,app:sitApp,env:'sit',kind:'account',fields:{walletId,phone:'10000001234',bank:'浙商银行'}});
  {
    const {dedicatedReceiver}=await import('../src/b04Live.ts');
    const src=account('sit-round8-01','0201000000005486'),dst=account('sit-fresh-01f469ca-c46','0201000000008403');
    src.fields.walletLevel='四类';
    dst.skip=true;
    Object.assign(dst.fields,{phone:'10000001235',walletLevel:'四类',walletState:'正常',freshRun:'run-1798160393255-13724-1'});
    const batch='batch-20261225-0a0b0c0d';
    delete process.env.MTEST_073_RECEIVER;
    assert.ok(!dedicatedReceiver('CASE-073',src,dst,batch));
    process.env.MTEST_073_RECEIVER=batch+':5486:8403:1';
    assert.ok(dedicatedReceiver('CASE-073',src,dst,batch));
    assert.ok(!dedicatedReceiver('CASE-073',src,dst,batch+'0'));
    assert.ok(!dedicatedReceiver('CASE-074',src,dst,batch));
    assert.ok(!dedicatedReceiver('CASE-073',src,{...dst,verified:false},batch));
    assert.ok(!dedicatedReceiver('CASE-073',src,{...dst,fields:{...dst.fields,walletState:'已挂失'}},batch));
    assert.ok(dst.skip);
    delete process.env.MTEST_073_RECEIVER;
  }
  const a=account('a',payer),origin=account('sit-zhengkun',peer);
  const dest={...account('sit-b04-xingye-0825',peer),kind:'receiver',fields:{bank,walletId:peer,ownerRef:origin.id}};
  const write=d=>writeFileSync(process.env.MTEST_DATA_FILE,JSON.stringify({version:'2.0',items:[a,origin,d]}));
  write(dest);assert.equal(liveRecipient(other,a).fields.walletId,peer);
  for(const item of [{...dest,env:'stable'},{...dest,verified:false},{...dest,fields:{...dest.fields,walletId:'0111999999990825'}},{...dest,skip:true}]){
    write(item);assert.throws(()=>liveRecipient(other,a));
  }
  write(dest);
  for(const id in livePlans){
    const c=sitSource(id);
    assert.ok(c.steps.some(s=>s.id==='verify'));
    assert.ok(c.steps.some(s=>s.id==='exercise'));
    assert.ok(!JSON.stringify(c).includes('所需历史凭证'));
    const missing=planBatch({app:sitApp,ids:[id],confirmSit:true,retries:0,web:true})[0];
    assert.equal(missing.status,'blocked');
    const hold=(await import('../src/caseDisposition.ts')).disposition(id);
    if(hold)assert.equal(missing.reason,hold.reason);
    else assert.match(missing.reason,/单独确认/);
    assert.equal(planBatch({app:sitApp,ids:[id],confirmSit:true,confirmBusiness:id,retries:1,web:true})[0].status,'blocked');
  }
  const u=Object.create(SitDevice.prototype);
  u.focus=sitApp+'/TransferEnterAmountActivity';
  const row=(id,label)=>({id,label,attrs:{}});
  {
    const {assertTrialDraft,trialAccount}=await import('../src/b12Live.ts');
    const {liveLedger,liveCents}=await import('../src/b04Plan.ts');
    const {phoneTrial,memoTrial,scanTrial}=await import('../src/b12Plan.ts');
    for(const n of [123,128,129,130,131,132,133,134,135,136]){
      const id='CASE-'+n,steps=livePlans[id].steps.map(s=>s[0]);
      assert.equal(liveLedger(id),'b12-live');
      assert.equal(liveCents(id),1);
      assert.equal(steps.includes('received'),phoneTrial(id)||memoTrial(id)||scanTrial(id));
      assert.equal(steps.includes('restore-phone'),phoneTrial(id));
      assert.equal(steps.includes('memo'),memoTrial(id));
      assert.ok(steps.indexOf('exercise')<steps.indexOf('proof')&&steps.at(-1)==='return');
    }
    const {firstPhoto,scanDraft,scanCashier,expiryNotice}=await import('../src/scanTransfer.ts');
    const gallery='<hierarchy><node package="com.android.providers.media.module" text="最近" bounds="[0,0][300,50]"/>'+
      '<node package="com.android.providers.media.module" class="android.widget.FrameLayout" content-desc="拍摄于 2026年12月28日 下午10:02" clickable="true" bounds="[0,320][360,680]"/></hierarchy>';
    const epoch=Date.UTC(2026,11,28,14,2,48)/1000;
    const {merchantPoint}=await import('../src/merchantScan.ts');
    assert.throws(()=>merchantPoint(gallery,Buffer.from('not-an-image')),/未在可见相册/);
    assert.throws(()=>merchantPoint(gallery.replaceAll('com.android.providers.media.module','other'),Buffer.alloc(0)),/相册无/);
    assert.deepEqual(firstPhoto(gallery,epoch),[180,500]);
    assert.throws(()=>firstPhoto(gallery,epoch+80));
    assert.throws(()=>firstPhoto(gallery.replace('最近','收藏'),epoch));
    assert.throws(()=>firstPhoto(gallery.replace('[0,320]','[360,320]'),epoch));
    const pair=gallery.replace('</hierarchy>','<node package="com.android.providers.media.module" class="android.widget.FrameLayout" content-desc="拍摄于 2026年12月28日 下午10:01" clickable="true" bounds="[364,320][724,680]"/></hierarchy>');
    assert.deepEqual(firstPhoto(pair,epoch-65,epoch),[544,500]);
    assert.throws(()=>firstPhoto(gallery,epoch-65,epoch));
    assert.throws(()=>firstPhoto(pair,epoch-20,epoch));
    assert.throws(()=>firstPhoto(pair,epoch-175,epoch));
    const scan=Object.create(SitDevice.prototype);
    scan.nodes=[row('','已过期，请提示对方刷新二维码'),row('','重新扫码')];
    assert.ok(expiryNotice(scan));
    scan.nodes.push(row('','立即转钱'));assert.ok(!expiryNotice(scan));
    scan.nodes=[row('','网络已过期'),row('','重新扫码')];assert.ok(!expiryNotice(scan));
    scan.focus=sitApp+'/ScanTransferMoneyActivity';
    const base=['转钱包','已实名','个人钱包','收钱方是浙商银行钱包'].map(t=>row('',t))
      .concat(row('tv_transfer_money_wallet_nickname','浙商银行钱包'));
    scan.nodes=base.concat(row('tv_transfer_money_fixed_amount','0.01'),row('btn_transfer_money_confirm','确认付钱'));
    scanDraft(scan,true);
    assert.throws(()=>scanDraft(scan,false));
    scan.nodes.at(-2).label='0.10';
    assert.throws(()=>scanDraft(scan,true));
    scan.nodes=base.concat({id:'et_transfer_money_editable_amount',label:'',attrs:{focused:'true'}},row('','正在编辑，请输入金额'));
    scanDraft(scan,false);
    assert.throws(()=>scanDraft(scan,true));
    scan.nodes.at(-2).label='0.01';
    scan.nodes.at(-1).label='正在编辑，0.01元';
    scanDraft(scan,false,true);
    scan.focus=sitApp+'/CashierMainActivity';
    const payer={fields:{phone:'10000009001'}};
    scan.nodes=Object.entries({cashier_payee_name:'向 浙商银行钱包 付款',cashier_main_amount:'0.01',
      cashier_tv_payer_wallet_name:'浙商银行钱包',cashier_tv_payer_wallet_id:'(9001)',
      cashier_tv_payer_wallet_extra:'可用 4.10 元',cashier_main_bt_next:'立即转钱'}).map(([k,v])=>row(k,v));
    scanCashier(scan,payer,410);
    assert.throws(()=>scanCashier(scan,payer,409));
    assert.throws(()=>scanCashier(scan,{fields:{phone:'10000009002'}},410));
    assert.throws(()=>scanCashier(scan,payer,410,true));
    scan.nodes.push(row('cashier_main_cl_pwd_root_view','请输入钱包支付密码'),row('cashier_pwd_password_input','密码输入栏'),row('cashier_pwd_amount','0.01'));
    scanCashier(scan,payer,410,true);
    scan.nodes.at(-1).label='1.00';
    assert.throws(()=>scanCashier(scan,payer,410,true));
    scan.nodes.at(-1).label='0.01';
    scan.nodes.push(row('','储蓄卡'));
    assert.throws(()=>scanCashier(scan,payer,410,true));
    const from=account('sit-round8-01','0201000000005486'),to=account('sit-huangpeng','9900990099006962');
    Object.assign(from.fields,{walletLevel:'四类',walletState:'正常'});
    Object.assign(to.fields,{walletLevel:'二类',phone:'10000009999'});
    const device=Object.create(SitDevice.prototype);
    device.accounts=[from,to];
    assert.equal(trialAccount(device,'5486'),from);
    assert.equal(trialAccount(device,'6962'),to);
    device.accounts.push({...to,id:'duplicate'});
    assert.throws(()=>trialAccount(device,'6962'));
    device.focus=sitApp+'/TransferEnterAmountActivity';
    device.nodes=['收款钱包','立即转钱','已实名'].map(t=>row('',t)).concat([
      row('transfer_item_payee_wallet_cl','浙商银行'),
      row('transfer_item_payee_wallet_id_tv','100******99'),
      row('transfer_item_phone_recommend_tv','100 0000 9999'),
      row('transfer_item_payer_wallet_cl','浙商银行'),
      row('transfer_item_payer_wallet_name_tv','钱包(1234)'),
      row('transfer_item_payer_wallet_extra_info_tv','余额 0.02 元')
    ]);
    assertTrialDraft(device,from,to,2,true);
    assert.throws(()=>assertTrialDraft(device,from,to,1,true));
    device.one('#transfer_item_phone_recommend_tv').label='100 0001 9999';
    assert.throws(()=>assertTrialDraft(device,from,to,2,true));
  }
  {
    const {packetDraft}=await import('../src/b13Draft.ts');
    const b=account('sit-round8-01','0201000000005486');
    const ui=Object.create(SitDevice.prototype);
    ui.focus=sitApp+'/SendRedPacketActivity';
    const phone=row('et_exclusive_red_packet_account','发给谁 '+b.fields.phone);
    const tab={...row('tv_red_packet_navigation_tab','专属红包'),attrs:{selected:'true'}};
    const sum=row('tv_exclusive_red_packet_total_amount','0.01');
    ui.nodes=[row('','红包规则'),row('','群红包'),tab,phone,sum,row('et_exclusive_red_packet_amount','0.01'),
      row('','红包总金额0.01元'),{...row('btn_send_exclusive_red_packet','塞进红包'),attrs:{enabled:'true'}}];
    packetDraft(ui,b);
    sum.label='0.10';assert.throws(()=>packetDraft(ui,b));sum.label='0.01';
    tab.attrs.selected='false';assert.throws(()=>packetDraft(ui,b));tab.attrs.selected='true';
    phone.label='发给谁 10000011234';assert.throws(()=>packetDraft(ui,b));
    const {liveLedger,liveCents}=await import('../src/b04Plan.ts');
    const {packetParties}=await import('../src/b13Plan.ts');
    const {verifyCash,verifyAuth,verifyGift}=await import('../src/b13Live.ts');
    assert.deepEqual(packetParties('CASE-144'),['6848','6962']);
    assert.ok(livePlans['CASE-144'].steps.some(s=>s[0]==='funding'));
    assert.deepEqual(livePlans['CASE-143'].steps.slice(-3).map(s=>s[0]),['proof','refund','return']);
    assert.ok(!livePlans['CASE-143'].steps.some(s=>s[0]==='receive'));
    for(const n of [141,145,150,151]){
      const id='CASE-'+n;
      assert.equal(liveLedger(id),'b13-exclusive-live');
      assert.equal(liveCents(id),100);
      assert.deepEqual(packetParties(id),n===151?['5486','6848']:n===150?['6848','5486']:['6848','6962']);
      assert.deepEqual(livePlans[id].steps.slice(-4).map(s=>s[0]),['proof','receive','income','return']);
    }
    ui.focus=sitApp+'/MainActivity';
    ui.nodes=[row('tv_c2c_red_packet_title','红包来自：浙商银行钱包'),row('tv_c2c_red_packet_blessing','15188888'),
      row('iv_normal_c2c_redpacket_open','打开红包'),row('','关闭红包'),row('','领取说明')];
    verifyGift(ui,b,'15188888');
    assert.throws(()=>verifyGift(ui,b,'15188889'));
    ui.nodes[0]=row('tv_c2c_red_packet_title_vertical','红\n包\n来\n自··测试甲');
    verifyGift(ui,{fields:{name:'测试甲'}},'');
    assert.throws(()=>verifyGift(ui,{fields:{name:'测试乙'}},''));
    ui.focus=sitApp+'/CashierMainActivity';
    ui.nodes=[row('cashier_payee_name','发专属红包'),row('cashier_main_amount_group','1.00元'),
      row('cashier_main_amount','1.00'),row('cashier_main_currency_flag','¥'),
      row('cashier_tv_payer_wallet_name','浙商银行钱包'),row('cashier_tv_payer_wallet_id','(1234)'),
      row('cashier_tv_payer_wallet_extra','可用 2.00元'),row('cashier_main_bt_next','立即付钱')];
    verifyCash(ui,b,200);
    assert.throws(()=>verifyCash(ui,b,201));
    assert.throws(()=>verifyAuth(ui,b,200));
    ui.nodes.push(row('cashier_main_cl_pwd_root_view',''),row('','请输入钱包支付密码'),
      row('cashier_amount_group','1.00元'),row('cashier_pwd_amount','1.00'),row('cashier_pwd_password_input','密码输入栏'));
    verifyAuth(ui,b,200);
    ui.nodes.push(row('','储蓄卡'));assert.throws(()=>verifyAuth(ui,b,200));ui.nodes.pop();
    ui.one('#cashier_pwd_amount').label='1.01';
    assert.throws(()=>verifyAuth(ui,b,200));

    const linked={id:'sit-yujianping',fields:{...b.fields,walletId:'0000000000006848',cardNo:'0000000000009876'}};
    ui.nodes=ui.nodes.slice(0,8);
    ui.one('#cashier_tv_payer_wallet_extra').label='可用 0.30元，可充钱并支付';
    verifyCash(ui,linked,30,true);
    assert.throws(()=>verifyCash(ui,linked,0,true));
    assert.throws(()=>verifyCash(ui,linked,0,false));
    assert.throws(()=>verifyAuth(ui,linked,30,true));
    ui.focus=sitApp+'/CashierRechargeActivity';
    ui.nodes=[row('cashier_recharge_payee_name','发专属红包'),row('cashier_recharge_amount_group','1.00元'),
      row('cashier_recharge_amount','1.00'),row('cashier_recharge_wallet_nickname','浙商银行钱包'),
      row('cashier_recharge_wallet_balance_available','可用 0.30元'),row('cashier_recharge_tv_with_card_balance_diff_hint','余额不足，还需 0.70元'),
      row('cashier_recharge_bt_with_card_next','立即付钱'),row('cashier_recharge_tv_choose_card','浙商银行储蓄卡(9876)'),
      row('cashier_recharge_pwd_view_input',''),row('','请输入钱包支付密码'),row('cashier_amount_group','1.00元'),
      row('cashier_pwd_amount','1.00'),row('cashier_pwd_password_input','密码输入栏')];
    verifyAuth(ui,linked,30,true);
    const panel=ui.one('#cashier_recharge_pwd_view_input');panel.id='cashier_main_cl_pwd_root_view';
    assert.throws(()=>verifyAuth(ui,linked,30,true));panel.id='cashier_recharge_pwd_view_input';
    for(const v of [0,31,100])assert.throws(()=>verifyAuth(ui,linked,v,true));
    for(const [id,value] of [['cashier_recharge_tv_choose_card','浙商银行储蓄卡(9875)'],
      ['cashier_recharge_tv_with_card_balance_diff_hint','余额不足，还需 0.99元'],['cashier_recharge_payee_name','发群红包'],
      ['cashier_recharge_wallet_balance_available','可用 1.00元'],['cashier_pwd_amount','1.01']]){
      const node=ui.one('#'+id),prev=node.label;
      node.label=value;assert.throws(()=>verifyAuth(ui,linked,30,true));node.label=prev;
    }
  }
  {
    const {chargePreview,openChooser,confirmChargeChoice}=await import('../src/scenarioDraft.ts');
    const {saveKb}=await import('../src/kb.ts');
    const ui=Object.create(SitDevice.prototype);
    saveKb({app:sitApp,name:'amount',screen:ui.calibration.screen,keys:{'0':[330,2100],'.':[120,2100],'1':[120,1700]}});
    const s={id:'CASE-099',ui,target:{fields:{cardNo:'1234567890123456'}},captureCheckpoint(){}};
    ui.expectHome=ui.front=ui.refresh=async()=>{};
    ui.openBack=async()=>{
      ui.focus=sitApp+'/H5Activity';
      ui.nodes=['银行卡管理','银行卡扣款管理','+ 绑定银行卡','浙商银行,储蓄卡,尾号8888','浙商银行,储蓄卡,尾号3456'].map(x=>row('',x));
    };
    const panel=tail=>[
      row('recharge_confirm_amount','¥0.01'),row('recharge_confirm_card_name','浙商银行储蓄卡'),
      row('recharge_confirm_card_num','('+tail+')'),row('recharge_confirm_card_selector_group','浙商银行储蓄卡尾号(8888)'),
      row('recharge_confirm_card_selector_name','银行卡'),
      {...row('recharge_confirm_card_selector','银行卡浙商银行储蓄卡(8888)'),attrs:{clickable:'true'}},
      {...row('recharge_confirm_btn_ok','确定'),attrs:{enabled:'true'}}];
    let active='3456';
    ui.tap=async key=>{
      if(key==='银行卡管理'||key==='返回'||key==='#recharge_confirm_card_selector')return;
      if(key==='#ll_charge'){
        ui.focus=sitApp+'/RechargeWalletActivity';
        ui.nodes=[row('','充钱包'),row('recharge_footer','浙商银行'),
          {...row('recharge_input_edit',''),attrs:{focused:'true'}},{...row('recharge_btn_next_1','下一步'),attrs:{enabled:'false'}}];
      }else if(key==='#recharge_btn_next_1')ui.nodes=panel('8888');
      else if(key==='#recharge_confirm_card_selector_name'){
        ui.nodes=[row('','请选择银行卡'),row('common_view_picker_iv_back_arrow','返回'),
          ...['8888','3456'].map(t=>row('common_view_picker_item_tv_name','浙商银行储蓄卡（'+t+'）')),
          row('','null浙商银行储蓄卡（'+active+'）已选中')];
      }else if(key==='#common_view_picker_iv_back_arrow')ui.nodes=panel('3456');
      else assert.fail('不应提交付款或选择其他选项');
    };
    ui.keys=async()=>{ui.nodes[2].label='0.01';ui.nodes[3].attrs.enabled='true';};
    await chargePreview(s);await openChooser(s);
    ui.nodes=panel('3456');
    const verify=await confirmChargeChoice(s);
    assert.equal(verify(),true);
    ui.one('#recharge_confirm_card_num').label='(8888)';
    assert.throws(verify);
    ui.nodes=panel('3456');
    ui.one('#recharge_confirm_card_selector_group').label='浙商银行储蓄卡尾号(7777)';
    await assert.rejects(confirmChargeChoice(s));
    ui.nodes=panel('3456');active='8888';
    await assert.rejects(confirmChargeChoice(s));
  }
  u.nodes=[row('transfer_item_payee_wallet_cl','兴业银行个人钱包'),row('transfer_item_payee_wallet_id_tv','0111********0825'),
    row('','未实名'),row('','立即转钱'),row('transfer_item_payer_wallet_cl','浙商银行'),
    row('transfer_item_payer_wallet_name_tv','浙商银行(1234)'),row('transfer_item_payer_wallet_extra_info_tv','余额 38.93 元')];
  assertDraft(u,a,dest,3893);
  assert.throws(()=>assertDraft(u,a,dest,3894));
  for(const [idx,bad] of [[0,'浙商银行'],[1,'0111********0826'],[4,'兴业银行'],[5,'浙商银行(1235)'],[6,'余额38.93元，可从银行卡补足']]){
    const saved=u.nodes[idx].label;u.nodes[idx].label=bad;assert.throws(()=>assertDraft(u,a,dest,3893));u.nodes[idx].label=saved;
  }
  for(const before of [1,150,5210,60455]){
    liveDelta(before,before,true);liveDelta(before,before-1,false);
    assert.throws(()=>liveDelta(before,before-1,true));assert.throws(()=>liveDelta(before,before,false));
    assert.throws(()=>liveDelta(before,before-2,false));
  }
  assert.ok(pinRejection.test('支付密码输入有误，请重试'));
  for(const label of ['请输入钱包支付密码','短信验证码错误','支付成功','登录密码有误','未发生支付密码错误','其他错误'])assert.ok(!pinRejection.test(label));
  const message='支付密码输入有误，请重试';
  const dialog=()=>[row('common_view_layout_dialog_default_dialog_title',message),row('common_view_layout_dialog_default_tv_cancel','忘记密码'),row('common_view_layout_dialog_default_tv_ok','重新输入')];
  let dismissed=0;
  u.tap=async(key,marker)=>{assert.equal(key,'#common_view_layout_dialog_default_tv_ok');assert.equal(marker,message);dismissed++;u.nodes=[row('','请输入钱包支付密码')]};
  u.wait=async label=>assert.ok(u.has(label));
  u.keys=()=>assert.fail('不允许再输入');
  for(const [index,bad] of [[0,'支付密码已锁定'],[0,'短信验证码有误'],[1,'取消'],[2,'确认支付']]){
    u.nodes=dialog();u.nodes[index].label=bad;
    await assert.rejects(dismissRejection(u,u.focus));
  }
  u.nodes=dialog();await assert.rejects(dismissRejection(u,'其他页面'));
  assert.equal(dismissed,0);await dismissRejection(u,u.focus);assert.equal(dismissed,1);
  const recharge=sitApp+'/.recharge.activity.RechargePwdActivity';
  u.focus=recharge.replace('PwdActivity','WalletActivity');u.nodes=dialog();
  await assert.rejects(dismissRejection(u,sitApp+'/.DepositActivity'));
  const dismiss=u.tap;
  u.tap=async(...args)=>{await dismiss(...args);u.focus=recharge};
  await dismissRejection(u,recharge);assert.equal(dismissed,2);
  u.focus=sitApp+'/.DepositActivity';
  for(const tail of ['6400','5918']){
    u.nodes=[row('','转银行卡'),row('deposit_ll_card_name_group','浙商银行储蓄卡尾号('+tail+')'),row('deposit_tv_card_number',tail)];
    assert.equal(confirmedDepositCard(u,['5918','6400']),tail);
    for(const wrong of [['5918'],['6400','6400'],['5918','1234']])assert.throws(()=>confirmedDepositCard(u,wrong));
    u.nodes[1].label='其他储蓄卡尾号'+tail;
    assert.throws(()=>confirmedDepositCard(u,['5918','6400']));
  }
  // 指纹引导只能点关闭。禁止打开指纹，禁止在收款机构确认之前把别的结果认成一分交易。
  const result=Object.create(SitDevice.prototype);
  result.focus=sitApp+'/.cashier.activity.CashierResultActivity';
  result.nodes=[row('verification_intro_finish','关闭'),row('','指纹支付'),row('verification_intro_start_btn','开启')];
  let closures=0;
  result.tap=async(key,hint)=>{
    assert.equal(key,'#verification_intro_finish');assert.equal(hint,'指纹支付');
    closures++;result.nodes=[row('','转钱包成功'),row('','完成'),row('','¥ 0.01')];
  };
  result.refresh=async()=>{};
  result.nodes[0].label='确认';
  await assert.rejects(transferResult(result));assert.equal(closures,0);
  result.nodes[0].label='关闭';
  await transferResult(result);assert.equal(closures,1);
  await transferResult(result);assert.equal(closures,1);
  result.nodes[2].label='0.10';await assert.rejects(transferResult(result));
  const one=new LiveBook(wrong,'r1',payer);
  one.reserve(31);
  assert.throws(()=>one.reserve(31));assert.throws(()=>one.settle(30,'no'));
  assert.throws(()=>new LiveBook(pay,'r2',peer).check());
  one.settle(31,'same rows');
  assert.throws(()=>new LiveBook(charge,'r2',payer).check());
  assert.throws(()=>new LiveBook(deposit,'r2',payer).check());
  assert.throws(()=>new LiveBook(wrong,'r3',peer).check());
  new LiveBook(charge,'r4',peer).check();
  const transfer=new LiveBook(other,'r5',payer);
  transfer.reserve(45);assert.throws(()=>transfer.settle(45,'same'));
  transfer.settle(44,'receipt');assert.throws(()=>new LiveBook(other,'r6',peer).check());
  u.nodes=[row('','修改支付密码'),row('','确认6位支付密码'),row('','请再次输入支付密码'),row('payPwdView','密码输入栏')];
  u.focus=sitApp+'/.setting.activity.SetPwdActivity';assert.ok(!confirmPinPage(u));
  u.focus=sitApp+'/.setting.activity.SetPwdConfirmActivity';assert.ok(confirmPinPage(u));
  u.nodes[3].label+='，当前输入1位';assert.ok(!confirmPinPage(u));
  const ch=new LiveBook(pay,'r7',payer);
  const pin=pinForTest('123456');assert.notEqual(pin,'123456');assert.match(pin,/^\d{6}$/);
  ch.reserve(44);ch.keepPin(pin);assert.ok(existsSync(ch.recovery));
  assert.throws(()=>ch.claimTransfer(45));ch.claimTransfer(44);assert.throws(()=>ch.claimTransfer(44));
  assert.throws(()=>ch.settle(43,'test'));ch.restored();assert.ok(!existsSync(ch.recovery));
  ch.settle(43,'receipt');
  const {liveLedger}=await import('../src/b04Plan.ts');
  assert.equal(liveLedger(pay),'b07-live');
  assert.equal(liveLedger(other),'b04-live');
  {
    const {liveCents}=await import('../src/b04Plan.ts');
    const {limitPrompt}=await import('../src/b08Live.ts');
    const probe=Object.create(SitDevice.prototype);
    probe.focus=sitApp+'/TransferEnterAmountActivity';
    probe.nodes=[row('','超出支付限额，可调高限额')];
    assert.ok(limitPrompt(probe));
    for(const unrelated of ['余额不足','调整限额','超过银行卡限额']){
      probe.nodes=[row('',unrelated)];assert.equal(limitPrompt(probe),undefined);
    }
    for(const [n,amount,delta] of [[24,101,0],[25,99,-99],[26,100,-100],[27,101,-101],[38,1,-1],[35,1,-1],[61,100,-100],
      [28,1,-1],[31,1,-1],[96,1,1],[99,1,1],[107,1,-1],[113,1,-1]]){
      const id='CASE-'+String(n).padStart(3,'0'),items=livePlans[id].steps.map(s=>s[0]);
      assert.equal(liveCents(id),amount);
      assert.equal(liveLedger(id),n>=96?'b11-live':[28,31].includes(n)?'b10-live':'b09-live');
      assert.equal(new Set(items).size,items.length);
      assert.ok(items.indexOf('verify')>items.indexOf('amount')&&items.indexOf('proof')>items.indexOf('exercise'));
      if(n===27)assert.ok(items.indexOf('raise')===items.indexOf('amount')+1);
      const run='run-1798000000000-990-'+n;
      const book=new LiveBook(id,run,payer);
      book.reserve(500);assert.throws(()=>book.reserve(500));
      assert.throws(()=>book.settle(500+amount+1,'test'));
      if(![24,27].includes(n))assert.throws(()=>book.settle(500,'test',true));
      book.settle(500+delta,'a'.repeat(64),delta===0);
      assert.throws(()=>new LiveBook(id,'repeat-'+n,payer).check());
      if(n===31){
        const {limitRound}=await import('../src/limitRetest.ts');
        const next=new LiveBook(id,'run-1798000000002-990-31',payer,run);
        next.reserve(0);
        assert.ok(limitRound(id).blocked);
        assert.throws(()=>next.settle(0,'a'.repeat(64)));
        assert.throws(()=>next.settle(0,'a'.repeat(64),false,'a'.repeat(64)));
        assert.throws(()=>next.settle(1,'a'.repeat(64),false,'b'.repeat(64)));
        next.settle(0,'a'.repeat(64),false,'b'.repeat(64));
        assert.equal(limitRound(id).previous,next.runId);
        assert.throws(()=>next.reserve(0));
        const declined=new LiveBook(id,'run-1798000000003-990-31',payer,next.runId);
        declined.reserve(0);
        assert.throws(()=>declined.closeCardFailure(1,'a'.repeat(64),declined.runId));
        assert.throws(()=>declined.closeCardFailure(0,'','run-1-1-1'));
        assert.throws(()=>declined.closeCardFailure(0,'a'.repeat(64),''));
        assert.ok(limitRound(id).blocked);
        declined.closeCardFailure(0,'c'.repeat(64),declined.runId);
        assert.equal(limitRound(id).previous,declined.runId);
        assert.equal(limitRound(id).blocked,false);
        assert.throws(()=>declined.reserve(0));
        assert.throws(()=>next.reserve(0));
      }
      if([24,25,26,27,35,61].includes(n)){
        const {businessToken}=await import('../src/limitRetest.ts');
        assert.equal(businessToken(id),id+'@'+run);
        assert.throws(()=>new LiveBook(id,'other',peer,run).check());
        assert.throws(()=>new LiveBook(id,'stale',payer,'run-1-1-1').check());
        const again=new LiveBook(id,'run-1798000000001-990-'+n,payer,run);
        again.reserve(500);assert.equal(businessToken(id),'');
        again.settle(500+delta,'b'.repeat(64),delta===0);
        assert.notEqual(businessToken(id),id+'@'+run);
        assert.throws(()=>again.reserve(500));
        assert.ok(existsSync(join(root,'b09-live',id+'-checked.json')));
      }
    }
  }
  {
    const {smallPayCents}=await import('../src/b08Plan.ts');
    const {posForm,preparePos}=await import('../src/pos.ts');
    const targetPos={environment:'sit',merchant:'sit-兴业-商户_测零九'};
    const merchant={remark:'sit-兴业',mrchntNm:'商户_测零九',zhxMerchNo:'012345678912345'};
    const html='金额(分) /offlinePayInfo <input name="paymentCode">'+
      ['validtime','bizTp','ctgyCd','veryCd','seceneId'].map(k=>`<input name="${k}" value="10">`).join('');
    for(const amount of [1,99,100,101]){
      const form=posForm(html,[merchant],amount,targetPos);
      assert.deepEqual([form.envi,form.mechanism,form.count,form.amount],['sit',merchant.zhxMerchNo,'1',String(amount)]);
    }
    for(const amount of [0,0.01,-1,NaN])assert.throws(()=>posForm(html,[merchant],amount,targetPos));
    for(const list of [[],[merchant,merchant],[{...merchant,remark:'stable-兴业'}]])assert.throws(()=>posForm(html,list,1,targetPos));
    assert.throws(()=>posForm(html.replace('金额(分)','金额(元)'),[merchant],1,targetPos));
    const testMerchant={...merchant,remark:'t3-甲',mrchntNm:'新商户',zhxMerchNo:'001234567891234'};
    const testTarget={environment:'t3',merchant:'t3-甲-新商户'};
    const alt=posForm(html,[testMerchant,merchant],1,testTarget);
    assert.deepEqual([alt.envi,alt.mechanism],['t3',testMerchant.zhxMerchNo]);
    assert.throws(()=>preparePos('mock','mockSecret',1,testTarget,'sit'),/环境不一致/);
    // 拦截所有外部进程，验证支付时序和超时保护，单测不接触手机或平台。
    const {default:cp}=await import('node:child_process');
    const {syncBuiltinESMExports}=await import('node:module');
    const originalSpawn=cp.spawnSync, calls=[];
    let code='0123456789012345678',timeout=false;
    const mode={focus:'test/MainActivity',ctx:{activity:()=>mode.focus},uniqueWallet:()=>({env:'sit',id:'test',fields:{
      walletId:'0000000000006848',phone:'10000003870',walletLevel:'二类'}}),balance:()=>100,
      swipe:async up=>{assert.equal(up,true);calls.push('swipe')},until:async test=>assert.ok(test()),has:(...keys)=>keys.every(k=>!['收款二维码','#btn_open_payment_code'].includes(k)),
      one:()=>({label:'付款钱包浙商银行浙商银行钱包（3870）'})};
    try{
      cp.spawnSync=(exe,args,opts)=>{
        if(args.includes('screencap'))return {status:0,stdout:Buffer.from('image')};
        if(exe==='python')return {status:0,stdout:code};
        assert.ok(/^curl(\.exe)?$/.test(exe));
        assert.ok(!args.join(' ').includes(code)&&!args.join(' ').includes('mockSecret'));
        const path=new URL(args.at(-1)).pathname;
        calls.push(path);
        if(path==='/offlinePayInfo'){
          assert.ok(opts.input.includes('paymentCode='+code)&&opts.input.includes('amount=1&'));
          if(timeout)return {status:28,stdout:''};
        }
        if(path==='/queryPayMsgId')assert.ok(opts.input.includes('msgId=1234567890123456789')&&!opts.input.includes('paymentCode'));
        const reply={'/user/login':'{"code":"00"}','/test.html':html,'/merchat':JSON.stringify([merchant]),
          '/offlinePayInfo':'{"code":"success","payment":1234567890123456789,"outOrderNumber":"ord"}',
          '/queryPayMsgId':'{"code":"00","info":"成功"}'}[path];
        assert.ok(reply);
        return {status:0,stdout:'HTTP/1.1 200 OK\r\nSet-Cookie: JSESSIONID=mock; Path=/\r\n\r\n'+reply};
      };
      syncBuiltinESMExports();
      const setup=()=>preparePos('mock','mockSecret',1,targetPos,'sit'),reserve=()=>calls.push('reserve');
      const pay=setup(),answer=await pay(mode,100,reserve,'test');
      assert.ok(answer.accepted&&answer.query()==='成功');
      assert.deepEqual(calls,['/user/login','/test.html','/merchat','swipe','reserve','/offlinePayInfo','/queryPayMsgId']);
      await assert.rejects(pay(mode,100,reserve,'test'),/再次提交/);
      const unopened={...mode,has:k=>k==='#btn_open_payment_code'};
      await assert.rejects(setup()(unopened,100,reserve,'test'),/未开启付钱码/);
      const dual={...mode,balance:()=>0,uniqueWallet:()=>({env:'sit',id:'sit-liyu',fields:{
        ...mode.uniqueWallet().fields,walletId:'0000000000006939',bank:'浙商银行',boundCardCount:'2',autoTopupCount:'2'}})};
      await assert.rejects(setup()(dual,0,reserve,'sit-liyu'),/付款钱包/);
      const ordered=preparePos('mock','mockSecret',1,targetPos,'sit',true);
      await assert.rejects(ordered(mode,100,reserve,'test'),/付款钱包/);
      assert.equal(calls.filter(k=>k==='reserve').length,1);
      assert.ok((await ordered(dual,0,reserve,'sit-liyu')).accepted);
      await assert.rejects(ordered(dual,0,reserve,'sit-liyu'),/再次提交/);
      timeout=true;
      const uncertain=setup();
      await assert.rejects(uncertain(mode,100,reserve,'test'),/禁止自动重试/);
      await assert.rejects(uncertain(mode,100,reserve,'test'),/再次提交/);
      code=code.slice(1);
      await assert.rejects(setup()(mode,100,reserve,'test'),/19 位/);
      assert.equal(calls.filter(k=>k==='/offlinePayInfo').length,3);
    }finally{cp.spawnSync=originalSpawn;syncBuiltinESMExports();}
    const {restoreSmallPayLimit}=await import('../src/sitRun.ts');
    const {smallPayOn,waitSmallPay}=await import('../src/paySettings.ts');
    // 转账回到 H5 时，底部的协议链接有时不会出现在无障碍树里。
    const panel=Object.create(SitDevice.prototype);
    panel.focus=sitApp+'/com.alipay.mobile.nebulacore.ui.H5Activity';
    panel.nodes=['小额免密',smallPayOn,'免密限额 500元'].map(v=>row('',v));
    let touches=0;
    panel.tap=panel.tapPoint=panel.refresh=async()=>{touches++;throw Error('不应操作')};
    await waitSmallPay({ui:panel});
    await restoreSmallPayLimit({ui:panel});
    for(const label of ['输入钱包支付密码','调整免密限额','Console',smallPayOn]){
      panel.nodes.push(row('',label));
      await assert.rejects(restoreSmallPayLimit({ui:panel}));
      panel.nodes.pop();
    }
    panel.nodes.at(-1).label='免密限额 300元';
    await assert.rejects(restoreSmallPayLimit({ui:panel}));
    assert.equal(touches,0);
    const {paymentAmount}=await import('../src/b04Live.ts');
    const {receiptRow,recordsWithoutToolbar,receiptSuccess,receiptFromRecords}=await import('../src/fundsRun.ts');
    const list=Object.create(SitDevice.prototype);
    list.focus=sitApp+'/H5Activity';
    list.nodes=[row('','交易记录'),row('','筛选')];
    assert.equal(recordsWithoutToolbar(list),false);
    const credit=row('','充钱包-浙商银行 ( 1 2 3 4 ) 收入 0点0 1 元 2026年12月27日13:58 余额 42点2 8 元');
    list.nodes.push(credit);
    assert.equal(recordsWithoutToolbar(list),false);
    credit.attrs.class='android.widget.Button';
    assert.ok(recordsWithoutToolbar(list));
    list.nodes.push(row('','当前状态'));
    assert.equal(recordsWithoutToolbar(list),false);
    list.nodes.pop();
    list.focus=sitApp+'/MainActivity';
    assert.equal(recordsWithoutToolbar(list),false);
    list.focus=sitApp+'/H5Activity';
    list.nodes=['交易详情','当前状态','凭证号','发起转银行卡','浙商银行处理中','交易时间','银行账户','储蓄卡'].map(x=>row('',x));
    const kind='转银行卡-浙商银行(1234)';
    assert.equal(receiptSuccess(list,kind,false,true),false);
    list.nodes.push(row('','转银行卡成功'));
    assert.ok(receiptSuccess(list,kind,false,true));
    assert.equal(receiptSuccess(list,kind,true,true),false);
    assert.equal(receiptSuccess(list,'充钱包-浙商银行(1234)',false,true),false);
    list.nodes.push(row('','已退回'));
    assert.equal(receiptSuccess(list,kind,false,true),false);
    const stamp=Date.UTC(2020,11,25,0,0,0);
    for(const value of ['1,052点1', '1052.10','10,52点1','1,05,2.10','1,052.11']){
      const bill='转钱包-转给甲支出 '+value+' 元 2020年12月25日08:00 余额 0元';
      assert.equal(receiptRow(bill,'转钱包-转给',false,0,stamp,105210),['1,052点1','1052.10'].includes(value));
    }
    // 详情只剩标题时，重读必须命中原流水。失败状态、重复候选、换行、持续空白均不得通过。
    for(const mode of ['ok','delayed','blank','failed','duplicate','changed']){
      const probe=Object.create(SitDevice.prototype);
      probe.focus=sitApp+'/H5Activity';
      const bill=row('','转钱包-转给甲支出0.01元2020年12月25日08:00余额10.00元');
      bill.attrs.class='android.widget.Button';
      const records=[row('','流水打印'),row('','筛选'),bill];
      const success=['交易详情','当前状态','转钱包成功','凭证号','凭证号0000000000000001','转钱包-转给甲','支出0.01元',
        '2020-12-25 08:00:00','余额10.00元'].map(x=>row('',x));
      let opens=0,backs=0;
      probe.nodes=records;
      probe.touch=n=>{
        assert.equal(n,bill);opens++;
        probe.nodes=mode==='failed'?[row('','交易详情'),row('','交易失败')]:
          opens===2&&mode==='ok'?success:[row('','交易详情'),row('','返回')];
      };
      probe.refresh=async ms=>{if(ms===900&&mode==='delayed')probe.nodes=success;};
      probe.back=async marker=>{
        assert.equal(marker,'交易详情');backs++;
        probe.nodes=mode==='duplicate'?[...records,bill]:mode==='changed'?[...records.slice(0,2),{...bill,label:bill.label.replace('甲','乙')}]:records;
      };
      const attempt=receiptFromRecords(probe,{},'转钱包-转给',false,1000,stamp);
      if(['ok','delayed'].includes(mode))assert.match(await attempt,/^[a-f0-9]{64}$/);
      else await assert.rejects(attempt,/未核实本次交易|原交易行变化/);
      assert.equal(opens,['ok','blank'].includes(mode)?2:1);
      assert.equal(backs,['failed','delayed'].includes(mode)?0:1);
    }
    for(const [n,amount] of [[15,1],[16,1],[17,1],[70,1],[18,101],[19,100],[20,99]]){
      const id='CASE-0'+n,steps=livePlans[id].steps.map(step=>step[0]);
      assert.equal(smallPayCents(id),amount);
      assert.equal(liveLedger(id),'b08-pos-live');
      assert.ok(livePlans[id].effect.includes('POS')&&!livePlans[id].effect.includes('5486'));
      assert.ok(livePlans[id].steps.every(row=>!row.join('').includes('转钱包')));
      assert.equal(new Set(steps).size,steps.length);
      if(n===15)assert.ok(steps.indexOf('enabled')<steps.indexOf('amount'));
      else if(n===16)assert.ok(steps.indexOf('closed')<steps.indexOf('amount')&&steps.indexOf('proof')<steps.indexOf('enable'));
      else assert.ok(steps.indexOf('readback')<steps.indexOf('amount')&&steps.indexOf('reset')>steps.indexOf('proof'));
      const text=(amount/100).toFixed(2);
      assert.ok(paymentAmount('¥'+text,amount));
      assert.ok(!paymentAmount('¥'+text,amount+1));
      assert.ok(!paymentAmount('¥'+text+'5',amount));
      const row='转钱包-转给浙商银行支出'+text+'元2020年12月25日08:00余额10.00元';
      assert.ok(receiptRow(row,'转钱包-转给',false,1000,stamp,amount));
      assert.ok(!receiptRow(row,'转钱包-转给',false,1000,stamp,amount+1));
      if(amount===100){
        for(const whole of ['1','1.0','1点00'])assert.ok(receiptRow(row.replace(text+'元',whole+'元'),'转钱包-转给',false,1000,stamp,amount));
        for(const bad of ['支出11元','收入1元','支出1.001元'])assert.ok(!receiptRow(row.replace('支出'+text+'元',bad),'转钱包-转给',false,1000,stamp,amount));
      }
      const {limitRound}=await import('../src/limitRetest.ts');
      const run='run-1798000000002-990-'+n;
      const book=new LiveBook(id,run,payer);
      book.reserve(1000+amount);
      assert.ok(limitRound(id).blocked);
      assert.throws(()=>book.reserve(1000+amount));
      assert.throws(()=>book.settle(999,'proof'));
      book.settle(1000,'a'.repeat(64));
      assert.equal(limitRound(id).previous,run);
      assert.throws(()=>new LiveBook(id,'different',payer).check());
      assert.throws(()=>new LiveBook(id,'other',peer,run).check());
      const again=new LiveBook(id,'run-1798000000003-990-'+n,payer,run);
      again.reserve(1000);assert.ok(limitRound(id).blocked);
      again.settle(1000-amount,'b'.repeat(64));
      assert.throws(()=>again.reserve(1000));
    }
  }
  {
    // 首次从空账本开始，第二轮必须显式确认，满额与补足分开留证。
    const {businessToken}=await import('../src/limitRetest.ts');
    const id='CASE-144';
    process.env.MTEST_REPORTS_DIR=join(root,'clean-packet');
    try{
      let previous='';
      for(const before of [30,99]){
        const action=businessToken(id);
        assert.equal(action,previous?id+'@'+previous:id);
        const book=new LiveBook(id,'run-1798000000001-144-'+before,payer,previous);
        book.reserve(before);
        assert.equal(businessToken(id),'');
        const debit=(previous?'e':'a').repeat(64),topup=(previous?'f':'b').repeat(64);
        book.recordPacketProof(debit);book.recordPacketProof(debit,topup);book.settle(0,debit,false,topup);
        assert.notEqual(businessToken(id),action);
        assert.throws(()=>book.reserve(before));
        previous=book.runId;
      }
    }finally{process.env.MTEST_REPORTS_DIR=root;}
  }
  {
    const {openRecords}=await import('../src/fundsRun.ts');
    for(const mode of ['空白','无交易','换人','未知按钮','持续空白','完整']){
      const u=new SitDevice('fixture'),owner={id:'payer'};
      let opened=0,back=0;
      u.focus=sitApp+'/.H5Activity';
      u.openBack=async a=>assert.equal(a,owner);
      u.tap=async (name,marker)=>{
        assert.equal(name,'交易记录');assert.equal(marker,'浙商银行');
        opened++;
        const labels=['交易记录','流水打印','返回'];
        if(mode==='完整'||opened===2&&mode!=='持续空白')labels.push('筛选');
        else if(mode==='无交易')labels.push('没有找到近一年的相关交易记录','查看更早的交易记录');
        else if(mode==='未知按钮')labels.push('重新支付');
        u.nodes=labels.map(label=>({label,attrs:{}}));
      };
      u.refresh=u.front=u.waitFront=async()=>{};
      u.uniqueWallet=()=>mode==='换人'?{id:'other'}:owner;
      u.back=async key=>{assert.equal(key,'流水打印');back++;};
      if(['未知按钮','换人','持续空白'].includes(mode))await assert.rejects(openRecords(u,owner,true),/未确认钱包交易记录列表|原钱包变化/);
      else await openRecords(u,owner,true);
      assert.equal(opened,['空白','无交易','持续空白'].includes(mode)?2:1);
      assert.equal(back,['完整','未知按钮'].includes(mode)?0:1);
    }
  }
  {
    // 144 每次核账后允许单独确认重测，付款和银行卡补足须分开核实。
    const {limitRound}=await import('../src/limitRetest.ts');
    const id='CASE-144',run='run-1798000000001-990-144';
    const first=new LiveBook(id,run,peer);
    first.reserve(0);
    first.closeCardFailure(0,'a'.repeat(64),'run-1798000000002-990-144');
    const next=new LiveBook(id,'run-1798000000003-990-144',payer,run);
    assert.throws(()=>new LiveBook(id,next.runId,payer).check());
    next.reserve(30);
    const payment='b'.repeat(64),funding='c'.repeat(64);
    assert.ok(limitRound(id).blocked);
    assert.throws(()=>next.recordPacketProof(payment,funding));
    next.recordPacketProof(payment);
    assert.throws(()=>next.recordPacketProof(payment,payment));
    assert.throws(()=>next.settle(0,payment,false,funding));
    next.recordPacketProof(payment,funding);
    assert.throws(()=>next.recordPacketProof(payment,funding));
    assert.throws(()=>next.settle(30,payment,false,funding));
    assert.throws(()=>next.settle(0,payment,false,'d'.repeat(64)));
    next.settle(0,payment,false,funding);
    const {businessToken}=await import('../src/limitRetest.ts');
    assert.equal(businessToken(id),id+'@'+next.runId);
    const file=limitRound(id).checked,result=JSON.parse(readFileSync(file,'utf8'));
    assert.equal(result.bankCents,70);
    writeFileSync(file,JSON.stringify({...result,bankCents:100}));
    assert.ok(limitRound(id).blocked);
    writeFileSync(file,JSON.stringify(result));
    assert.throws(()=>next.check());
    const again=new LiveBook(id,'run-1798000000004-990-144',payer,next.runId);
    again.reserve(30);
    assert.equal(businessToken(id),'');
    assert.throws(()=>again.closeCardFailure(0,payment,again.runId));
    again.closeCardFailure(30,'e'.repeat(64),'run-1798000000005-990-144');
    assert.equal(businessToken(id),id+'@'+again.runId);
    assert.throws(()=>again.reserve(30));
    assert.throws(()=>new LiveBook(id,'run-1798000000006-990-144',peer,again.runId).check());
  }
  assert.ok(!livePlans['CASE-139']);
  assert.equal(planBatch({app:sitApp,ids:['CASE-139'],web:true,confirmSit:true,confirmBusiness:'CASE-139',retries:0})[0].status,'blocked');
  for(const id of ['CASE-128','CASE-129','CASE-130','CASE-131','CASE-134','CASE-136']){
    const {businessToken}=await import('../src/limitRetest.ts');
    const run='run-1798000000004-990-'+id.slice(-3);
    const book=new LiveBook(id,run,payer);
    assert.equal(businessToken(id),id);
    book.reserve(4);
    assert.equal(businessToken(id),'');
    assert.throws(()=>book.reserve(4));
    assert.throws(()=>book.settle(4,'a'.repeat(64)));
    book.settle(3,'a'.repeat(64));
    assert.equal(businessToken(id),id+'@'+run);
    assert.throws(()=>new LiveBook(id,'stale',payer).check());
    assert.throws(()=>new LiveBook(id,'wrong',peer,run).check());
    const next=new LiveBook(id,'run-1798000000005-990-'+id.slice(-3),payer,run);
    next.reserve(3);
    assert.equal(businessToken(id),'');
    next.settle(2,'b'.repeat(64));
    assert.throws(()=>next.check());
  }
  const {freshLoginPassword}=await import('../src/loginReset.ts');
  for(const id of ['CASE-073','CASE-074']){
    const plan=livePlans[id];
    assert.ok(plan.steps.find(v=>v[0]==='original')[1].includes('忘记密码'));
    assert.equal(plan.steps.at(-2)[0],'reset');
    const book=new LiveBook(id,'r-'+id,payer);
    book.reserve(5);book.keepPin(pin);
    assert.throws(()=>new LiveBook(id,'other-run',peer).check());
    assert.throws(()=>new LiveBook(id,'other-run',payer).claimTransfer(5));
    book.claimTransfer(5);assert.throws(()=>book.claimTransfer(5));
    book.restored();book.settle(4,'receipt');
    assert.throws(()=>new LiveBook(id,'next',peer).reserve(4));
    const next=freshLoginPassword('fixture1');
    assert.match(next,/^[a-z]{5}\d{5}$/);assert.notEqual(next,'fixture1');
  }
  console.log('B04 主动流程的逐笔确认、动态余额差、他行收款校验、错密跨用例互斥和恢复保护通过');
}finally{rmSync(root,{recursive:true,force:true});}
