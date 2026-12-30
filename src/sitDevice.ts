// 只支持登记过的隔离 SIT 设备、账号和操作。驱动不接受来自网页的坐标、值或动作。
import { adbCmd } from './device.ts';
import { createCtx,flatAll } from './replayRun.ts';
import { runCmd } from './util.ts';
import { sleep } from './executor.ts';
import { listData, loadConventions, type DataItem } from './data.ts';
import {readSitIdentity} from './deviceIdentity.ts';
import {sitKeyboard} from './sitKeyboard.ts';
import { bankChoiceError } from './navigation.ts';
import { sitApp, nameAccount } from './sitPlan.ts';
import {primaryCalibration,sitViewport,type KeyboardName,type SitCalibration} from './deviceProfile.ts';
import { controlCenter, inside, scrollGesture, viewport, type Viewport } from './screenLayout.ts';

export class SitStop extends Error {
  blocked:boolean;
  constructor(message:string,blocked=true) { super(message); this.blocked=blocked; }
}
export function guard(ok:unknown, message:string): asserts ok {
  if (!ok) throw new SitStop(message);
}
export function check(ok:unknown, message:string): asserts ok {
  if (!ok) throw new SitStop(message,false);
}

export function walletMatches(wallet:string, label:string) {
  if (!/^\d{16}$/.test(wallet)) return false;
  const m=label.replace(/\s/g,'').match(/钱包编号(\d{4,})[*·•…]+(\d{4,})(?!\d)/);
  return !!m && wallet.startsWith(m[1]) && wallet.endsWith(m[2]);
}
export function masked(phone:string) { return phone.slice(0,3)+'******'+phone.slice(-2); }
export function cents(value:string) {
  const clean=value.replace(/^[¥￥\s]+/,'').replace(/,/g,'').trim();
  guard(/^\d+(\.\d{1,2})?$/.test(clean),'无法核对余额');
  return Math.round(Number(clean)*100);
}
type UiNode = {label:string; id:string; attrs:Record<string,string>; bounds:number[]};
export class SitDevice {
  serial:string;
  ctx:ReturnType<typeof createCtx>;
  nodes:UiNode[]=[];
  focus='';
  private size?:Viewport;
  private verifiedProfile?:SitCalibration;
  // 纯布局检查可使用工程基线，实际设备输入必须先完成 verify。
  get calibration(){return this.verifiedProfile??primaryCalibration;}
  get view(){return this.size??sitViewport;}
  accounts:DataItem[];
  private readonly historyOnly:boolean;
  constructor(serial:string,historyOnly=false) {
    this.serial=serial;this.ctx=createCtx(serial);this.historyOnly=historyOnly;
    // 境外号码和三类钱包仅用于当前登录的只读核对，不进入账号切换或凭据验证流程。
    this.accounts=listData({app:sitApp,kind:'account',env:'sit'}).filter(a=>a.verified&&!a.skip&&a.app===sitApp
      &&a.fields.bank==='浙商银行'&&/^\d{16}$/.test(a.fields.walletId)&&
      (/^1\d{10}$/.test(a.fields.phone)||historyOnly&&a.fields.walletRegion==='境外'&&/^\+?[1-9]\d{6,14}$/.test(a.fields.phone)));
  }
  shell(...args:string[]) {
    const r=runCmd(adbCmd(),['-s',this.serial,'shell',...args],{timeoutMs:12000});
    guard(r.ok,'设备操作未确认，不自动重放'); return r.stdout.trim();
  }
  verify() {
    this.verifiedProfile=undefined;this.size=undefined;
    this.nodes=[];this.focus='';
    const {registered,screen,native,profile}=readSitIdentity(this.serial);
    guard(native,'无法确认设备原生分辨率，请检查显示尺寸覆盖');
    guard(registered,'设备未在 SIT 唯一登记或机型、分辨率不符');
    guard(profile,'设备、分辨率或 SIT 版本与校准记录不符');
    this.read();
    this.size=viewport(screen)!;
    this.verifiedProfile=profile;
  }
  fastSnapshot?:()=>Promise<string>;
  read(xml?:string,expectedFocus?:string) {
    this.ctx.invalidate();
    this.nodes=[];
    this.focus=expectedFocus??this.ctx.activity(true);
    guard(this.focus.startsWith(sitApp+'/'),'目标应用不在前台，已停止');
    const before=this.focus;
    const nodes=xml===undefined?this.ctx.nodes():flatAll(xml);
    this.focus=this.ctx.activity(true);
    guard(this.focus.startsWith(sitApp+'/'),'读取时目标应用已离开前台，已停止');
    if(this.focus!==before){
      this.focus='';
      throw new SitStop('读取时应用内页面已切换，旧控件已丢弃');
    }
    this.nodes=nodes.filter(n=>n.node.attrs.package===sitApp).map(({node:{attrs},bounds})=>({
      id:attrs['resource-id']?.split('/').at(-1)??'',label:(attrs.text||attrs['content-desc']||'').trim(),bounds,attrs,
    }));
    guard((!this.has('网络连接失败')||this.failedHistory())&&!this.has('手机好像没有联网，请检查网络情况'),'SIT 网络异常，请核对状态');
  }
  failedHistory(){
    return this.focus.endsWith('H5Activity')&&this.has('网络连接失败','刷新重试','返回')&&
      ['交易记录','交易详情'].some(title=>this.has(title)&&this.nodes.every(n=>!n.label||
        [title,'返回','网络连接失败','请您稍后再尝试','刷新重试'].includes(n.label)));
  }
  all(key:string) {
    return this.nodes.filter(e=>key[0]==='#'?e.id===key.slice(1):key[0]==='~'?e.label.includes(key.slice(1)):e.label===key);
  }
  has(...keys:string[]) {return keys.every(k=>this.all(k).length>0);}
  one(key:string) {
    const hits=this.all(key);
    const options=hits.length<=1?hits:hits.filter(e=>e.attrs.class==='android.widget.Button');
    guard(options.length===1,'页面控件缺失或不唯一，请核对当前页面');
    return options[0];
  }
  async until(test:()=>boolean, message:string, tries=3) {
    for(let i=0;i<=tries;i++){
      if(test())return;
      if(i<tries)await this.refresh(700);
    }
    throw new SitStop(message);
  }
  async wait(...keys:string[]) { await this.until(()=>this.has(...keys),'等待预期页面超时'); }
  input(...args:string[]) {
    guard(this.verifiedProfile,'设备尚未通过 SIT 校准检查，未发送操作');
    if(args[0]==='tap'||args[0]==='swipe'||args[0]==='draganddrop'){
      const values=args.slice(1,args[0]==='tap'?3:5).map(Number);
      guard(inside(this.view,values[0],values[1])&&(args[0]==='tap'||inside(this.view,values[2],values[3])),
        '操作位置超出当前屏幕，已停止');
    }
    guard(this.ctx.activity(true)===this.focus && this.focus.startsWith(sitApp+'/'),'操作前页面已变化');
    this.shell('input',...args);
  }
  touch(e:UiNode) {
    const point=controlCenter(this.view,e.bounds);
    guard(point&&e.bounds[1]>0&&e.attrs.enabled!=='false'&&e.attrs['visible-to-user']!=='false','控件不可用或超出校准范围');
    const why=bankChoiceError(sitApp,e.attrs);
    guard(!why,why??'机构不符');
    this.input('tap',String(point.x),String(point.y));
  }
  async refresh(ms=800) {
    const fast=this.fastSnapshot;
    await sleep(!fast?ms:ms>=2500?1490:ms>=1000?720:Math.min(ms,440));
    // 仅重新读取空焦点或读取期间发生切换的应用内窗口，不重放点击或输入。
    for(let i=0;;i++){
      try{
        if(!fast)this.read();
        else{
          const before=this.ctx.activity(true);
          // 退出账号时 MainActivity 销毁后，PreLoginActivity 尚未获取焦点。
          // 清掉旧窗口才可进入下面的只读重试。其他应用取得焦点时仍立即停止。
          this.focus=before;
          guard(before.startsWith(sitApp+'/'),'读屏时目标应用不在前台');
          const xml=await fast();
          this.read(xml,before);
        }
        if(this.failedHistory()){
          // 只刷新只读流水，不触碰支付、领取、充值及其他网络失败页面。
          this.touch(this.one('刷新重试'));
          await sleep(1750);
          this.read(this.fastSnapshot?await this.fastSnapshot():undefined,this.focus);
          guard(!this.failedHistory(),'交易记录网络失败，已刷新一次，保留原单');
        }
        return;
      }
      catch(e){
        if(i>=5||!(e instanceof SitStop)||this.focus!=='')throw e;
        await sleep(450);
      }
    }
  }
  async tap(key:string, marker:string,ms=850) {
    const start=this.focus;
    // 标志先于目标按钮加载时，只允许在同一页补读。歧义、标志丢失或窗口变化立即停止。
    for(let i=0;;i++){
      guard(this.focus===start&&this.has(marker),'点击前页面标志不符或窗口已变化');
      if(this.has(key)){
        const target=this.one(key);
        if(target.attrs.enabled!=='false'){
          this.touch(target);
          break;
        }
      }
      guard(i<2,'页面控件缺失或不可用，等待超时，未点击');
      await this.refresh(i===0?300:700);
    }
    await this.refresh(ms);
  }
  async back(marker:string) {
    guard(this.has(marker),'返回前页面标志不符'); this.input('keyevent','KEYCODE_BACK'); await this.refresh(950);
  }
  async swipe(up:boolean,marker:string) {
    guard(this.has(marker),'滚动前页面标志不符');
    const areas=this.nodes.filter(n=>n.attrs.scrollable==='true'&&n.attrs.enabled!=='false').map(n=>n.bounds);
    const points=scrollGesture(this.view,up?'up':'down',areas,'sit');
    this.input('swipe',...points.map(String),'400');await this.refresh(700);
  }
  private lossActor?:DataItem;
  allowNewLoss(a:DataItem,run:string){
    guard(this.accounts.includes(a)&&a.id.startsWith('sit-fresh-')&&a.skip&&a.verified&&a.fields.freshRun===run&&
      a.fields.walletLevel==='四类'&&a.fields.bank==='浙商银行'&&a.fields.balance==='0.00'&&a.fields.walletState==='正常',
      '仅允许本次登记的零余额新钱包');
    this.expectHome(a,0);
    this.lossActor=a;
  }
  lostHome(a:DataItem):'empty'|'placeholder'|undefined {
    if((a.id!==nameAccount&&a!==this.lossActor)||a.fields.walletLevel!=='四类'||a.fields.bank!=='浙商银行'||!this.has('#nav_my_item')||
        !this.focus.endsWith('MainActivity'))return;
    if(this.has('#cl_main_no_wallet')&&!this.has('#ll_pay_and_collect')&&!this.has('~钱包编号'))return 'empty';
    // 部分新登录的首页会保留挂失钱包的占位卡。这里只允许前往软钱包列表复核。
    if(this.has('#ll_pay_and_collect','#main_front_ll_org_info','#main_tv_front_wallet_balance_amount','~钱包编号')&&
        !this.has('匿名钱包')&&!this.has('实名钱包')&&this.one('#main_front_ll_org_info').label==='浙商银行'&&
        this.one('#main_tv_front_wallet_balance_amount').label==='¥--.--'&&
        walletMatches(a.fields.walletId,this.one('~钱包编号').label))return 'placeholder';
  }
  async waitFront(actor?:DataItem) {
    if(this.has('#cl_home_guide_rate','#iv_guide_close','#nav_my_item','#ll_pay_and_collect'))
      await this.tap('#iv_guide_close','#cl_home_guide_rate',1400);
    // 首页骨架会先暴露金额和按钮，钱包等级标识及机构稍后才加载。
    const ready=()=>this.has('#ll_pay_and_collect','#main_tv_front_wallet_balance_amount','#main_front_ll_org_info',
        '#nav_my_item','~钱包编号')&&(this.has('实名钱包')||this.has('匿名钱包'));
    let refreshed=false;
    for(let i=0;i<9&&!ready();i++){
      const failedHome=()=>!!actor&&this.focus.endsWith('.MainActivity')&&this.has('首页','数据加载失败','刷新重试')&&
        !this.has('#ll_pay_and_collect')&&!this.has('~钱包编号');
      // 红包弹层会遮住刷新和“我的”。只在登录首页未加载完整时关闭，不打开任何红包。
      if(actor&&this.focus.endsWith('.MainActivity')&&this.has('首页','打开红包','关闭红包','领取说明')&&
        this.one('#iv_c2c_redpacket_cancel').label==='关闭红包'){
        await this.tap('#iv_c2c_redpacket_cancel','领取说明',1500);
        guard(!this.has('打开红包'),'首页仍有红包遮挡，停止切换');
        continue;
      }
      if(!refreshed&&failedHome()&&!this.has('打开红包')){
        refreshed=true;await this.tap('刷新重试','数据加载失败',3000);
        continue;
      }
      if((i===4||i===7)&&actor&&!this.has('打开红包')&&this.has('#ll_pay_and_collect','#main_tv_front_wallet_balance_amount','~钱包编号','#nav_my_item','#main_front_ll_org_info')&&
         this.one('#main_tv_front_wallet_balance_amount').label==='¥--.--'&&!this.has('实名钱包')&&!this.has('匿名钱包')&&
         this.one('#main_front_ll_org_info').label==='浙商银行'&&walletMatches(actor.fields.walletId,this.one('~钱包编号').label)){
        await this.refreshViaList(actor);
      }else await this.refresh(700);
      if(this.has('#cl_home_guide_rate','#iv_guide_close','#nav_my_item','#ll_pay_and_collect'))
        await this.tap('#iv_guide_close','#cl_home_guide_rate',1400);
    }
    guard(!(this.focus.endsWith('PreLoginActivity')&&this.has('手机号登录')),
      '未进入钱包首页，已返回手机号登录页。未再次提交验证码或密码');
    guard(ready(),'钱包名称、等级或编号未加载完整，未操作钱包');
  }
  // 登录后有时只出现已知编号的空卡框。只读列表后仍须由调用方复核首页及原余额。
  private async refreshViaList(a:DataItem) {
    await this.tap('#nav_my_item','#ll_pay_and_collect');
    // 待领取弹窗可在点击我的和跳转之间出现，留在首页时交给 waitFront 再核实。
    const covered=()=>this.focus.endsWith('.MainActivity')&&this.has('首页','#ll_pay_and_collect','打开红包','关闭红包','领取说明');
    await this.until(()=>covered()||this.has('软钱包','#tv_me_phone'),'未看到本人钱包列表入口');
    if(covered())return;
    guard(this.one('#tv_me_phone').label===masked(a.fields.phone)&&this.one('#tv_me_wallet_num').label.replace(/\D/g,'')==='1',
      '首页占位状态下无法确定唯一登录账号及钱包');
    const f=a.fields;
    for(let i=0;i<2;i++){
      await this.tap('#cl_me_wallet_manager','软钱包',1450);
      await this.wait('已在首页展示','#tv_overall_content');
      const row=this.one('#tv_overall_content').label;
      guard(this.focus.endsWith('WalletOverallActivity')&&!this.has('已挂失')&&row.startsWith('浙商银行')&&
        row.replace(/\D/g,'')===f.walletId.slice(0,4)+f.walletId.slice(-4),'列表与原钱包身份不符');
      const loaded=this.has('#tv_overall_nick');
      await this.tap('#iv_overall_back','已在首页展示');await this.wait('软钱包','#tv_me_phone');
      guard(this.one('#tv_me_phone').label===masked(f.phone),'列表返回后登录号不一致');
      if(loaded)break;
    }
    await this.tap('#nav_home_item','软钱包',1400);
  }
  uniqueWallet() {
    guard(this.has('#ll_pay_and_collect','#nav_my_item')&&this.one('#main_front_ll_org_info').label==='浙商银行','请停在浙商银行钱包正面首页');
    const number=this.one('~钱包编号').label;
    const matches=this.accounts.filter(a=>walletMatches(a.fields.walletId,number));
    guard(matches.length===1,'首页无法唯一匹配已核实的浙商银行 SIT 钱包');
    const item=matches[0];
    const level=item.fields.walletLevel;
    guard((['二类','四类'].includes(level)||this.historyOnly&&['一类','三类'].includes(level))&&
      this.has(level==='四类'?'匿名钱包':'实名钱包'),'钱包等级与项目登记不符');
    return item;
  }
  balance() { return cents(this.one('#main_tv_front_wallet_balance_amount').label); }
  expectHome(a:DataItem,balance:number) {
    guard(this.uniqueWallet().id===a.id,'当前登录钱包与预期对象不同');
    check(this.balance()===balance,'余额与基线不符，停止操作');
  }
  async openBack(a:DataItem) {
    guard(this.uniqueWallet().id===a.id,'操作前钱包不一致');
    await this.tap('#main_front_iv_top_org_bg','#ll_pay_and_collect');
    await this.wait('更多功能','回到首页');
    guard(this.one('#main_back_iv_top_logo').label==='浙商银行'
      &&this.all('~钱包编号').some(n=>walletMatches(a.fields.walletId,n.label)),'卡背机构或钱包掩码不符');
  }
  async front() {
    await this.wait('更多功能','#main_back_bottom_tv_return_front');
    await this.tap('#main_back_bottom_tv_return_front','更多功能');
    await this.wait('#ll_pay_and_collect');
  }
  async my(a:DataItem) {
    guard(this.uniqueWallet().id===a.id,'登录账号无法核实');
    await this.tap('#nav_my_item','#ll_pay_and_collect');
    await this.wait('软钱包');
    if (!this.has('#tv_me_phone')) await this.swipe(false,'软钱包');
    guard(this.one('#tv_me_phone').label===masked(a.fields.phone),'登录账号掩码不匹配');
  }
  async fromMy() {
    await this.tap('#nav_home_item','软钱包'); await this.waitFront();
  }
  async logout(a:DataItem) {
    await this.my(a);
    await this.logoutFromMy(a);
  }
  async logoutFromMy(a:DataItem) {
    guard(!this.historyOnly,'只读核对不可退出账号');
    guard(this.has('软钱包','#nav_my_item')&&this.one('#tv_me_phone').label===masked(a.fields.phone),'退出前手机号不符');
    await this.swipe(true,'软钱包');
    // 滚动结束后菜单可能再排版。位置未稳定时不点击，避免落在相邻的帮助与反馈。
    let previous=this.one('更多设置').bounds.join();
    for(let i=0;i<3;i++){
      await this.refresh(750);
      const current=this.one('更多设置');
      guard(this.focus.endsWith('MainActivity')&&this.has('#nav_my_item','#nav_home_item')&&
        current.bounds[3]<this.one('#nav_home_item').bounds[1],'更多设置被底栏遮挡或页面变化');
      if(previous===current.bounds.join())break;
      guard(i<2,'更多设置位置不稳定，未退出当前账号');
      previous=current.bounds.join();
    }
    await this.tap('更多设置','#nav_my_item',1400);await this.wait('退出登录','账号与安全');
    await this.tap('退出登录','账号与安全');await this.wait('取消','退出登录');
    await this.tap('退出登录','取消',1500); await this.wait('手机号登录');
  }
  tapPoint(point:readonly [number,number]){
    this.input('tap',String(point[0]),String(point[1]));
  }
  loginNumbers(){
    const kb=sitKeyboard(this.calibration,'login',['switch']);
    guard(kb,'缺少登录数字切换键，未点击');
    this.tapPoint(kb.keys.switch);
  }
  async keys(table:KeyboardName,value:string) {
    const kb=sitKeyboard(this.calibration,table,[...value]);
    guard(kb,'缺少已校准的安全键盘或键位无效');
    for(const c of value) {
      this.tapPoint(kb.keys[c]);await sleep(190);
    }
  }
  loginReady(a:DataItem) {
    guard(!this.historyOnly,'只读核对不可切换登录');
    const p=a.fields.loginPwd;
    guard(this.accounts.includes(a)&&p&&p===loadConventions().loginPwd&&/^[a-z]+\d+$/.test(p),'缺少可恢复的 SIT 登录凭据');
    guard(sitKeyboard(this.calibration,'login',[...p.replace(/\d/g,''),'switch'])&&
      sitKeyboard(this.calibration,'login-num',[...p.replace(/[a-z]/g,'')]),'缺少可恢复的键盘配置');
  }
  async fillLoginPhone(a:DataItem) {
    this.loginReady(a);
    const {phone}=a.fields;
    guard(this.focus.endsWith('PreLoginActivity')&&this.has('手机号登录'),'必须从手机号登录页开始');
    this.touch(this.one('#common_view_decp_account_et'));await sleep(650);
    this.input('keyevent','KEYCODE_MOVE_END',...Array(15).fill('KEYCODE_DEL'));
    this.input('text',phone);await this.refresh();
    const phoneOK=()=>this.one('#common_view_decp_account_et').label.replace(/\D/g,'')===phone;
    guard(phoneOK(),'手机号录入回读不一致');
  }
  async agreeLogin(a:DataItem) {
    this.loginReady(a);
    const phoneOK=()=>this.one('#common_view_decp_account_et').label.replace(/\D/g,'')===a.fields.phone;
    guard(this.focus.endsWith('PreLoginActivity')&&this.has('手机号登录')&&phoneOK(),'登录页或号码已变更');
    if(this.one('#cb_pre_chk_agree').attrs.checked==='false') await this.tap('#cb_pre_chk_agree','手机号登录');
    guard(phoneOK()&&this.one('#cb_pre_chk_agree').attrs.checked==='true','登录页核对失败');
  }
  async requestLogin(a:DataItem) {
    this.loginReady(a);
    guard(this.focus.endsWith('PreLoginActivity')&&this.one('#common_view_decp_account_et').label.replace(/\D/g,'')===a.fields.phone&&
      this.one('#cb_pre_chk_agree').attrs.checked==='true','登录对象或协议状态已变化');
    await this.tap('验证并登录','手机号登录',1900);
    if(this.has('同意并登录')) await this.tap('同意并登录','同意并登录',1900);
  }
  async waitSmsReady(phone:string) {
    const page=()=>this.focus.endsWith('VerifyCodeActivity')&&this.has('#tv_send_vcode','#verify_input','请输入验证码');
    await this.until(page,'短信验证控件未加载完整');
    const timer=()=>this.all('#tv_notice').some(n=>/^[1-9]\d*秒后重发验证码$/.test(n.label.replace(/\s/g,'')));
    const verify=()=>{
      guard(page()&&this.one('#tv_send_vcode').label.endsWith(masked(phone))&&!this.one('#verify_input').label,
        '短信验证对象或输入状态不一致');
    };
    verify();
    await this.until(timer,'未看到有效短信倒计时，不输入验证码',4);
    // 有时输入框先于发送状态出现。在第二次读屏确认同号、空框和有效倒计时。
    await this.refresh(900);
    verify();
    guard(timer()&&!this.has('重新发送'),'短信页没有有效倒计时，未提交');
  }
  async login(a:DataItem,expected:'active'|'wallet-lost'|'blocked'|'register'|'fresh-home'|'empty'='active') {
    if(expected==='register'||expected==='fresh-home'){
      guard(a.env==='sit'&&a.app===sitApp&&a.id.startsWith('sit-fresh-')&&a.skip&&a.fields.freshRun&&
        a.fields.bank==='浙商银行'&&(expected!=='register'||a.fields.walletState==='待注册'&&!a.verified&&!a.fields.walletId),
        '此入口只允许本次创建的专用测试号');
    } else if(expected==='empty'){
      guard(a.id==='sit-round11-01'&&a.env==='sit'&&a.app===sitApp&&a.verified&&!a.skip&&
        a.fields.walletState==='未开通'&&!a.fields.walletId&&!a.fields.bank,'只允许已登记的无钱包协议样本');
    } else if(expected!=='active')guard((a.id===nameAccount||a===this.lossActor)&&a.fields.walletLevel==='四类','仅限专用匿名号验证挂失和解挂后的登录状态');
    await this.fillLoginPhone(a);await this.agreeLogin(a);await this.requestLogin(a);
    await this.until(()=>this.has('当前账号已挂失')||this.focus.endsWith('VerifyCodeActivity')||
      this.focus.endsWith('VerifyLoginPwdActivity')||this.focus.endsWith('MainActivity'),'登录未进入可核实的验证页面');
    if(this.focus.endsWith('VerifyCodeActivity')){
      await this.submitLoginSms(a);
    }
    return this.completeLogin(a,expected);
  }
  async submitLoginSms(a:DataItem,business:'登录'|'修改支付密码'='登录') {
      this.loginReady(a);
      await this.waitSmsReady(a.fields.phone);
      if(business==='修改支付密码')guard(this.has(business),'同号验证业务发生变化');
      const code=loadConventions().smsCode;
      guard(/^\d{6}$/.test(code),'未配置 SIT 验证码');
      this.touch(this.one('#verify_input'));await sleep(450);
      for(const digit of code){ this.input('text',digit);await sleep(145); }
      await this.refresh(2400);
      await this.until(()=>!this.focus.endsWith('VerifyCodeActivity'),business+'短信已输入，页面未跳转，请核实状态，未重复提交',4);
  }
  private async completeLogin(a:DataItem,expected:'active'|'wallet-lost'|'blocked'|'register'|'fresh-home'|'empty'){
    const {phone}=a.fields;
    if(expected==='register'){
      await this.wait('注册账号','注册须知','同意并注册','#ivPhoneNumText');
      guard(this.focus.endsWith('PreLoginActivity')&&this.one('#ivPhoneNumText').label.replace(/\D/g,'')===phone,
        '未确认全新账号注册页面，不登录已有账号');
      return;
    }
    if(expected==='blocked'){
      await this.wait('当前账号已挂失','解除挂失','取消');
      check(this.focus.endsWith('PreLoginActivity')&&this.one('#commonview_notice_ensure_lines').label==='解除挂失'&&
        !this.has('#nav_my_item'),'未拦截专用号登录');
      return;
    }
    if(this.focus.endsWith('VerifyLoginPwdActivity'))await this.submitLoginPassword(a);
    return this.finishLogin(a,expected);
  }
  async submitLoginPassword(a:DataItem,temporary?:string) {
      this.loginReady(a);
      const {phone}=a.fields;
      const loginPwd=temporary??a.fields.loginPwd;
      guard(temporary===undefined||['sit-round6-01','sit-yujianping'].includes(a.id)&&/^[a-z]{5}\d{5}$/.test(loginPwd)&&
        loginPwd!==a.fields.loginPwd,'临时凭据或重置对象不符');
      guard(this.focus.endsWith('VerifyLoginPwdActivity'),'未进入登录密码验证页');
      await this.wait('验证登录密码','#verifyLoginAccount','#verifyLoginPwd');
      guard(this.has('验证登录密码')&&this.one('#verifyLoginAccount').label===masked(phone)
        &&this.one('#verifyLoginPwd').label==='请输入登录密码','登录验密对象不符');
      this.touch(this.one('#verifyLoginPwd'));await sleep(1150);
      await this.keys('login',loginPwd.replace(/\d/g,''));
      this.loginNumbers();await sleep(500);
      await this.keys('login-num',loginPwd.replace(/[a-z]/g,''));await this.refresh(600);
      guard(this.one('#verifyLoginPwd').label.length===loginPwd.length&&this.one('#verifyLoginPwdBtn').attrs.enabled==='true','登录密码长度不匹配');
      guard(this.one('#verifyLoginAccount').label===masked(phone),'登录密码验证对象变化');
      await this.tap('#verifyLoginPwdBtn','验证登录密码',4500);
  }
  async finishLogin(a:DataItem,expected:'active'|'wallet-lost'|'fresh-home'|'empty'='active'){
    const {phone}=a.fields;
    if(this.has('跳过引导')) await this.tap('跳过引导','跳过引导');
    if(this.has('#iv_guide_close')) await this.tap('#iv_guide_close','#iv_guide_close');
    if(expected==='empty'){
      await this.wait('#cl_main_no_wallet','#nav_my_item');
      guard(this.focus.endsWith('MainActivity')&&!this.has('~钱包编号')&&!this.has('#ll_pay_and_collect'),'未确认空钱包首页');
      return;
    }
    if(expected==='fresh-home'){
      await this.until(()=>this.has('#nav_my_item')&&(this.has('#cl_main_no_wallet')||this.has('#ll_pay_and_collect')),
        '重新登录后未显示钱包首页');
      return;
    }
    if(expected==='wallet-lost'){
      await this.until(()=>!!this.lostHome(a),'登录已完成，但无法确认挂失钱包首页状态');
      const home=this.lostHome(a);
      guard(home,'解挂账号后钱包状态异常');
      await this.tap('#nav_my_item',home==='empty'?'#cl_main_no_wallet':'#ll_pay_and_collect');await this.wait('软钱包');
      if(!this.has('#tv_me_phone'))await this.swipe(false,'软钱包');
      guard(this.one('#tv_me_phone').label===masked(phone),'解挂后登录号码不符');
      return home;
    }
    await this.waitFront(a);
    guard(this.uniqueWallet().id===a.id,'登录后钱包身份不匹配');
  }
}
