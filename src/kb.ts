import { readOnce } from './readBatch.ts';
// 安全键盘坐标表：FLAG_SECURE 的密码键盘截图黑、层级读不到，只能盲点坐标。
// 每个「app + 键盘名 + 屏幕分辨率」一张表，存 assets/kb/<app>/<name>@<WxH>.yaml。
// 参考 regression 框架的坐标盲点法（common/kb.py）；坐标需真机校准。
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { adbCmd } from './device.ts';
import { sleep } from './executor.ts';
import { runCmd } from './util.ts';
import {inside, viewport} from './screenLayout.ts';

export type Coord = [number, number];

export interface KbMap {
  app: string;
  name: string;
  screen: string; // "1260x2844"
  keys: Record<string, Coord>;
}

// 使用前先检查本次所需的整组键位，避免输入到一半才发现缺键或越界。
export function invalidKeys(map:KbMap|null, app:string, name:string, screen:string, keys:string[]){
  const view=viewport(screen);
  const distinct=[...new Set(keys)];
  if(!view||!map||map.app!==app||map.name!==name||map.screen!==screen)return distinct;
  const seen=new Set<string>();
  return distinct.filter(k=>{
    const xy=map.keys?.[k];
    if(!Array.isArray(xy)||xy.length!==2||!inside(view,xy[0],xy[1])||xy[0]===0||xy[1]===0||seen.has(xy.join()))return true;
    seen.add(xy.join());
    return false;
  });
}

function assetsDir(): string {
  return process.env.MTEST_ASSETS_DIR ?? join(process.cwd(), 'assets');
}

function kbPath(app: string, name: string, screen: string): string {
  return join(assetsDir(), 'kb', app, `${name}@${screen}.yaml`);
}

export function loadKb(app: string, name: string, screen: string): KbMap | null {
  return readOnce(`kb:${app}/${name}/${screen}`, () => readKb(app, name, screen));
}

function readKb(app: string, name: string, screen: string): KbMap | null {
  const p = kbPath(app, name, screen);
  if (!existsSync(p)) return null;
  try {
    return parse(readFileSync(p, 'utf8')) as KbMap;
  } catch {
    return null;
  }
}

export function saveKb(map: KbMap): void {
  const p = kbPath(map.app, map.name, map.screen);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, stringify(map), 'utf8');
}

export function ensureKb(app: string, name: string, screen: string): KbMap {
  return loadKb(app, name, screen) ?? { app, name, screen, keys: {} };
}

export function setKey(map: KbMap, ch: string, x: number, y: number): void {
  map.keys[ch] = [x, y];
}

export function kbList(): { app: string; name: string; screen: string; keys: number }[] {
  return readOnce('keyboards', () => readKbList());
}

function readKbList(): { app: string; name: string; screen: string; keys: number }[] {
  const dir = join(assetsDir(), 'kb');
  if (!existsSync(dir)) return [];
  const out: { app: string; name: string; screen: string; keys: number }[] = [];
  for (const app of readdirSync(dir)) {
    const ad = join(dir, app);
    if (!existsSync(ad)) continue;
    for (const f of readdirSync(ad)) {
      const m = f.match(/^(.+)@(\d+x\d+)\.yaml$/);
      if (!m) continue;
      const map = loadKb(app, m[1], m[2]);
      out.push({ app, name: m[1], screen: m[2], keys: map ? Object.keys(map.keys).length : 0 });
    }
  }
  return out;
}

// 设备屏幕分辨率（wm size → "Physical size: 1260x2844"）
export function deviceScreen(serial: string): string {
  const r = runCmd(adbCmd(), ['-s', serial, 'shell', 'wm', 'size']);
  if (!r.ok) return '';
  return (r.stdout.match(/\d+x\d+/g) ?? []).at(-1) ?? '';
}

// 确保当前是可见的原生输入法（uiautomator2 的 send_keys 会切成不可见的 FastInputIME，
// 导致 app 的安全键盘不弹出、坐标全落空）。返回最终输入法 ID。
export async function ensureNativeIme(serial: string): Promise<string> {
  const cur = (runCmd(adbCmd(), ['-s', serial, 'shell', 'settings', 'get', 'secure', 'default_input_method']).stdout ?? '').trim();
  const invisible = /uiautomator|fastinput|adbkeyboard|adb_keyboard/i;
  if (cur && !invisible.test(cur)) return cur;
  const imes = (runCmd(adbCmd(), ['-s', serial, 'shell', 'ime', 'list', '-s']).stdout ?? '')
    .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const target = imes.find((i) => !invisible.test(i)) ?? '';
  if (!target) return cur;
  runCmd(adbCmd(), ['-s', serial, 'shell', 'ime', 'set', target]);
  await sleep(800);
  return target;
}

export interface BlindResult {
  ok: boolean;
  tapped: number;
  message?: string;
}

// 按坐标表逐字符盲点；字符不在表中直接失败（禁止静默跳过）。
export async function blindTap(serial: string, map: KbMap, text: string, delaySec = 0.2): Promise<BlindResult> {
  if(invalidKeys(map,map.app,map.name,map.screen,[...text]).length){
    return {ok:false,tapped:0,message:'键位缺失、重复或越界，未输入'};
  }
  let tapped = 0;
  for (const ch of text) {
    const coord = map.keys[ch];
    if (!coord) return { ok: false, tapped, message: `键盘表缺字符: ${ch}` };
    const [x, y] = coord;
    const r = runCmd(adbCmd(), ['-s', serial, 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
    if (r.code !== 0) return { ok: false, tapped, message: `tap(${ch}) 失败: ${(r.stderr ?? '').trim()}` };
    tapped += 1;
    if (delaySec > 0) await sleep(Math.round(delaySec * 1000));
  }
  return { ok: true, tapped };
}
