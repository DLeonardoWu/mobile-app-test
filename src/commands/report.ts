// report 子命令：list / show
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT } from '../exit.ts';
import type { ReportMeta } from '../report.ts';

const REPORTS = join(process.cwd(), 'reports');

function listReports(): { runId: string; assetId: string; result: string; time: string }[] {
  if (!existsSync(REPORTS)) return [];
  const out: { runId: string; assetId: string; result: string; time: string }[] = [];
  for (const name of readdirSync(REPORTS)) {
    const p = join(REPORTS, name, 'meta.json');
    if (!existsSync(p)) continue;
    try {
      const m = JSON.parse(readFileSync(p, 'utf8')) as ReportMeta;
      out.push({ runId: m.runId ?? name, assetId: m.assetId, result: m.result, time: m.startedAt });
    } catch {
      /* 跳过坏 meta */
    }
  }
  return out.sort((a, b) => (a.time < b.time ? 1 : -1));
}

export function reportList(json: boolean): number {
  const items = listReports();
  if (json) {
    console.log(JSON.stringify({ ok: true, reports: items }, null, 2));
  } else {
    if (!items.length) {
      console.log('（无报告）');
      return EXIT.OK;
    }
    console.log('result   time                       asset            runId');
    for (const it of items) {
      console.log(`${(it.result === 'pass' ? '✓' : '✗').padEnd(8)}${it.time.slice(0, 19).padEnd(28)}${it.assetId.padEnd(17)}${it.runId}`);
    }
  }
  return EXIT.OK;
}

export function reportShow(runId: string, json: boolean): number {
  const dir = join(REPORTS, runId);
  const metaPath = join(dir, 'meta.json');
  if (!existsSync(metaPath)) {
    const msg = `找不到报告 ${runId}`;
    if (json) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`✗ ${msg}`);
    return EXIT.USAGE;
  }
  const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as ReportMeta;
  const files = existsSync(dir)
    ? readdirSync(dir).map((f) => ({ name: f, size: statSync(join(dir, f)).size }))
    : [];
  if (json) {
    console.log(JSON.stringify({ ok: true, meta, dir, files }, null, 2));
  } else {
    console.log(`# ${meta.assetId} — ${meta.result === 'pass' ? '✅ 通过' : '❌ 失败'}`);
    console.log(`runId: ${meta.runId}`);
    console.log(`时间: ${meta.startedAt}`);
    console.log(`\n证据文件:`);
    for (const f of files) console.log(`  ${f.name.padEnd(18)} ${(f.size / 1024).toFixed(1)} KB`);
  }
  return EXIT.OK;
}
