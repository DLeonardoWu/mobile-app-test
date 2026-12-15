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

function xmlFor(s) {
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
  if (s.screen === 'detail') return 'com.example/.DetailActivity';
  if (s.screen === 'result') return 'com.example/.ResultActivity';
  return 'com.example/.HomeActivity';
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

if (a[0] === 'devices') {
  process.stdout.write(`List of devices attached\n${process.env.MTEST_MOCK_SERIAL || 'mock-1'}\tdevice product:mock model:MockDevice device:mock transport_id:1\n`);
} else if (a[0] === 'shell' && shell.includes('uiautomator dump')) {
  const s = load();
  const delayed = s.pendingFrames > 0;
  if (delayed) { s.pendingFrames--; save(s); }
  const xml = delayed ? xmlFor(s).replace('btn_go', 'not_ready') : xmlFor(s);
  process.stdout.write('UI hierchary dumped to: /sdcard/mtest-window.xml\n' + xml);
} else if (a[0] === 'shell' && /^cat /.test(shell)) {
  process.stdout.write(xmlFor(load()));
} else if (a[0] === 'shell' && /^input tap /.test(shell)) {
  const [, , x, y] = shell.split(/\s+/).map((v) => Number(v));
  const s = load();
  if (s.dialog && x === 850 && y === 450) s.dialog = false;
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
  if (/^input swipe 540 1806 540 689 350$/.test(shell)) s.scrolls = (s.scrolls ?? 0) + 1;
  save(s);
  process.stdout.write('ok\n');
} else if (a[0] === 'shell' && /^input keyevent /.test(shell)) {
  if (shell === 'input keyevent KEYCODE_BACK') {
    const s = load();
    if (s.screen === 'detail') s.screen = 'home';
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
  process.stdout.write('Physical size: 1080x2376\n');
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
  process.stdout.write(PNG);
} else if (a[0] === 'exec-out' && a[1] === 'cat') {
  process.stdout.write(PNG);
} else {
  process.stderr.write(`mock-adb: 未处理 ${JSON.stringify(a)}\n`);
  process.exit(9);
}
