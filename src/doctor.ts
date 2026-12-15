// 环境自检（新架构：adb + 设备 + 资产库；不再需要 Maestro / Java）
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { adbCmd, deviceList } from './device.ts';
import { loadData, validateData } from './data.ts';

export interface DoctorItem {
  name: string;
  status: 'ok' | 'warn' | 'missing';
  detail: string;
}

export function runDoctor(): { items: DoctorItem[]; ready: boolean } {
  const items: DoctorItem[] = [];
  items.push({ name: 'node', status: 'ok', detail: process.version });

  const adb = adbCmd();
  const adbFound = adb !== 'adb' && existsSync(adb);
  items.push(
    adbFound
      ? { name: 'adb', status: 'ok', detail: adb }
      : { name: 'adb', status: 'missing', detail: '未找到 adb；设 MTEST_ADB 或装 platform-tools' },
  );

  let deviceOk = false;
  if (adbFound) {
    const d = deviceList();
    if (!d.ok) items.push({ name: 'device', status: 'warn', detail: d.message ?? '查询失败' });
    else if (!d.devices.some(x => x.state === 'device')) items.push({ name: 'device', status: 'missing', detail: '无已连接设备（USB 调试 + 授权？）' });
    else {
      items.push({ name: 'device', status: 'ok', detail: d.devices.map((x) => `${x.serial}(${x.model ?? '-'})`).join(', ') });
      deviceOk = true;
    }
  } else {
    items.push({ name: 'device', status: 'missing', detail: '需先有 adb' });
  }

  const assets = process.env.MTEST_ASSETS_DIR ?? join(process.cwd(), 'assets');
  items.push(
    existsSync(assets)
      ? { name: 'assets', status: 'ok', detail: assets }
      : { name: 'assets', status: 'warn', detail: `${assets}（首次沉淀会创建）` },
  );

  // 测试数据自检：库坏了要在这里就看见，别等 standardize/执行时才炸。
  try {
    const errs = validateData().filter((i) => i.severity === 'error');
    items.push(
      errs.length
        ? { name: 'testdata', status: 'warn', detail: `${errs.length} 个错误，跑 mtest data lint 看详情` }
        : { name: 'testdata', status: 'ok', detail: `${loadData().length} 条，自检通过` },
    );
  } catch (e) {
    items.push({ name: 'testdata', status: 'warn', detail: (e as Error).message });
  }

  return { items, ready: adbFound && deviceOk };
}
