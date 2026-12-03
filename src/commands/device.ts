// device 子命令：agent 操作设备的手（list/shot/tap/input/dump/reset/props）
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { EXIT } from '../exit.ts';
import { deviceList, deviceProps, deviceReset, deviceSnapshot, deviceScreenshot } from '../device.ts';
import { findElement, tap, typeText } from '../executor.ts';
import { getOpt } from './args.ts';

export function deviceCmd(args: string[], json: boolean): number {
  const sub = args[1];
  const serial = args[2];
  switch (sub) {
    case 'list': {
      const r = deviceList();
      if (json) console.log(JSON.stringify(r, null, 2));
      else if (r.ok && r.devices.length) for (const d of r.devices) console.log(`${d.serial.padEnd(18)} ${d.state} model=${d.model ?? '-'}`);
      else console.error(`✗ ${r.message ?? '无设备'}`);
      return r.ok && r.devices.length ? EXIT.OK : EXIT.ENV;
    }
    case 'shot': {
      if (!serial) return usage('device shot <serial> --out <file>');
      const out = getOpt(args, '--out') ?? `dumps/${serial}-${Date.now()}.png`;
      const r = deviceScreenshot(serial);
      if (!r.ok || !r.png) { console.error(`✗ ${r.message}`); return EXIT.ENV; }
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, r.png);
      if (json) console.log(JSON.stringify({ ok: true, path: out, bytes: r.png.length }));
      else console.log(`✓ 截图 → ${out}`);
      return EXIT.OK;
    }
    case 'tap': {
      if (!serial) return usage('device tap <serial> --x <n> --y <n>');
      const x = Number(getOpt(args, '--x'));
      const y = Number(getOpt(args, '--y'));
      if (!Number.isFinite(x) || !Number.isFinite(y)) { console.error('需要 --x 和 --y'); return EXIT.USAGE; }
      const r = tap(serial, x, y);
      if (json) console.log(JSON.stringify({ ok: r.ok, x, y, message: r.message }));
      else console.log(r.ok ? `✓ tap (${x},${y})` : `✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    case 'input': {
      if (!serial) return usage('device input <serial> --text <text>');
      const text = getOpt(args, '--text');
      if (!text) { console.error('需要 --text'); return EXIT.USAGE; }
      const r = typeText(serial, text);
      if (json) console.log(JSON.stringify({ ok: r.ok, message: r.message }));
      else console.log(r.ok ? `✓ input "${text}"` : `✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    case 'find': {
      if (!serial) return usage('device find <serial> --kind text|id|desc --value <v>');
      const kind = getOpt(args, '--kind');
      const value = getOpt(args, '--value');
      if (!kind || !value) { console.error('需要 --kind 和 --value'); return EXIT.USAGE; }
      if (kind === 'vision') { console.error('✗ vision 锚点需用截图 + read_image 定位'); return EXIT.USAGE; }
      const sel = kind === 'id' ? { id: value } : kind === 'desc' ? { desc: value } : { text: value };
      const r = findElement(serial, sel);
      if (json) console.log(JSON.stringify(r, null, 2));
      else if (r.ok) console.log(`${r.x} ${r.y}`);
      else console.error(`✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.FAIL;
    }
    case 'dump': {
      if (!serial) return usage('device dump <serial> [--out <file>]');
      const r = deviceSnapshot(serial);
      if (!r.ok || !r.hierarchy) { console.error(`✗ ${r.message}`); return EXIT.ENV; }
      const out = getOpt(args, '--out');
      if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, r.hierarchy, 'utf8'); console.log(`✓ 层级 → ${out}`); }
      else console.log(r.hierarchy);
      return EXIT.OK;
    }
    case 'reset': {
      if (!serial) return usage('device reset <serial> --pkg <pkg>');
      const pkg = getOpt(args, '--pkg');
      if (!pkg) { console.error('需要 --pkg'); return EXIT.USAGE; }
      const r = deviceReset(serial, pkg);
      if (json) console.log(JSON.stringify(r, null, 2));
      else console.log(r.ok ? `✓ ${r.message}` : `✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    case 'props': {
      if (!serial) return usage('device props <serial>');
      const r = deviceProps(serial);
      if (json) console.log(JSON.stringify(r, null, 2));
      else if (r.ok) for (const [k, v] of Object.entries(r.props ?? {})) console.log(`${k}=${v}`);
      else console.error(`✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    default:
      return usage('device <list|shot|tap|input|dump|reset|props> ...');
  }
}

function usage(msg: string): number {
  console.error(`用法: mtest ${msg}`);
  return EXIT.USAGE;
}
