import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { listCaseFiles } from './panel.ts';
import { readBatch } from './readBatch.ts';
import { validateCase } from './validate.ts';
import { standardizeCase } from './standardize.ts';
import { planReplay } from './replay.ts';
import { checkReplay } from './preflight.ts';
import { reportsDir } from './record.ts';
import { runReplay, type RunResult } from './replayRun.ts';
import type { CaseFile } from './types.ts';

export interface Selection {
  app: string;
  ids: string[];
  retries: number;
  web?: boolean;
}
export interface BatchItem {
  id: string;
  title: string;
  status: 'queued' | 'running' | 'pass' | 'fail' | 'blocked' | 'skipped';
  kind?: RunResult['failureKind'] | 'cancelled' | 'previous';
  reason?: string;
  stepCount: number;
  step: number;
  intent?: string;
  runId?: string;
  retries: number;
  ms?: number;
}
export interface Batch {
  batchId: string;
  app: string;
  startedAt: string;
  finishedAt?: string;
  result: 'running' | 'pass' | 'blocked' | 'fail' | 'cancelled';
  items: BatchItem[];
  summary: ReturnType<typeof totals>;
  retryLimit: number;
  pid: number;
}

export class BatchError extends Error {}

export function validateSelection(s: Selection): void {
  if (typeof s.app !== 'string' || !/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(s.app)
    || !Array.isArray(s.ids) || !s.ids.length || s.ids.some(id => typeof id !== 'string' || !/^[A-Z][A-Z0-9-]{2,63}$/.test(id))
    || new Set(s.ids).size !== s.ids.length) throw new BatchError('请指定应用及不重复的用例 ID');
  if (!Number.isInteger(s.retries) || s.retries < 0 || s.retries > 2) throw new BatchError('重试次数必须为 0、1 或 2');
}

export function planBatch(selection: Selection, serial?: string): BatchItem[] {
  validateSelection(selection);
  return readBatch(() => {
    const files = listCaseFiles();
    return selection.ids.map(id => {
      const matches = files.filter(c => c.id === id && c.app === selection.app);
      const c = matches[0];
      const item: BatchItem = { id, title: c?.title ?? id, status: 'queued', step: 0, stepCount: c?.steps ?? 0, retries: 0 };
      const block = (reason: string): BatchItem => ({ ...item, status: 'blocked', kind: 'preflight', reason });
      if (matches.length !== 1 || !c.raw || !validateCase(c.raw).ok) return block('用例缺失、重复或格式错误');
      const source = c.raw as unknown as CaseFile;
      try {
        const plan = planReplay(c.app, c.id);
        if (selection.web && (!Array.isArray(source.tags) || !source.tags.includes('batch-web')
          || !plan.ok || !plan.steps.every(s => s.actions?.length && !s.input && !s.action))) {
          return block('面板只执行已登记的导航用例');
        }
        const errors = new Set([...standardizeCase(source).replayErrors, ...checkReplay(plan, { serial, noInput: selection.web }).errors]);
        return errors.size ? block([...errors].join('；')) : item;
      } catch {
        return block('无法解析用例或流程');
      }
    });
  });
}

function totals(items: BatchItem[]) {
  const count = (s: BatchItem['status']) => items.filter(i => i.status === s).length;
  const pass = count('pass'), fail = count('fail'), blocked = count('blocked'), skipped = count('skipped');
  return { total: items.length, done: pass + fail + blocked + skipped, pass, fail, blocked, skipped,
    retries: items.reduce((n,i) => n + i.retries, 0) };
}

export const kindLabels = {
  preflight: '预检', environment: '应用环境', device: '设备环境', navigation: '页面与定位', assertion: '断言', input: '输入',
  execution: '执行异常', previous: '前序未完成', cancelled: '停止',
};
const labels = { queued: '排队中', running: '执行中', pass: '通过', blocked: '阻塞', fail: '失败', skipped: '未执行', cancelled: '已停止' };

const root = () => join(reportsDir(), 'batches');
export function batchDir(id: string): string {
  if (!/^batch-\d{13}-[a-f0-9]{8}$/.test(id)) throw new BatchError('无效批次号');
  return join(root(), id);
}
function atomic(file: string, content: string) {
  const temp = file + '.' + process.pid + '.tmp';
  writeFileSync(temp, content, 'utf8');
  // Windows 上读者或文件索引器短暂占用文件时，仍然只发布完整快照。
  for (let n = 0; ; n++) {
    try { renameSync(temp, file); return; }
    catch (e) {
      if (n >= 5 || !['EBUSY','EPERM','EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (n + 1));
    }
  }
}
export function batchMarkdown(b: Batch): string {
  const s = b.summary;
  const clean = (v: string) => v.replace(/[\r\n|]/g, ' ');
  return [
    `# 回归批次 ${b.batchId}`, '', `${b.app} · ${labels[b.result]}`, '',
    `${b.startedAt} → ${b.finishedAt ?? (b.result === 'running' ? '执行中' : '进程已中断')}`, '',
    `共 ${s.total} 条，通过 ${s.pass}，失败 ${s.fail}，阻塞 ${s.blocked}，未执行 ${s.skipped}，前台检测重试 ${s.retries} 次。`, '',
    '| 用例 | 结果 | 分类 | 耗时 ms | 重试 | 说明 |', '|---|---|---|---:|---:|---|',
    ...b.items.map(i => {
      const id = i.runId ? `[${i.id}](../../${i.runId}/report.md)` : i.id;
      return `| ${id} · ${clean(i.title)} | ${labels[i.status]} | ${i.kind ? kindLabels[i.kind] : '—'} | ${i.ms ?? '—'} | ${i.retries} | ${clean(i.reason ?? '')} |`;
    }), '',
  ].join('\n');
}
function save(b: Batch) {
  const dir = batchDir(b.batchId);
  b.summary = totals(b.items);
  if (b.finishedAt) atomic(join(dir, 'report.md'), batchMarkdown(b));
  atomic(join(dir, 'batch.json'), JSON.stringify(b, null, 2));
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

export function loadBatch(id: string): Batch | null {
  const file = join(batchDir(id), 'batch.json');
  if (!existsSync(file)) return null;
  const read = () => JSON.parse(readFileSync(file, 'utf8')) as Batch;
  let b = read();
  if (b.result === 'running' && !alive(b.pid)) {
    // 第一次读取与进程检查之间，工作进程可能已发布终态并正常退出。
    b = read();
    if (b.result !== 'running') return b;
    b.result = 'fail';
    for (const i of b.items) {
      if (i.status === 'running') Object.assign(i, { status: 'fail', kind: 'execution', reason: '进程中断，结果未知' });
      else if (i.status === 'queued') Object.assign(i, { status: 'skipped', kind: 'previous' });
    }
    b.summary = totals(b.items);
  }
  return b;
}
export function listBatches() {
  if (!existsSync(root())) return [];
  return readdirSync(root()).sort().reverse().flatMap(id => {
    try {
      const b = loadBatch(id);
      if (!b) return [];
      const { items, pid, ...header } = b;
      return [header];
    } catch { return []; }
  });
}
export function requestStop(id: string) {
  if (loadBatch(id)?.result !== 'running') throw new BatchError('批次未在运行');
  writeFileSync(join(batchDir(id), 'stop'), '');
}

// CLI 与本地面板共用设备锁。锁名不含设备序列号。
export async function withDevice<T>(serial: string, run: () => Promise<T>): Promise<T> {
  const key = createHash('sha256').update(serial).digest('hex');
  const lock = join(tmpdir(), 'mtest-' + key + '.lock');
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'));
    if (Number.isSafeInteger(pid) && pid > 0 && !alive(pid)) unlinkSync(lock);
  }
  try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); }
  catch { throw new BatchError('设备正在执行其他任务或无法取得设备锁'); }
  try { return await run(); }
  finally { unlinkSync(lock); }
}

export async function runBatch(selection: Selection, serial: string, notify?: (batch: Batch) => void): Promise<Batch> {
  return withDevice(serial, async () => {
    const items = planBatch(selection, serial);
    const batchId = `batch-${Date.now()}-${randomUUID().slice(0,8)}`;
    const dir = batchDir(batchId);
    mkdirSync(dir, { recursive: true });
    const b: Batch = { batchId, items, app: selection.app, retryLimit: selection.retries, pid: process.pid,
      result: 'running', startedAt: new Date().toISOString(), summary: totals(items) };
    const publish = () => { save(b); notify?.(b); };
    publish();
    let halted = false, cancelled = false;
    for (const item of items) {
      if (item.status === 'blocked') continue;
      if (halted || existsSync(join(dir, 'stop'))) {
        cancelled ||= !halted;
        item.status = 'skipped';
        item.kind = halted ? 'previous' : 'cancelled';
        item.reason = halted ? '前序用例未通过，初始页面无法保证' : '已请求停止';
        continue;
      }
      // 排队期间源文件可能改变，执行前重新核对。
      const [fresh] = planBatch({ ...selection, ids: [item.id] }, serial);
      if (fresh.status === 'blocked') { Object.assign(item, fresh); publish(); continue; }
      item.status = 'running';
      publish();
      try {
        const r = await runReplay(selection.app, item.id, serial, {
          batchId, capture: false, sediment: false, noInput: selection.web, focusRetries: selection.retries,
          onRetry(n) { item.retries = n; publish(); },
          onStep(runId, index, intent) { Object.assign(item, { runId, step: index + 1, intent }); publish(); },
        });
        item.runId = r.runId;
        item.ms = r.totalMs;
        item.status = r.ok ? 'pass' : r.blocked ? 'blocked' : 'fail';
        item.kind = r.failureKind;
        item.reason = r.message;
        halted = !r.ok;
      } catch {
        item.status = 'fail';
        item.kind = 'execution';
        item.reason = '执行异常，请核对设备和报告目录';
        halted = true;
      }
      if (!halted && items.some(i => i.status === 'queued')) publish();
    }
    b.finishedAt = new Date().toISOString();
    b.result = items.some(i => i.status === 'fail') ? 'fail' : cancelled ? 'cancelled'
      : items.every(i => i.status === 'pass') ? 'pass' : 'blocked';
    publish();
    return b;
  });
}
