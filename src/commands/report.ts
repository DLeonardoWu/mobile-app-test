// report 子命令：list / show（兼容旧证据包 + 新步骤级记录两种结构）
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT } from '../exit.ts';
import { loadRun, reportsDir, resultLabel } from '../record.ts';
import { buildCaseReports } from '../caseReports.ts';

const REPORTS = reportsDir();

interface AnyMeta {
  runId?: string;
  assetId?: string;
  name?: string;
  result?: string;
  startedAt?: string;
  steps?: number;
}

function readMeta(dir: string): AnyMeta | null {
  const p = join(dir, 'meta.json');
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as AnyMeta;
  } catch {
    return null;
  }
}

function listReports(): { runId: string; name: string; result: string; time: string; steps: number }[] {
  if (!existsSync(REPORTS)) return [];
  const out: { runId: string; name: string; result: string; time: string; steps: number }[] = [];
  for (const name of readdirSync(REPORTS)) {
    const m = readMeta(join(REPORTS, name));
    if (!m) continue;
    out.push({
      runId: m.runId ?? name,
      name: m.name ?? m.assetId ?? name,
      result: m.result ?? '?',
      time: m.startedAt ?? '',
      steps: m.steps ?? 0,
    });
  }
  return out.sort((a, b) => (a.time < b.time ? 1 : -1));
}

export function reportCases(json: boolean): number {
  const bundle = buildCaseReports();
  // 最近一次结果是 fail 就用 1 退出，便于 CI 直接卡门禁；blocked 不算失败。
  const latestFailed = bundle.cases.some((c) => c.lastResult === 'fail');
  if (json) {
    console.log(JSON.stringify({ ok: !latestFailed, ...bundle }, null, 2));
    return latestFailed ? EXIT.FAIL : EXIT.OK;
  }
  const s = bundle.summary;
  console.log(`用例 ${s.cases} 个（未执行 ${s.notRun}） 执行记录 ${s.run} 条：通过 ${s.passed} / 阻塞 ${s.blocked} / 失败 ${s.failed} / 进行中 ${s.running}`);
  for (const s of bundle.bySource) {
    const label = { manual: '手工记录', replay: '自动回放', unknown: '来源未知' }[s.source];
    console.log(`  ${label}：通过 ${s.pass}/${s.total}，通过率 ${s.rate == null ? '—' : s.rate + '%'}`);
  }
  const mark = (r: string | null) => (r === 'pass' ? '✅' : r === 'fail' ? '❌' : r === 'blocked' ? '⛔' : '·');
  for (const c of bundle.cases) {
    if (!c.runs.length) {
      console.log(`  · ${c.caseId.padEnd(30)} 未执行   ${c.title}`);
      continue;
    }
    console.log(`  ${mark(c.lastResult)} ${c.caseId.padEnd(30)} ${String(c.runs.length).padStart(2)} 次  最近 ${(c.lastTime ?? '').slice(0, 19).replace('T', ' ')}`);
    for (const r of c.runs) {
      console.log(`      ${mark(r.result)} ${(r.time ?? '').slice(0, 19).replace('T', ' ')}  ${r.steps} 步  ${r.runId}`);
    }
  }
  if (bundle.unlinked.length) {
    console.log('\n未关联到用例：');
    for (const r of bundle.unlinked) console.log(`  ${mark(r.result)} ${r.name}  [${r.runId}]`);
  }
  return latestFailed ? EXIT.FAIL : EXIT.OK;
}

export function reportList(json: boolean): number {
  const items = listReports();
  if (json) {
    console.log(JSON.stringify({ ok: true, reports: items }, null, 2));
    return EXIT.OK;
  }
  if (!items.length) {
    console.log('（无报告）');
    return EXIT.OK;
  }
  for (const it of items) {
    const mark = it.result === 'pass' ? '✓' : it.result === 'fail' ? '✗' : it.result === 'blocked' ? '⛔' : '·';
    console.log(`${mark} ${it.name}  (${it.steps} 步)  ${it.time.slice(0, 19)}  [${it.runId}]`);
  }
  return EXIT.OK;
}

export function reportShow(runId: string, json: boolean): number {
  const dir = join(REPORTS, runId);
  if (!existsSync(join(dir, 'meta.json'))) {
    const msg = `找不到报告 ${runId}`;
    if (json) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`✗ ${msg}`);
    return EXIT.USAGE;
  }
  const run = loadRun(runId);
  if (json) {
    console.log(JSON.stringify({ ok: true, run }, null, 2));
    return EXIT.OK;
  }
  if (run && (run.steps.length || run.meta.source)) {
    console.log(`# ${run.meta.name} — ${resultLabel[run.meta.result]}（${run.steps.length} 步）`);
    console.log(`runId: ${run.meta.runId}`);
    console.log(`时间: ${run.meta.startedAt} → ${run.meta.finishedAt ?? '-'}`);
    if (run.meta.reason) console.log(run.meta.reason);
    for (const s of run.steps) {
      console.log(`\n${s.seq}. ${s.name} ${resultLabel[s.status]}`);
      if (s.note) console.log(`   ${s.note}`);
      if (s.shot) console.log(`   截图: reports/${runId}/${s.shot}`);
    }
    return EXIT.OK;
  }
  // 旧证据包
  const meta = readMeta(dir) as AnyMeta;
  console.log(`# ${meta.name ?? meta.assetId ?? runId} — ${meta.result === 'pass' ? '✅' : '❌'}`);
  const files = readdirSync(dir).map((f) => ({ name: f, size: statSync(join(dir, f)).size }));
  for (const f of files) console.log(`  ${f.name.padEnd(18)} ${(f.size / 1024).toFixed(1)} KB`);
  return EXIT.OK;
}
