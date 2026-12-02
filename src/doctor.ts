// 环境自检：不抛异常，缺失项如实报告。
// 注意：本机当前无 adb / 无 Android SDK / 无设备，doctor 应把它如实标为 missing，而不是假装就绪。
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';

export interface DoctorItem {
  name: string;
  status: 'ok' | 'warn' | 'missing';
  detail: string;
}

const EXT =
  process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase())
    : [''];

export function which(name: string): string | null {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of EXT) {
      const p = join(dir, name + ext);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

function version(cmd: string, args: string[]): string {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    return out.split(/\r?\n/)[0] || '(无输出)';
  } catch (e) {
    return `(无法获取版本: ${(e as Error).message})`;
  }
}

export function runDoctor(): { items: DoctorItem[]; ready: boolean } {
  const items: DoctorItem[] = [];
  const critical = ['adb', 'java', 'maestro'];
  const found: Record<string, boolean> = {};

  items.push({ name: 'node', status: 'ok', detail: process.version });

  const adb = which('adb');
  found.adb = !!adb;
  items.push(
    adb
      ? { name: 'adb', status: 'ok', detail: `${adb} — ${version(adb, ['--version'])}` }
      : { name: 'adb', status: 'missing', detail: '未在 PATH 找到 adb；安装 platform-tools 并加入 PATH' },
  );

  const java = which('java');
  found.java = !!java;
  items.push(
    java
      ? { name: 'java', status: 'ok', detail: `${java} — ${version(java, ['-version'])}` }
      : { name: 'java', status: 'missing', detail: 'Maestro 需要 Java 17+' },
  );

  const maestro = which('maestro');
  found.maestro = !!maestro;
  items.push(
    maestro
      ? { name: 'maestro', status: 'ok', detail: maestro }
      : { name: 'maestro', status: 'missing', detail: '安装 Maestro CLI（确定性回放底座）' },
  );

  const ah = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? '';
  items.push(
    ah
      ? { name: 'ANDROID_HOME', status: 'ok', detail: ah }
      : { name: 'ANDROID_HOME', status: 'warn', detail: '未设置；模拟器与 sdkmanager 需要' },
  );

  if (adb) {
    const d = spawnSync(adb, ['devices', '-l'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] });
    if (d.error) {
      items.push({ name: 'device', status: 'warn', detail: `无法查询设备: ${d.error.message}` });
    } else {
      const lines = (d.stdout ?? '').split(/\r?\n/).slice(1).filter((l) => l.trim() !== '');
      if (lines.length === 0) {
        items.push({ name: 'device', status: 'missing', detail: '没有已连接设备（模拟器需先启用硬件加速）' });
      } else {
        items.push({ name: 'device', status: 'ok', detail: lines.map((l) => l.trim()).join(' | ') });
      }
    }
  } else {
    items.push({ name: 'device', status: 'missing', detail: '需先安装 adb' });
  }

  const modelName = process.env.MIDSCENE_MODEL_NAME ?? '';
  const modelKey = process.env.MIDSCENE_MODEL_API_KEY ?? '';
  items.push(
    modelName
      ? { name: 'semantic-model', status: 'ok', detail: `MIDSCENE_MODEL_NAME=${modelName}${modelKey ? '（已配 key）' : '（缺 key）'}` }
      : { name: 'semantic-model', status: 'warn', detail: '未配 MIDSCENE_MODEL_NAME；语义探索（explore）阶段才需要，确定性回放不需要' },
  );

  const ready = critical.every((c) => found[c]);
  return { items, ready };
}
