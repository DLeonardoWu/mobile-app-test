// 设备面：adb 薄封装。职责写死：连接/复位/快照/日志/属性（输入法在 kb.ts）。
// adb 路径可用环境变量 MTEST_ADB 覆盖（多版本 adb / 自测）。
// 解析逻辑全部是纯函数，可脱离 adb 直接单测。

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
  // 回放要快：层级获取是回放的主要开销（uiautomator 自身要等界面 idle，约 2s），
  // 所以把 dump + cat + 清理压成一次 adb 往返（原来 3 次往返约 2.5s → 2.3s）。
  const remote = `/sdcard/mtest-${process.pid}-${Date.now()}.xml`;
  const r = runCmd(adbCmd(), [
    '-s', serial, 'shell',
    `uiautomator dump ${remote} >/dev/null 2>&1 && cat ${remote}; rm -f ${remote} >/dev/null 2>&1`,
  ]);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  if (!r.ok) return { ok: false, message: r.stderr || 'uiautomator dump 失败' };
  const xml = stripDumpBanner(r.stdout ?? '');
  if (!xml.includes('<hierarchy') || !xml.includes('</hierarchy>')) return { ok: false, message: '层级为空（界面可能已息屏或被遮挡）' };
  return { ok: true, hierarchy: xml };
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

export function deviceLogcat(serial: string): { ok: boolean; log?: string; message?: string } {
  const r = runCmd(adbCmd(), ['-s', serial, 'logcat', '-d', '-v', 'threadtime']);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  return { ok: true, log: r.stdout };
}
