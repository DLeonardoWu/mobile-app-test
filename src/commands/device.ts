// device 子命令：list / reset / snapshot / props（设备面 CLI）
import { EXIT } from '../exit.ts';
import { deviceList, deviceProps, deviceReset, deviceSnapshot } from '../device.ts';

export function deviceCmd(args: string[], json: boolean): number {
  const sub = args[1];
  switch (sub) {
    case 'list': {
      const r = deviceList();
      if (json) {
        console.log(JSON.stringify({ ok: r.ok, devices: r.devices, message: r.message }, null, 2));
      } else if (!r.ok) {
        console.error(`✗ ${r.message}`);
        return EXIT.ENV;
      } else if (!r.devices.length) {
        console.log('（无已连接设备）');
        return EXIT.ENV;
      } else {
        for (const d of r.devices) {
          console.log(`${d.serial.padEnd(18)} ${d.state.padEnd(10)} model=${d.model ?? '-'} product=${d.product ?? '-'}`);
        }
      }
      return r.ok && r.devices.length > 0 ? EXIT.OK : EXIT.ENV;
    }
    case 'reset': {
      const serial = args[2];
      const pkgIdx = args.indexOf('--pkg');
      const pkg = pkgIdx >= 0 ? args[pkgIdx + 1] : '';
      if (!serial || !pkg) {
        console.error('用法: mtest device reset <serial> --pkg <pkg>');
        return EXIT.USAGE;
      }
      const r = deviceReset(serial, pkg);
      if (json) console.log(JSON.stringify({ ok: r.ok, message: r.message }, null, 2));
      else console.log(r.ok ? `✓ ${r.message}` : `✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    case 'snapshot': {
      const serial = args[2];
      if (!serial) {
        console.error('用法: mtest device snapshot <serial>');
        return EXIT.USAGE;
      }
      const r = deviceSnapshot(serial);
      if (json) console.log(JSON.stringify({ ok: r.ok, hierarchy: r.hierarchy, message: r.message }, null, 2));
      else if (r.ok) console.log(r.hierarchy);
      else console.error(`✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    case 'props': {
      const serial = args[2];
      if (!serial) {
        console.error('用法: mtest device props <serial>');
        return EXIT.USAGE;
      }
      const r = deviceProps(serial);
      if (json) console.log(JSON.stringify({ ok: r.ok, props: r.props, message: r.message }, null, 2));
      else if (r.ok) for (const [k, v] of Object.entries(r.props!)) console.log(`${k}=${v}`);
      else console.error(`✗ ${r.message}`);
      return r.ok ? EXIT.OK : EXIT.ENV;
    }
    default:
      console.error('用法: mtest device <list|reset|snapshot|props> ...');
      return EXIT.USAGE;
  }
}
