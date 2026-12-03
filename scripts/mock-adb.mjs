// 模拟 adb：给离线端到端测试用（MTEST_ADB 指向 mock-adb.cmd）。
// 覆盖 devices / uiautomator dump / cat / rm / input / getprop / screencap。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// 假层级：一个「Connected devices」列表项 + 一个「搜索」输入框（带稳定 id）
const H =
  `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">` +
  `<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.android.settings" bounds="[0,0][1080,2400]">` +
  `<node index="0" text="Connected devices" resource-id="android:id/title" class="android.widget.TextView" content-desc="" bounds="[100,800][700,900]" />` +
  `<node index="1" text="搜索" resource-id="et_search" class="android.widget.EditText" content-desc="" bounds="[100,300][980,400]" />` +
  `</node></hierarchy>`;

// 去掉 -s <serial>
const a = [];
for (let i = 0; i < process.argv.length - 2; i++) {
  const x = process.argv[i + 2];
  if (x === '-s') { i++; continue; }
  a.push(x);
}

if (a[0] === 'devices') {
  process.stdout.write('List of devices attached\nmock-1\tdevice product:mock model:MockDevice device:mock transport_id:1\n');
} else if (a[0] === 'shell' && a[1] === 'uiautomator' && a[2] === 'dump') {
  process.stdout.write(`UI hierchary dumped to: ${a[3]}\n`);
} else if (a[0] === 'shell' && a[1] === 'cat') {
  process.stdout.write(H);
} else if (a[0] === 'shell' && (a[1] === 'rm' || a[1] === 'input')) {
  process.stdout.write('ok\n');
} else if (a[0] === 'shell' && a[1] === 'getprop') {
  process.stdout.write('[ro.build.version.release]: [14]\n');
} else if (a[0] === 'exec-out' && a[1] === 'screencap') {
  // 复用一张真实截图充当"当前屏幕"
  const png = readFileSync(join(here, '..', 'reports', 'SETTINGS-002-1796216120965', 'screen.png'));
  process.stdout.write(png);
} else {
  process.stderr.write(`mock-adb: 未处理 ${JSON.stringify(a)}\n`);
  process.exit(9);
}
