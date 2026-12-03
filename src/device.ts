// 设备面：adb 薄封装。职责写死（设计文档 §3.2）：连接/复位/快照/录屏/日志/属性/输入法/解锁。
// adb 路径可用环境变量 MTEST_ADB 覆盖（多版本 adb / 自测）。
// 解析逻辑全部是纯函数，可脱离 adb 直接单测。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { runCmd, runCmdRaw, which } from './util.ts';

// 找 adb：环境变量 > PATH > SDK 常见路径（不依赖 PATH，agent 直接能跑）
export function adbCmd(): string {
  if (process.env.MTEST_ADB) return process.env.MTEST_ADB;
  const onPath = which('adb');
  if (onPath) return onPath;
  const local = process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Local');
  const candidates = [
    join(local, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
    join(process.env.ANDROID_HOME ?? '', 'platform-tools', 'adb.exe'),
    'D:\\Android\\platform-tools\\adb.exe',
    'adb',
  ];
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return 'adb';
}

export interface DeviceInfo {
  serial: string;
  state: string;
  model?: string;
  product?: string;
  transport?: string;
}

// ---- 纯函数 ----

export function parseDevicesList(output: string): DeviceInfo[] {
  const devices: DeviceInfo[] = [];
  for (const line of output.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l === 'List of devices attached' || l.startsWith('*')) continue;
    const parts = l.split(/\s+/);
    if (parts.length < 2) continue;
    const info: DeviceInfo = { serial: parts[0], state: parts[1] };
    for (const tok of parts.slice(2)) {
      const idx = tok.indexOf(':');
      if (idx <= 0) continue;
      const k = tok.slice(0, idx);
      const v = tok.slice(idx + 1);
      if (k === 'model') info.model = v;
      else if (k === 'product') info.product = v;
      else if (k === 'transport_id') info.transport = v;
    }
    devices.push(info);
  }
  return devices;
}

export function stripDumpBanner(output: string): string {
  const lines = output.split(/\r?\n/);
  const idx = lines.findIndex((l) => l.trim().startsWith('<?xml') || l.trim().startsWith('<hierarchy'));
  return idx >= 0 ? lines.slice(idx).join('\n') : output;
}

export function parseProps(output: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    const m = /^\[([^\]]+)\]:\s*\[(.*)\]$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

// ---- 命令封装 ----

export function deviceList(): { ok: boolean; devices: DeviceInfo[]; message?: string } {
  const r = runCmd(adbCmd(), ['devices', '-l']);
  if (r.error) return { ok: false, devices: [], message: `adb 不可用: ${r.error}` };
  if (!r.ok) return { ok: false, devices: [], message: r.stderr || 'adb devices 失败' };
  return { ok: true, devices: parseDevicesList(r.stdout) };
}

export function deviceReset(serial: string, pkg: string): { ok: boolean; message?: string } {
  const r = runCmd(adbCmd(), ['-s', serial, 'shell', 'pm', 'clear', pkg]);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  if (!r.ok) return { ok: false, message: r.stderr || `pm clear ${pkg} 失败` };
  return { ok: true, message: r.stdout.trim() || 'Success' };
}

export function deviceSnapshot(serial: string): { ok: boolean; hierarchy?: string; message?: string } {
  // 新版 Android 上 `uiautomator dump /dev/tty` 不再把 XML 打到 stdout，只回 banner。
  // 可靠做法：dump 到设备文件 → cat 读回 → 清理。
  const remote = '/sdcard/mtest-window.xml';
  const dump = runCmd(adbCmd(), ['-s', serial, 'shell', 'uiautomator', 'dump', remote]);
  if (dump.error) return { ok: false, message: `adb 不可用: ${dump.error}` };
  if (!dump.ok) return { ok: false, message: dump.stderr || 'uiautomator dump 失败' };
  const cat = runCmd(adbCmd(), ['-s', serial, 'shell', 'cat', remote]);
  if (cat.error) return { ok: false, message: `adb 不可用: ${cat.error}` };
  if (!cat.ok) return { ok: false, message: cat.stderr || '读取层级失败' };
  runCmd(adbCmd(), ['-s', serial, 'shell', 'rm', remote]);
  return { ok: true, hierarchy: stripDumpBanner(cat.stdout) };
}

// 开始录屏（后台，不阻塞；最多 180s 自动停）
export function startScreenRecord(serial: string): void {
  try {
    spawn(adbCmd(), ['-s', serial, 'shell', 'screenrecord', '--time-limit', '180', '/sdcard/mtest.mp4'], {
      stdio: 'ignore',
      detached: true,
    }).unref();
  } catch {
    /* 录屏失败不影响主流程 */
  }
}

// 停止录屏并取回 mp4
export function stopScreenRecord(serial: string): { ok: boolean; mp4?: Buffer } {
  runCmd(adbCmd(), ['-s', serial, 'shell', 'pkill', '-INT', 'screenrecord']);
  runCmd(adbCmd(), ['-s', serial, 'shell', 'sleep', '1']);
  const r = runCmdRaw(adbCmd(), ['-s', serial, 'exec-out', 'cat', '/sdcard/mtest.mp4']);
  if (r.ok && r.buffer.length > 0) return { ok: true, mp4: r.buffer };
  return { ok: false };
}

export function deviceScreenshot(serial: string): { ok: boolean; png?: Buffer; message?: string } {
  const r = runCmdRaw(adbCmd(), ['-s', serial, 'exec-out', 'screencap', '-p']);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  if (!r.ok || r.buffer.length === 0) return { ok: false, message: 'screencap 失败或返回空数据' };
  return { ok: true, png: r.buffer };
}

export function deviceProps(serial: string): { ok: boolean; props?: Record<string, string>; message?: string } {
  const r = runCmd(adbCmd(), ['-s', serial, 'shell', 'getprop']);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  if (!r.ok) return { ok: false, message: r.stderr || 'getprop 失败' };
  return { ok: true, props: parseProps(r.stdout) };
}

export function deviceUnlock(serial: string): { ok: boolean; message?: string } {
  const r = runCmd(adbCmd(), ['-s', serial, 'shell', 'input', 'keyevent', '82']);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  return { ok: true, message: '已发送解锁 keyevent 82' };
}

export function deviceLogcat(serial: string): { ok: boolean; log?: string; message?: string } {
  const r = runCmd(adbCmd(), ['-s', serial, 'logcat', '-d', '-v', 'threadtime']);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  return { ok: true, log: r.stdout };
}
