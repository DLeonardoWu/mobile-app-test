// 步骤级测试记录：run 开始 → 每步截图+状态 → 结束生成步骤级 report.md。
// 与旧 report.ts 的区别：旧的是"跑完拍一张"的证据包；这个记录**每一步**的截图与断言结果。
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const ROOT = process.cwd();
function reportsDir(): string {
  return join(ROOT, 'reports');
}

export interface RunMeta {
  runId: string;
  name: string;
  /** 归属的用例 id（如 DCEP-TRANSFER-BANK-001）；面板按它把执行记录归到用例下。 */
  caseId?: string;
  app?: string;
  startedAt: string;
  finishedAt?: string;
  result: 'running' | 'pass' | 'fail' | 'blocked';
  steps: number;
}

export interface StepRec {
  seq: number;
  name: string;
  status: 'pass' | 'fail' | 'blocked';
  note?: string;
  shot?: string;
  ts: string;
}

function sanitize(s: string): string {
  return s.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
}

function readJson<T>(p: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** 从 run 名称里猜用例 id：开头的大写短横线标识，如 "DCEP-RECHARGE-001 银行卡充值"。 */
export function inferCaseId(name: string): string | undefined {
  const m = /^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\b/.exec(name.trim());
  return m ? m[1] : undefined;
}

export function startRun(name: string, app?: string, caseId?: string): string {
  const runId = `run-${Date.now()}`;
  const dir = join(reportsDir(), runId);
  mkdirSync(join(dir, 'steps'), { recursive: true });
  const meta: RunMeta = {
    runId,
    name,
    caseId: caseId ?? inferCaseId(name),
    app,
    startedAt: new Date().toISOString(),
    result: 'running',
    steps: 0,
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  writeFileSync(join(dir, 'steps.json'), '[]', 'utf8');
  return runId;
}

export function addStep(runId: string, name: string, status: 'pass' | 'fail' | 'blocked', shotPath?: string, note?: string): number {
  const dir = join(reportsDir(), runId);
  if (!existsSync(dir)) throw new Error(`run 不存在: ${runId}`);
  const steps = readJson<StepRec[]>(join(dir, 'steps.json'), []);
  const seq = steps.length + 1;
  let rel: string | undefined;
  if (shotPath && existsSync(shotPath)) {
    const dest = join(dir, 'steps', `${String(seq).padStart(2, '0')}-${sanitize(name)}.png`);
    copyFileSync(shotPath, dest);
    rel = `steps/${basename(dest)}`;
  }
  steps.push({ seq, name, status, note, shot: rel, ts: new Date().toISOString() });
  writeFileSync(join(dir, 'steps.json'), JSON.stringify(steps, null, 2), 'utf8');
  return seq;
}

export function finishRun(runId: string, result: 'pass' | 'fail' | 'blocked'): void {
  const dir = join(reportsDir(), runId);
  if (!existsSync(dir)) throw new Error(`run 不存在: ${runId}`);
  const meta = readJson<RunMeta>(join(dir, 'meta.json'), { runId, name: runId, startedAt: '', result: 'running', steps: 0 });
  const steps = readJson<StepRec[]>(join(dir, 'steps.json'), []);
  meta.result = result;
  meta.finishedAt = new Date().toISOString();
  meta.steps = steps.length;
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  writeMarkdown(runId);
}

function writeMarkdown(runId: string): void {
  const dir = join(reportsDir(), runId);
  const meta = readJson<RunMeta>(join(dir, 'meta.json'), { runId, name: runId, startedAt: '', result: 'running', steps: 0 });
  const steps = readJson<StepRec[]>(join(dir, 'steps.json'), []);
  const lines = [
    `# 测试报告 — ${meta.name}`,
    '',
    `- runId: \`${runId}\``,
    `- 结果: ${meta.result === 'pass' ? '✅ 通过' : '❌ 失败'}`,
    `- 步骤: ${steps.length}`,
    `- 开始: ${meta.startedAt}`,
    `- 结束: ${meta.finishedAt ?? '-'}`,
    '',
    '## 步骤',
    '',
  ];
  for (const s of steps) {
    const mark = s.status === 'pass' ? '✅' : s.status === 'blocked' ? '⛔' : '❌';
    lines.push(`### ${s.seq}. ${s.name} ${mark}`);
    if (s.note) lines.push('', `> ${s.note}`);
    if (s.shot) lines.push('', `![${s.name}](${s.shot})`);
    lines.push('');
  }
  writeFileSync(join(dir, 'report.md'), lines.join('\n'), 'utf8');
}

export interface RunDetail {
  meta: RunMeta;
  steps: StepRec[];
}

export function loadRun(runId: string): RunDetail | null {
  const dir = join(reportsDir(), runId);
  if (!existsSync(join(dir, 'meta.json'))) return null;
  const meta = readJson<RunMeta>(join(dir, 'meta.json'), { runId, name: runId, startedAt: '', result: 'running', steps: 0 });
  const steps = readJson<StepRec[]>(join(dir, 'steps.json'), []);
  return { meta, steps };
}
