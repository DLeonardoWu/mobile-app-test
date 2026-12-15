// device 子命令：agent 操作设备的手（list/shot/tap/input/find/dump/reset/props）。
// serial 可省略：按 --serial > 测试数据库 device 条目 > 唯一在线设备 解析。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { EXIT } from '../exit.ts';
import { deviceList, deviceProps, deviceReset, deviceSnapshot, deviceScreenshot } from '../device.ts';
import { findElement, tap, typeText } from '../executor.ts';
import { getOpt } from './args.ts';
import { pickSerial } from './serial.ts';

export function deviceCmd(args: string[], json: boolean): number {
  const sub = args[1];
  const positional = args[2] && !args[2].startsWith('--') ? args[2] : undefined;
  let serial = positional ?? getOpt(args, '--serial');

  const ensureSerial = (): string | null => {
    if (serial) return serial;
    const p = pickSerial();
    if (p.ok) { serial = p.serial; return serial; }
    console.error(`✗ ${p.message}`);
    return null;
  };

  switch (sub) {
    case 'list': {
      const r = deviceList();
      if (json) console.log(JSON.stringify(r, null, 2));
      else if (r.ok && r.devices.length) for (const d of r.devices) console.log(`${d.serial.padEnd(18)} ${d.state} model=${d.model ?? '-'}`);
      else console.error(`✗ ${r.message ?? '无设备'}`);
      return r.ok && r.devices.length ? EXIT.OK : EXIT.ENV;
    }
    case 'shot': {
      if (!ensureSerial()) return EXIT.ENV;
      const out = getOpt(args, '--out') ?? `dumps/${serial}-${Date.now()}.png`;
      const r = deviceScreenshot(serial!);
      if (!r.ok || !r.png) { console.error(`✗ ${r.message}`); return EXIT.ENV; }
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, r.png);
      if (json) console.log(JSON.stringify({ ok: true, serial, path: out, bytes: r.png.length }));
      else console.log(`✓ 截图 → ${out}`);
      return EXIT.OK;
    }
    case 'tap': {
      if (!ensureSerial()) return EXIT.ENV;
      const x = Number(getOpt(args, '--x'));
      const y = Number(getOpt(args, '--y'));
      if (!Number.isFinite(x) || !Number.isFinite(y)) { console.error('需要 --x 和 --y'); return EXIT.USAGE; }
      const r = tap(serial!, x, y);
      if (json) console.log(JSON.stringify({ ok: r.ok, x, y, message: r.message }));
      else console.log(r.ok ? `✓ tap (${x},${y})` : `✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    case 'input': {
      if (!ensureSerial()) return EXIT.ENV;
      const text = getOpt(args, '--text');
      if (!text) { console.error('需要 --text'); return EXIT.USAGE; }
      const r = typeText(serial!, text);
      if (json) console.log(JSON.stringify({ ok: r.ok, message: r.message }));
      else console.log(r.ok ? '✓ 已输入文本' : `✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    case 'find': {
      if (!ensureSerial()) return EXIT.ENV;
      const kind = getOpt(args, '--kind');
      const value = getOpt(args, '--value');
      if (!kind || !value) { console.error('需要 --kind 和 --value'); return EXIT.USAGE; }
      if (kind === 'vision') { console.error('✗ vision 锚点需用截图 + read_image 定位'); return EXIT.USAGE; }
      const sel = kind === 'id' ? { id: value } : kind === 'desc' ? { desc: value } : { text: value };
      const r = findElement(serial!, sel);
      if (json) console.log(JSON.stringify(r, null, 2));
      else if (r.ok) console.log(`${r.x} ${r.y}`);
      else console.error(`✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.FAIL;
    }
    case 'dump': {
      if (!ensureSerial()) return EXIT.ENV;
      const r = deviceSnapshot(serial!);
      if (!r.ok || !r.hierarchy) { console.error(`✗ ${r.message}`); return EXIT.ENV; }
      const out = getOpt(args, '--out');
      if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, r.hierarchy, 'utf8'); console.log(`✓ 层级 → ${out}`); }
      else console.log(r.hierarchy);
      return EXIT.OK;
    }
    case 'reset': {
      if (!ensureSerial()) return EXIT.ENV;
      const pkg = getOpt(args, '--pkg');
      if (!pkg) { console.error('需要 --pkg'); return EXIT.USAGE; }
      const r = deviceReset(serial!, pkg);
      if (json) console.log(JSON.stringify(r, null, 2));
      else console.log(r.ok ? `✓ ${r.message}` : `✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    case 'props': {
      if (!ensureSerial()) return EXIT.ENV;
      const r = deviceProps(serial!);
      if (json) console.log(JSON.stringify(r, null, 2));
      else if (r.ok) for (const [k, v] of Object.entries(r.props ?? {})) console.log(`${k}=${v}`);
      else console.error(`✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    default:
      return usage('device <list|shot|tap|input|find|dump|reset|props> ...');
  }
}

function usage(msg: string): number {
  console.error(`用法: mtest ${msg}`);
  return EXIT.USAGE;
}
