// 报告归集：以「用例」为单位汇总执行记录。
// 面板按这个结构展示——每个用例一条，点进去看它的历史 run；
// 没跑过的用例也要出现（空着），新加的用例文件自动进入列表。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { inferCaseId, reportsDir } from './record.ts';

const ROOT = process.cwd();

export interface CaseRef {
  caseId: string;
  title: string;
  app: string;
  file: string; // cases/ 下的文件名
  steps: number;
}

export type RunSource = 'manual' | 'replay' | 'unknown';

export interface RunRef {
  source: RunSource;
  batchId?: string;
  runId: string;
  name: string;
  caseId: string | null;
  app: string;
  result: 'running' | 'pass' | 'fail' | 'blocked' | string;
  steps: number;
  time: string;
  finishedAt?: string;
}

export interface CaseReport extends CaseRef {
  runs: RunRef[]; // 新→旧
  lastResult: string | null;
  lastTime: string | null;
  passCount: number;
  failCount: number;
  blockedCount: number;
}

export function listCaseRefs(): CaseRef[] {
  const dir = join(ROOT, 'cases');
  if (!existsSync(dir)) return [];
  const out: CaseRef[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.case.yaml'))) {
    try {
      const raw = parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>;
      out.push({
        caseId: String(raw.id ?? f.replace(/\.case\.yaml$/, '')),
        title: String(raw.title ?? ''),
        app: String(raw.app ?? ''),
        file: f,
        steps: Array.isArray(raw.steps) ? raw.steps.length : 0,
      });
    } catch {
      out.push({ caseId: f.replace(/\.case\.yaml$/, ''), title: '（解析失败）', app: '', file: f, steps: 0 });
    }
  }
  return out.sort((a, b) => a.caseId.localeCompare(b.caseId));
}

export function listRuns(): RunRef[] {
  const dir = reportsDir();
  if (!existsSync(dir)) return [];
  const out: RunRef[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n, 'meta.json');
    if (!existsSync(p)) continue;
    try {
      const m = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
      const name = String(m.name ?? m.assetId ?? n);
      out.push({
        runId: String(m.runId ?? n),
        source: m.source === 'replay' || m.source === 'manual' ? m.source : 'unknown',
        batchId: typeof m.batchId === 'string' ? m.batchId : undefined,
        name,
        // 老记录没有 caseId：读的时候按名字推，避免历史数据全掉进「未关联」
        caseId: (m.caseId as string | undefined) ?? inferCaseId(name) ?? null,
        app: String(m.app ?? ''),
        result: String(m.result ?? '?'),
        steps: Number(m.steps ?? 0),
        time: String(m.startedAt ?? ''),
        finishedAt: m.finishedAt ? String(m.finishedAt) : undefined,
      });
    } catch {
      /* 坏 meta 跳过 */
    }
  }
  return out.sort((a, b) => (a.time < b.time ? 1 : -1));
}

// 按单次记录统计，分母包含阻塞，不包含尚未完成的 run。
export function sourceStats(runs: RunRef[]) {
  return (['manual', 'replay', 'unknown'] as const).map(source => {
    const subset = runs.filter(r => r.source === source);
    const count = (result: string) => subset.filter(r => r.result === result).length;
    const pass = count('pass'), fail = count('fail'), blocked = count('blocked');
    const total = pass + fail + blocked;
    return { source, total, pass, fail, blocked, running: count('running'), rate: total ? Math.round(100 * pass / total) : null };
  });
}

export interface CaseReportBundle {
  bySource: ReturnType<typeof sourceStats>;
  cases: CaseReport[];
  /** 找不到对应用例文件的 run（比如名字没带 id） */
  unlinked: RunRef[];
  summary: { cases: number; run: number; passed: number; failed: number; blocked: number; running: number; notRun: number };
}

export function buildCaseReports(): CaseReportBundle {
  const cases = listCaseRefs();
  const runs = listRuns();
  const byCase = new Map<string, RunRef[]>();
  for (const r of runs) {
    if (!r.caseId) continue;
    byCase.set(r.caseId, [...(byCase.get(r.caseId) ?? []), r]);
  }
  const known = new Set(cases.map((c) => c.caseId));
  const reports: CaseReport[] = cases.map((c) => {
    const list = byCase.get(c.caseId) ?? [];
    return {
      ...c,
      runs: list,
      lastResult: list[0]?.result ?? null,
      lastTime: list[0]?.time ?? null,
      passCount: list.filter((r) => r.result === 'pass').length,
      failCount: list.filter((r) => r.result === 'fail').length,
      blockedCount: list.filter((r) => r.result === 'blocked').length,
    };
  });
  const unlinked = runs.filter((r) => !r.caseId || !known.has(r.caseId));
  return {
    bySource: sourceStats(runs),
    cases: reports,
    unlinked,
    summary: {
      cases: reports.length,
      run: runs.length,
      running: runs.filter(r => r.result === 'running').length,
      passed: runs.filter((r) => r.result === 'pass').length,
      failed: runs.filter((r) => r.result === 'fail').length,
      blocked: runs.filter((r) => r.result === 'blocked').length,
      notRun: reports.filter((r) => r.runs.length === 0).length,
    },
  };
}
