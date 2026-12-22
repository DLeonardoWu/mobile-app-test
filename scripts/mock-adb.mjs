// 模拟 adb：给离线端到端测试用（MTEST_ADB 指向 mock-adb.cmd）。
// 覆盖 devices / uiautomator dump（含合并成一条 shell 的写法）/ cat / input / dumpsys / wm size / getprop / screencap。
// 状态落在 MTEST_MOCK_STATE（默认系统临时目录），便于跨进程模拟「点一下换一屏」。
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STATE = process.env.MTEST_MOCK_STATE || join(tmpdir(), 'mtest-mock-state.json');

function load() {
  try {
    return JSON.parse(readFileSync(STATE, 'utf8'));
  } catch {
    return { screen: 'home', field: '', clicks: 0 };
  }
}
function save(s) {
  writeFileSync(STATE, JSON.stringify(s), 'utf8');
}

// 去掉 -s <serial>
const a = [];
for (let i = 0; i < process.argv.length - 2; i++) {
  const x = process.argv[i + 2];
  if (x === '-s') { i++; continue; }
  a.push(x);
}
const shell = a[0] === 'shell' ? a.slice(1).join(' ') : '';

// 同一份 SMOKE-SETTINGS 流程，底栏和“更多设置”随模拟机的窗口移动。
function settingsControls(s){
  const [w,h]=s.overrideSize.split('x').map(Number);
  if(s.screen==='settings')return [['title','更多设置',w/2,110],['security','账号与安全',w/2,300]];
  const home=s.screen==='home';
  const rows=[['nav_home_item','首页',w/4,h-86,home],['nav_my_item','我的',w*3/4,h-86,!home]];
  if(home)rows.push(['ll_pay_and_collect','收付钱',w/2,h/2]);
  else {
    rows.push(['total','钱包总资产',w/2,150]);
    if(s.scrolled)rows.push(['settings','更多设置',w/2,h-340]);
  }
  return rows;
}

function xmlFor(s) {
  if(s.adaptSettings){
    return '<hierarchy rotation="0">'+settingsControls(s).map(([id,text,x,y,selected])=>
      `<node package="cn.gov.pbc.dcep" resource-id="cn.gov.pbc.dcep:id/${id}" text="${text}" selected="${!!selected}" bounds="[${x-50},${y-30}][${x+50},${y+30}]" />`
    ).join('')+'</hierarchy>';
  }
  if(s.studio){
    const home=s.screen==='home';
    const rows=[['nav_home_item','首页',home],['nav_my_item','我的',!home],...(home?
      [['ll_pay_and_collect','收付'],['main_front_ll_org_info','浙商银行'],['number','钱包编号1000********0001'],
       ['type','实名钱包'],['main_tv_front_wallet_balance_amount',s.changed&&s.clicks?'¥2.00':'¥1.00']]:[['wallet','软钱包']])];
    return '<hierarchy rotation="0">'+rows.map(([id,text,selected],i)=>
      `<node package="cn.gov.pbc.dcep" class="android.widget.Button" resource-id="cn.gov.pbc.dcep:id/${id}" text="${text}" selected="${!!selected}" bounds="[100,${100+i*150}][300,${200+i*150}]" />`
    ).join('')+'</hierarchy>';
  }
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  if (s.screen === 'detail') {
    return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">`
      + `<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example" bounds="[0,0][1080,2376]">`
      + `<node index="0" text="详情页" resource-id="tv_detail" class="android.widget.TextView" content-desc="" bounds="[0,0][1080,120]" />`
      + `<node index="1" text="${esc(s.field)}" resource-id="et_phone" class="android.widget.EditText" content-desc="" bounds="[100,600][900,700]" />`
      + `<node index="2" text="提交" resource-id="btn_submit" class="android.widget.Button" content-desc="" bounds="[100,800][300,900]" />`
      + `<node index="3" text="返回" resource-id="btn_back" class="android.widget.Button" content-desc="" bounds="[900,100][1000,200]" />`
      + `</node></hierarchy>`;
  }
  if (s.screen === 'result') {
    return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">`
      + `<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example" bounds="[0,0][1080,2376]">`
      + `<node index="0" text="提交成功" resource-id="tv_result" class="android.widget.TextView" content-desc="" bounds="[0,0][1080,120]" />`
      + `</node></hierarchy>`;
  }
  return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">`
    + `<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example" bounds="[0,0][1080,2376]">`
    + `<node index="0" text="${esc(s.title ?? '首页')}" resource-id="tv_home" class="android.widget.TextView" content-desc="" bounds="[0,0][1080,120]" />`
    + '<node text="隐藏项" bounds="[0,0][0,0]" /><node text="不可见" visible-to-user="false" bounds="[100,600][300,700]" />'
    + (s.dialog ? '<node text="导航提示" bounds="[100,100][480,180]" /><node text="关闭" bounds="[800,400][900,500]" />' : '')
    + (s.scrolls >= 2 ? '<node text="更多" bounds="[300,700][800,780]" />' : '')
    + (s.duplicate ? '<node text="去详情" bounds="[100,600][300,700]" />' : '')
    + `<node index="1" text="去详情" resource-id="btn_go" class="android.widget.Button" content-desc="" bounds="[100,200][300,300]" />`
    + `<node index="2" text=" 同意协议 " resource-id="tv_agree" class="android.widget.TextView" content-desc="" bounds="[100,400][500,480]" />`
    + `<node index="3" text="Connected devices" resource-id="android:id/title" class="android.widget.TextView" content-desc="" bounds="[100,800][700,900]" />`
    + `</node></hierarchy>`;
}

function activityFor(s) {
  if(s.studio||s.adaptSettings)return 'cn.gov.pbc.dcep/.MainActivity';
  if (s.screen === 'detail') return 'com.example/.DetailActivity';
  if (s.screen === 'result') return 'com.example/.ResultActivity';
  return 'com.example/.HomeActivity';
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNggIP/DAwAAwsBAP/eVGgAAAAASUVORK5CYII=',
  'base64',
);

if (a[0] === 'devices') {
  process.stdout.write(`List of devices attached\n${process.env.MTEST_MOCK_SERIAL || 'mock-1'}\tdevice product:mock model:MockDevice device:mock transport_id:1\n`);
  if(load().secondDevice)process.stdout.write('other-serial\tdevice model:OtherDevice transport_id:2\n');
} else if (a[0] === 'shell' && shell.includes('uiautomator dump')) {
  const s = load();
  const delayed = s.pendingFrames > 0;
  if (delayed) { s.pendingFrames--; save(s); }
  let xml = delayed ? xmlFor(s).replace('btn_go', 'not_ready') : xmlFor(s);
  if(s.goBounds)xml=xml.replace('[100,200][300,300]',s.goBounds);
  if(s.partialHome>0){s.partialHome--;save(s);xml=xml.replace('tv_home','loading');}
  process.stdout.write('UI hierchary dumped to: /sdcard/mtest-window.xml\n' + xml);
} else if (a[0] === 'shell' && /^cat /.test(shell)) {
  process.stdout.write(xmlFor(load()));
} else if (a[0] === 'shell' && /^input tap /.test(shell)) {
  const [, , x, y] = shell.split(/\s+/).map((v) => Number(v));
  const s = load();
  s.lastTap=[x,y];
  if(s.adaptSettings){
    const hit=settingsControls(s).find(([, ,cx,cy])=>Math.abs(cx-x)<50&&Math.abs(cy-y)<30);
    const next=hit&&({nav_my_item:'my',nav_home_item:'home',settings:'settings'})[hit[0]];
    if(!next)process.exit(1);
    s.screen=next;
  }else if(s.studio)s.screen=y===300?'my':'home';
  else if (s.dialog && x === 850 && y === 450) s.dialog = false;
  else if (s.screen === 'home' && x >= 100 && x <= 300 && y >= 200 && y <= 300) s.screen = 'detail';
  else if (s.screen === 'detail' && x >= 100 && x <= 300 && y >= 800 && y <= 900 && s.field) s.screen = 'result';
  else if (s.screen === 'detail' && x >= 900 && x <= 1000 && y >= 100 && y <= 200) { s.screen = 'home'; s.field = ''; }
  s.clicks = (s.clicks ?? 0) + 1;
  if (s.blankAfterClick) { s.blankFocus = 1; s.blankAfterClick = false; }
  save(s);
  process.stdout.write('ok\n');
} else if (a[0] === 'shell' && /^input text /.test(shell)) {
  const value = shell.replace(/^input text /, '').replace(/%s/g, ' ');
  const s = load();
  s.field = (s.field ?? '') + value;
  save(s);
  process.stdout.write('ok\n');
} else if (a[0] === 'shell' && /^input swipe /.test(shell)) {
  const s = load();
  s.lastSwipe = shell;
  if(s.adaptSettings){
    const [w,h]=s.overrideSize.split('x').map(Number);
    const [x,y,endX,endY]=a.slice(3,7).map(Number);
    if(s.screen!=='my'||x!==w/2||x!==endX||y>=h-160||endY<=160||y-endY<h*0.4)process.exit(1);
    s.scrolled=true;
  }
  if (/^input swipe 540 1806 540 689 350$/.test(shell)) s.scrolls = (s.scrolls ?? 0) + 1;
  save(s);
  process.stdout.write('ok\n');
} else if (a[0] === 'shell' && /^input keyevent /.test(shell)) {
  if (shell === 'input keyevent KEYCODE_BACK') {
    const s = load();
    if (s.screen === 'detail') s.screen = 'home';
    if (s.adaptSettings && s.screen === 'settings') s.screen = 'my';
    save(s);
  }
  process.stdout.write('ok\n');
} else if (a[0] === 'shell' && /^dumpsys window/.test(shell)) {
  const s = load();
  if (s.blankFocus > 0) {
    s.blankFocus--;
    save(s);
    process.stdout.write('mCurrentFocus=null\n');
  } else process.stdout.write(`mCurrentFocus=Window{abc123 u0 ${activityFor(s)}}\n`);
} else if (a[0] === 'shell' && /^wm size/.test(shell)) {
  const {physicalSize='1080x2376',overrideSize}=load();
  process.stdout.write('Physical size: '+physicalSize+'\n'+(overrideSize?'Override size: '+overrideSize+'\n':''));
 } else if (load().studio && shell==='getprop ro.product.model') {
  process.stdout.write(load().model||'V2133A');
} else if (load().studio && shell==='getprop ro.build.version.release') {
  process.stdout.write('14');
} else if (load().studio && shell==='dumpsys package cn.gov.pbc.dcep') {
  process.stdout.write('versionName='+(load().appVersion||'1.6.0.4239'));
} else if (a[0] === 'shell' && /^getprop/.test(shell)) {
  process.stdout.write('[ro.build.version.release]: [14]\n[ro.product.model]: [MockDevice]\n');
} else if (a[0] === 'shell' && /^pm clear /.test(shell)) {
  save({ screen: 'home', field: '', clicks: 0 });
  process.stdout.write('Success\n');
} else if (a[0] === 'shell' && /^(settings get|ime list|ime set)/.test(shell)) {
  if (/^settings get/.test(shell)) process.stdout.write('com.example/.MockIme\n');
  else if (/^ime list/.test(shell)) process.stdout.write('com.example/.MockIme\n');
  else process.stdout.write('ok\n');
} else if (a[0] === 'shell' && /^(rm|sleep|pkill)/.test(shell)) {
  process.stdout.write('ok\n');
} else if (a[0] === 'exec-out' && a[1] === 'screencap') {
  const s=load();
  if(s.blankShots>0){
    s.blankShots--;save(s);
    process.stdout.write(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAC0lEQVR4nGNgQAYAAA4AAamRc7EAAAAASUVORK5CYII=','base64'));
  }else if(s.truncatedShots>0){
    s.truncatedShots--;
    save(s);
    process.stdout.write(PNG.subarray(0,-8));
  }else process.stdout.write(PNG);
} else if (a[0] === 'exec-out' && a[1] === 'cat') {
  process.stdout.write(PNG);
} else {
  process.stderr.write(`mock-adb: 未处理 ${JSON.stringify(a)}\n`);
  process.exit(9);
}
