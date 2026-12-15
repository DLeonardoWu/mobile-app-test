// 设备选择：显式 --serial > 测试数据库里的 device 条目 > 唯一在线设备。
// 避免「device 命令必须手打 serial、replay 却偷偷用 devices[0]」的不一致。
import { EXIT } from '../exit.ts';
import { deviceList } from '../device.ts';
import { listData } from '../data.ts';

export function pickSerial(explicit?: string): { ok: true; serial: string; source: string } | { ok: false; code: number; message: string } {
  if (explicit) return { ok: true, serial: explicit, source: '--serial' };

  try {
    const devices = listData({ kind: 'device' }).filter(d => !d.skip && d.fields?.serial);
    if (devices.length > 1) return { ok: false, code: EXIT.ENV, message: '已登记多台设备，请指定 --serial' };
    const item = devices[0];
    if (item?.fields.serial) return { ok: true, serial: item.fields.serial, source: `data:${item.id}` };
  } catch {
    return { ok: false, code: EXIT.ENV, message: '无法读取设备配置，请核对测试数据' };
  }

  const dl = deviceList();
  if (!dl.ok) return { ok: false, code: EXIT.ENV, message: dl.message ?? 'adb 不可用' };
  const online = dl.devices.filter((d) => d.state === 'device');
  if (online.length > 1) return { ok: false, code: EXIT.ENV, message: '发现多台在线设备，请指定 --serial' };
  const first = online[0];
  if (!first) return { ok: false, code: EXIT.ENV, message: '没有已连接且已授权的设备（adb devices）' };
  return { ok: true, serial: first.serial, source: 'adb devices[0]' };
}
