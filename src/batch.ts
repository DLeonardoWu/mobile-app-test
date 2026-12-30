import {businessToken} from './limitRetest.ts';
import {disposition} from './caseDisposition.ts';
import { pairBlock, type Pair } from './pairBook.ts';
import { groups, validFunds } from './fundsPlan.ts';
import { FundRun } from './fundsRun.ts';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { listCaseFiles } from './panel.ts';
import { readBatch } from './readBatch.ts';
import { validateCase } from './validate.ts';
import { standardizeCase } from './standardize.ts';
import { sectionApp, sectionFlow, sections } from './sections.ts';
import { realLossRecord, pendingRestore, isSessionCase, sitErrors, sitSpec } from './sitPlan.ts';
import { runSit } from './sitRun.ts';
import { loadFlow } from './assetlib.ts';
import {livePlan} from './b04Plan.ts';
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
  confirmSit?: boolean;
  confirmBusiness?:string;
  funds?: Pair;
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
  funds?: Pair;
  pid: number;
}

export class BatchError extends Error {}

export function validateSelection(s: Selection): void {
  if (typeof s.app !== 'string' || !/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(s.app)
    || !Array.isArray(s.ids) || !s.ids.length || s.ids.some(id => typeof id !== 'string' || !/^[A-Z][A-Z0-9-]{2,63}$/.test(id))
    || new Set(s.ids).size !== s.ids.length) throw new BatchError('请指定应用及不重复的用例 ID');
  if (s.funds!==undefined && (s.app!==sectionApp || !['card','phone'].includes(s.funds)
    || s.ids.join(',')!==groups[s.funds].join(',') || s.retries!==0)) throw new BatchError('资金联跑必须使用固定用例组合，不能重试');
  if (!Number.isInteger(s.retries) || s.retries < 0 || s.retries > 2) throw new BatchError('重试次数必须为 0、1 或 2');
}

export function planBatch(selection: Selection, serial?: string): BatchItem[] {
  validateSelection(selection);
  return readBatch(() => {
    const files = listCaseFiles();
    if(selection.funds) {
      const group=selection.funds;
      const ids=groups[group];
      const pairs=ids.map(id=>files.filter(f=>f.app===selection.app&&f.id===id));
      const ready=pairs.every(set=>set.length===1&&set[0].raw&&validateCase(set[0].raw).ok&&
        validFunds(set[0].raw as unknown as CaseFile,loadFlow(selection.app,set[0].id),group));
      const reason=serial&&existsSync(pendingRestore())?'上次恢复尚未确认，禁止资金回归':!ready?'资金脚本未完成登记或定义有变化':pairBlock(group);
      return ids.map((id,i):BatchItem=>({id,title:pairs[i][0]?.title??id,stepCount:pairs[i][0]?.steps??0,step:0,retries:0,
        status:reason?'blocked':'queued',kind:reason?'preflight':undefined,reason}));
    }
    return selection.ids.map(id => {
      const matches = files.filter(c => c.id === id && c.app === selection.app);
      const c = matches[0];
      const item: BatchItem = { id, title: c?.title ?? id, status: 'queued', step: 0, stepCount: c?.steps ?? 0, retries: 0 };
      const block = (reason: string): BatchItem => ({ ...item, status: 'blocked', kind: 'preflight', reason });
      if(serial&&selection.app===sectionApp&&existsSync(pendingRestore())&&!(id==='CASE-068'&&realLossRecord()))
        return block('上次恢复尚未确认，请先完成当前挂失或恢复核查，不允许开始其他用例');
      if(serial&&id==='CASE-068'&&!realLossRecord())return block('请先准备实名钱包挂失样本并停在软钱包列表');
      const hold=disposition(id);
      if(selection.app==='cn.gov.pbc.dcep'&&hold)return block(hold.reason);
      if (selection.app === sectionApp && id.startsWith('CHECK-')) {
        const section = sections.find(s => s.id === id);
        const flow = sectionFlow(selection.app, id);
        if (!section || !flow || selection.ids.length !== 1 || matches.length) return block('只能单独执行已登记的分段检查');
        if (section.targets.some(t => files.filter(f => f.id === t && f.app === selection.app).length !== 1)) return block('关联的用例缺失或重复');
        item.title = flow.title!;
        item.stepCount = flow.intent_steps.length;
        const plan = planReplay(selection.app, id);
        if (!plan.ok || !plan.steps.every(s => s.actions?.length && !s.input && !s.action && s.assertions.length)) return block('仅允许只读导航和明确断言');
        const {errors} = checkReplay(plan, { serial, noInput: true });
        return errors.length ? block(errors.join('；')) : item;
      }
      if (matches.length !== 1 || !c.raw || !validateCase(c.raw).ok) return block('用例缺失、重复或格式错误');
      const source = c.raw as unknown as CaseFile;
      try {
        if (sitSpec(c.app,c.id)) {
          if (selection.ids.length!==1) return block('可恢复 SIT 流程只能单独执行');
          if((isSessionCase(id)||['DCEP-REGISTER-001','DCEP-OPEN-WALLET-001','CASE-066','CASE-068','CASE-002','CASE-003','CASE-005','CASE-093'].includes(id))&&selection.retries!==0)
            return block('账号验证只允许独立执行一次，不能自动重试');
          if(id==='CASE-195'&&(selection.retries!==0||selection.confirmSit!==true||selection.confirmBusiness!==id))
            return block('本人钱包查询需单独确认协议和查询次数，不得自动重试');
          if(livePlan(id)&&(selection.retries!==0||!selection.confirmBusiness||selection.confirmBusiness!==businessToken(id)||selection.confirmSit!==true))
            return block('请单独确认本次业务的金额、对象和操作范围，不可重试');
          if (selection.web && selection.confirmSit!==true) return block('请先核对并确认本次 SIT 设置变更及恢复范围');
          const errors=sitErrors(source,loadFlow(c.app,c.id),serial);
          return errors.length ? block(errors.join('；')) : item;
        }
        const plan = planReplay(c.app, c.id);
        const allowed = Array.isArray(source.tags) && (source.tags.includes('batch-web') ||
          (selection.ids.length === 1 && source.tags.includes('single-web')));
        if (selection.web && (!allowed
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
  const batch=loadBatch(id);
  if (batch?.funds) throw new BatchError('资金往返不可中途停止，请等待核账');
  if (batch?.result !== 'running') throw new BatchError('批次未在运行');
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
  try {
    if(!process.env.MTEST_TEAM_REMOTE&&!process.env.MTEST_TEAM_ROLE)return await run();
    const {withTeamLock}=await import('./team.ts');
    try{return await withTeamLock(run);}
    catch(e){
      const {DeskError}=await import('./aiPlan.ts');
      if(e instanceof DeskError)throw new BatchError(e.message);
      throw e;
    }
  } finally { unlinkSync(lock); }
}

export async function runBatch(selection: Selection, serial: string, notify?: (batch: Batch) => void): Promise<Batch> {
  return withDevice(serial, async () => {
    const items = planBatch(selection, serial);
    const batchId = `batch-${Date.now()}-${randomUUID().slice(0,8)}`;
    const dir = batchDir(batchId);
    mkdirSync(dir, { recursive: true });
    const b: Batch = { batchId, items, app: selection.app, funds:selection.funds, retryLimit: selection.retries, pid: process.pid,
      result: 'running', startedAt: new Date().toISOString(), summary: totals(items) };
    const publish = () => { save(b); notify?.(b); };
    publish();
    let halted = false, cancelled = false;
    let funds: FundRun | undefined;
    for (const item of items) {
      if (item.status === 'blocked') continue;
      if (halted || (!funds && existsSync(join(dir, 'stop')))) {
        cancelled ||= !halted;
        item.status = 'skipped';
        item.kind = halted ? 'previous' : 'cancelled';
        item.reason = halted ? '前序用例未通过，初始页面无法保证' : '已请求停止';
        continue;
      }
      // 排队期间源文件可能改变，执行前重新核对。
      // 往返组合只在第一笔开始前整体预检。回程仍校验台账和设备，不拆开单独授权。
      const fresh = funds ? item : planBatch(selection.funds?selection:{ ...selection, ids: [item.id] }, serial)[0];
      if (fresh.status === 'blocked') { Object.assign(item, fresh); publish(); continue; }
      item.status = 'running';
      publish();
      try {
        if(selection.funds && !funds) funds=new FundRun(serial,selection.funds,batchId);
        const execute:typeof runSit = funds ? (_app,id,_serial,opts)=>funds!.run(id,opts??{}) :
          sitSpec(selection.app,item.id) ? runSit : runReplay;
        const r = await execute(selection.app, item.id, serial, {
          batchId, confirmBusiness:selection.confirmBusiness, screenshotsOnly: true, sediment: false, noInput: selection.web, focusRetries: selection.retries,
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
