// 步骤级测试记录：run 开始 → 每步截图+状态 → 结束生成步骤级 report.md。
// 与旧 report.ts 的区别：旧的是"跑完拍一张"的证据包；这个记录**每一步**的截图与断言结果。
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {createHash} from 'node:crypto';
import { basename, join } from 'node:path';
import {knowledge,evidenceGaps,type Knowledge} from './knowledge.ts';
import { shotSummary } from './shotEvidence.ts';

const ROOT = process.cwd();
export function reportsDir(): string {
  // 测试/CI 可重定向，避免污染真实报告目录。
  return process.env.MTEST_REPORTS_DIR ?? join(ROOT, 'reports');
}

/** run 的证据目录（面板/回放共用同一套路径规则）。 */
export function runDir(runId: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(runId)) throw new Error('无效的 runId');
  return join(reportsDir(), runId);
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
  reason?: string;
  source?: 'manual' | 'replay';
  batchId?: string;
  knowledge?: Knowledge;
  evidenceGaps?: string[];
  assertions?: CheckRecord[];
}

export type CheckRecord = { fact: string; value: string; ok: boolean };
export type StepEvidence = { shotReason?: string; shotFallback?: string; operations?: import('./navigation.ts').ActionResult[]; ms?: number; anchor?: string; assertions?: CheckRecord[]; action?: string };
export interface StepRec extends StepEvidence {
  seq: number;
  name: string;
  status: 'pass' | 'fail' | 'blocked';
  note?: string;
  shot?: string;
  capture?:{runId:string;caseId?:string;seq:number;digest:string};
  detailShot?: string;
  detailKind?: 'album';
  detailShotReason?: string;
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

let sequence = 0;
export function startRun(name: string, app?: string, caseId?: string, source: RunMeta['source'] = 'manual', batchId?: string, context?:Knowledge): string {
  const k=context??(source==='replay'&&app&&caseId?knowledge(app,{id:caseId}):undefined);
  const runId = `run-${Date.now()}-${process.pid}-${++sequence}`;
  const dir = runDir(runId);
  mkdirSync(join(dir, 'steps'), { recursive: true });
  const meta: RunMeta = {
    runId,
    name,
    knowledge:k&&(k.rules.length||k.issues.length)?k:undefined,
    source,
    batchId,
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

export function addStep(runId: string, name: string, status: 'pass' | 'fail' | 'blocked', shotPath?: string | Buffer, note?: string, evidence: StepEvidence = {}, detail?: {png?:Buffer;reason?:string;album?:{data:Buffer;ext:'jpg'|'png'}}): number {
  const dir = runDir(runId);
  if (!existsSync(dir)) throw new Error(`run 不存在: ${runId}`);
  if (!['pass','fail','blocked'].includes(status)) throw new Error('步骤状态无效');
  const meta=JSON.parse(readFileSync(join(dir,'meta.json'),'utf8')) as RunMeta;
  if(meta.runId!==runId||meta.result!=='running')throw new Error('记录不存在或已结束');
  if(meta.source==='replay'&&typeof shotPath==='string')throw new Error('自动回放只接收本步采集的画面，不可引用已有图片');
  const steps = JSON.parse(readFileSync(join(dir, 'steps.json'), 'utf8')) as StepRec[];
  const seq = steps.length + 1;
  let rel: string | undefined;
  if (shotPath && (Buffer.isBuffer(shotPath) || existsSync(shotPath))) {
    const dest = join(dir, 'steps', `${String(seq).padStart(2, '0')}-${sanitize(name)}.png`);
    try {
      if (Buffer.isBuffer(shotPath)) writeFileSync(dest, shotPath);
      else copyFileSync(shotPath, dest);
      rel = `steps/${basename(dest)}`;
    } catch {
      evidence = { ...evidence, shotReason: '截图写入失败' };
    }
  } else if (shotPath) evidence = { ...evidence, shotReason: '指定的图片不存在' };
  const step:StepRec={ ...evidence, seq, name, status, note, shot: rel, ts: new Date().toISOString() };
  if(rel&&Buffer.isBuffer(shotPath)&&meta.source==='replay'){
    step.capture={runId,caseId:meta.caseId,seq,digest:createHash('sha256').update(shotPath).digest('hex')};
  }
  if(detail?.album){
    step.detailKind='album';
    const path='steps/'+String(seq).padStart(2,'0')+'-album.'+detail.album.ext;
    try{writeFileSync(join(dir,path),detail.album.data,{flag:'wx'});step.detailShot=path;}
    catch{step.detailShotReason='相册原图写入报告失败';}
  }else if(detail?.png){
    const path='steps/'+String(seq).padStart(2,'0')+'-time-detail.png';
    try{writeFileSync(join(dir,path),detail.png);step.detailShot=path;}
    catch{step.detailShotReason='时间差异详情截图写入失败';}
  }else if(detail)step.detailShotReason=detail.reason||'未取得时间差异详情截图';
  steps.push(step);
  writeFileSync(join(dir, 'steps.json'), JSON.stringify(steps, null, 2), 'utf8');
  return seq;
}

export type Finished = Exclude<RunMeta['result'], 'running'>;
export const resultLabel = { pass: '✅ 通过', fail: '❌ 失败', blocked: '⛔ 阻塞', running: '进行中' };

export function finishRun(runId: string, result: Finished, reason?: string, assertions?: CheckRecord[]): Finished {
  const dir = runDir(runId);
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as RunMeta;
  const steps = JSON.parse(readFileSync(join(dir, 'steps.json'), 'utf8')) as StepRec[];
  if (meta.result !== 'running') throw new Error('记录已结束');
  if (!['pass','fail','blocked'].includes(result)) throw new Error('结果无效');
  if (steps.some(s => s.status === 'fail') || assertions?.some(a => !a.ok)) result = 'fail';
  else if (result === 'pass' && (!steps.length || steps.some(s => s.status !== 'pass'))) result = 'blocked';
  if(meta.knowledge?.required.length){
    meta.evidenceGaps=evidenceGaps(meta.knowledge,steps);
    if(result==='pass'&&meta.evidenceGaps.length){result='blocked';reason='缺少本次业务证据 '+meta.evidenceGaps.join('、');}
  }
  meta.result = result;
  meta.reason = reason ?? (!steps.length ? '无执行步骤' : undefined);
  meta.assertions = assertions;
  meta.finishedAt = new Date().toISOString();
  meta.steps = steps.length;
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  writeMarkdown(runId);
  return result;
}

function writeMarkdown(runId: string): void {
  const dir = runDir(runId);
  const meta = readJson<RunMeta>(join(dir, 'meta.json'), { runId, name: runId, startedAt: '', result: 'running', steps: 0 });
  const steps = readJson<StepRec[]>(join(dir, 'steps.json'), []);
  const images=shotSummary(dir,steps);
  const lines = [
    `# 测试报告 — ${meta.name}`,
    '',
    `- runId: \`${runId}\``,
    ...(meta.batchId ? [`- 批次 [${meta.batchId}](../batches/${meta.batchId}/report.md)`] : []),
    `- 结果: ${resultLabel[meta.result]}`,
    ...(meta.reason ? [`- 原因: ${meta.reason}`] : []),
    `- 步骤: ${steps.length}`,
    `- 截图附件 ${images.shots} / ${images.steps}，缺图 ${images.missing} 步，同一步替代画面 ${images.fallback} 步`,
    `- 开始: ${meta.startedAt}`,
    `- 结束: ${meta.finishedAt ?? '-'}`,
    '',
    ...(meta.knowledge?['## 本次业务依据 · '+meta.knowledge.version,'',...meta.knowledge.rules.map(r=>'- '+r.title+' · '+[r.given,r.expect,r.exclude,r.restore,r.pending].filter(Boolean).join(' ')),
      '关联问题 '+meta.knowledge.issues.map(i=>i.id).join('、'),...(meta.evidenceGaps?.length?['待核步骤 '+meta.evidenceGaps.join('、')]:[]),'']:[]),
    '## 步骤',
    '',
  ];
  for (const s of steps) {
    const mark = s.status === 'pass' ? '✅' : s.status === 'blocked' ? '⛔' : '❌';
    lines.push(`### ${s.seq}. ${s.name} ${mark}`);
    if (s.ms !== undefined) lines.push(`耗时 ${s.ms} ms`);
    for (const op of s.operations ?? []) lines.push(`- ${op.ok ? '✓' : '✗'} ${op.route ? op.route + ' · ' : ''}${op.target} · ${op.ms} ms${op.frames&&op.frames>1?' · 读取 '+op.frames+' 次':''}${op.swipes?' · 滑动 '+op.swipes+' 次':''}`);
    if (s.anchor) lines.push(`定位 ${s.anchor}`);
    for (const a of s.assertions ?? []) lines.push(`- ${a.ok ? '✅' : '❌'} ${a.fact} ${a.value}`);
    if (s.note) lines.push('', `> ${s.note}`);
    if (s.shot) lines.push('', `![${s.name}](<${s.shot}>)`);
    else if (s.shotReason) lines.push('', `未附截图 · ${s.shotReason}`);
    if (s.detailKind==='album') lines.push('',s.detailShot?`![相册保存原图](<${s.detailShot}>)`:(s.detailShotReason||'未附相册保存原图'));
    else if (s.detailShot) lines.push('',`![时间差异 · 同笔交易详情](<${s.detailShot}>)`);
    else if(s.detailShotReason) lines.push('','时间差异详情未附图 · '+s.detailShotReason);
    lines.push('');
  }
  if (meta.assertions?.length) {
    lines.push('## 末态断言', '');
    for (const a of meta.assertions) lines.push(`- ${a.ok ? '✅' : '❌'} ${a.fact} ${a.value}`);
  }
  writeFileSync(join(dir, 'report.md'), lines.join('\n'), 'utf8');
}

export interface RunDetail {
  meta: RunMeta;
  steps: StepRec[];
}

export function loadRun(runId: string): RunDetail | null {
  const dir = runDir(runId);
  if (!existsSync(join(dir, 'meta.json'))) return null;
  const meta = readJson<RunMeta>(join(dir, 'meta.json'), { runId, name: runId, startedAt: '', result: 'running', steps: 0 });
  const steps = readJson<StepRec[]>(join(dir, 'steps.json'), []);
  return { meta, steps };
}
