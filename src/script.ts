// 脚本资产生命周期：compiled → replay-passed → verified（→ quarantined / deprecated）。
// 晋级门槛（与设计文档 §4.2 对齐，P0 简化版）：
//   ① ≥3 轮通过  ② ≥2 个新会话  ③ determinismRatio ≥ 0.8  ④ 人工 review（reviewed-by）
// 三重独立性中的「设备独立/数据独立」在 P1 接入；P0 先保证「会话独立 + 轮次 + 人工 review」。
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCmd, which } from './util.ts';
import { deviceList, startScreenRecord, stopScreenRecord } from './device.ts';
import { generateReport } from './report.ts';
import { sleepSync } from './executor.ts';

export type ScriptState = 'compiled' | 'replay-passed' | 'verified' | 'quarantined' | 'deprecated';

export interface Verification {
  round: number;
  session: string;
  device: string;
  result: 'pass' | 'fail';
  ts: string;
}

export interface Asset {
  schemaVersion: '1.0';
  id: string;
  state: ScriptState;
  determinismRatio: number;
  flow: string;
  createdAt: string;
  reviewedBy?: string;
  promotedAt?: string;
  verifications: Verification[];
}

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DRAFTS = join(REPO_ROOT, 'scripts', 'drafts');
const VERIFIED = join(REPO_ROOT, 'scripts', 'verified');

export const GATE = { MIN_PASS: 3, MIN_SESSIONS: 2, MIN_RATIO: 0.8 } as const;

export type LoadResult = { ok: true; asset: Asset; dir: string } | { ok: false; error: string };

export function loadAsset(id: string): LoadResult {
  for (const base of [DRAFTS, VERIFIED]) {
    const dir = join(base, id);
    const p = join(dir, 'asset.json');
    if (existsSync(p)) {
      try {
        return { ok: true, asset: JSON.parse(readFileSync(p, 'utf8')) as Asset, dir };
      } catch (e) {
        return { ok: false, error: `asset.json 解析失败: ${(e as Error).message}` };
      }
    }
  }
  return { ok: false, error: `找不到资产 ${id}（scripts/drafts 或 scripts/verified 下都没有）` };
}

export function listAssets(): { id: string; state: ScriptState; ratio: number; location: string }[] {
  const out: { id: string; state: ScriptState; ratio: number; location: string }[] = [];
  for (const [base, label] of [[DRAFTS, 'drafts'], [VERIFIED, 'verified']] as const) {
    if (!existsSync(base)) continue;
    let names: string[] = [];
    try {
      names = readdirSync(base);
    } catch {
      continue;
    }
    for (const name of names) {
      const p = join(base, name, 'asset.json');
      if (!existsSync(p)) continue;
      try {
        const a = JSON.parse(readFileSync(p, 'utf8')) as Asset;
        out.push({ id: a.id ?? name, state: a.state, ratio: a.determinismRatio, location: `${label}/${name}` });
      } catch {
        /* 跳过坏资产 */
      }
    }
  }
  return out;
}

export interface LintAssetResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function lintAsset(id: string): LintAssetResult {
  const a = loadAsset(id);
  if (!a.ok) return { ok: false, errors: [a.error], warnings: [] };
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!existsSync(join(a.dir, a.asset.flow))) errors.push(`flow 文件不存在: ${a.asset.flow}`);
  if (a.asset.determinismRatio < GATE.MIN_RATIO) {
    errors.push(`determinismRatio 需 ≥ ${GATE.MIN_RATIO}，当前 ${a.asset.determinismRatio}`);
  }
  if (a.asset.state === 'deprecated') warnings.push('资产已废弃');
  if (a.asset.state === 'quarantined') warnings.push('资产已隔离（flaky）');
  return { ok: errors.length === 0, errors, warnings };
}

export function evaluatePromotion(asset: Asset, reviewedBy: string): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const passing = asset.verifications.filter((v) => v.result === 'pass');
  if (passing.length < GATE.MIN_PASS) reasons.push(`需要 ≥${GATE.MIN_PASS} 轮通过，当前 ${passing.length}`);
  const sessions = new Set(asset.verifications.map((v) => v.session)).size;
  if (sessions < GATE.MIN_SESSIONS) reasons.push(`需要 ≥${GATE.MIN_SESSIONS} 个新会话，当前 ${sessions}`);
  if (asset.determinismRatio < GATE.MIN_RATIO) reasons.push(`determinismRatio 需 ≥${GATE.MIN_RATIO}，当前 ${asset.determinismRatio}`);
  if (!reviewedBy || !reviewedBy.trim()) reasons.push('需要 --reviewed-by（人工 review）');
  if (asset.state === 'verified') reasons.push('已是 verified');
  return { ok: reasons.length === 0, reasons };
}

export interface PromoteResult {
  ok: boolean;
  exit: number;
  message?: string;
  asset?: Asset;
}

export function promote(id: string, reviewedBy: string): PromoteResult {
  const a = loadAsset(id);
  if (!a.ok) return { ok: false, exit: 2, message: a.error };
  const gate = evaluatePromotion(a.asset, reviewedBy);
  if (!gate.ok) return { ok: false, exit: 4, message: gate.reasons.join('；') };
  a.asset.state = 'verified';
  a.asset.reviewedBy = reviewedBy;
  a.asset.promotedAt = new Date().toISOString();
  writeFileSync(join(a.dir, 'asset.json'), JSON.stringify(a.asset, null, 2), 'utf8');
  writeFileSync(
    join(a.dir, 'script.lock.json'),
    JSON.stringify({ id, promotedAt: a.asset.promotedAt, reviewedBy, determinismRatio: a.asset.determinismRatio, verifications: a.asset.verifications }, null, 2),
    'utf8',
  );
  const vdir = join(VERIFIED, id);
  if (existsSync(vdir)) rmSync(vdir, { recursive: true, force: true });
  mkdirSync(VERIFIED, { recursive: true });
  renameSync(a.dir, vdir); // 晋级后资产唯一住在 verified/，不再留在 drafts/
  return { ok: true, exit: 0, asset: a.asset };
}

export interface VerifyResult {
  ok: boolean;
  exit: number;
  message?: string;
  results?: Verification[];
  asset?: Asset;
}

export function verify(id: string, repeat: number): VerifyResult {
  const a = loadAsset(id);
  if (!a.ok) return { ok: false, exit: 2, message: a.error };
  const maestro = which('maestro');
  if (!maestro) return { ok: false, exit: 3, message: '未安装 Maestro（确定性回放底座），无法 verify' };
  const results: Verification[] = [];
  for (let r = 1; r <= repeat; r++) {
    const session = `sess-${Date.now()}-${r}`;
    const rr = runCmd(maestro, ['test', a.asset.flow], { cwd: a.dir, timeoutMs: 180000 });
    results.push({ round: r, session, device: 'default', result: rr.ok ? 'pass' : 'fail', ts: new Date().toISOString() });
  }
  a.asset.verifications.push(...results);
  a.asset.state = results.every((x) => x.result === 'pass') ? 'replay-passed' : 'compiled';
  writeFileSync(join(a.dir, 'asset.json'), JSON.stringify(a.asset, null, 2), 'utf8');
  return { ok: true, exit: 0, results, asset: a.asset };
}

export interface RunResult {
  ok: boolean;
  exit: number;
  message?: string;
  stdout?: string;
  stderr?: string;
  runId?: string;
  reportDir?: string;
}

export function runScript(id: string): RunResult {
  // run 是回归入口：只跑 verified/ 下的稳定资产，不看 drafts（未晋级的同名 draft 不能冒充回归脚本）
  const vp = join(VERIFIED, id, 'asset.json');
  if (!existsSync(vp)) {
    if (existsSync(join(DRAFTS, id, 'asset.json'))) {
      return { ok: false, exit: 4, message: `资产 ${id} 未 verified（仅存在于 drafts），禁止 run` };
    }
    return { ok: false, exit: 2, message: `找不到资产 ${id}` };
  }
  const asset = JSON.parse(readFileSync(vp, 'utf8')) as Asset;
  const maestro = which('maestro');
  if (!maestro) return { ok: false, exit: 3, message: '未安装 Maestro（确定性回放底座），无法 run' };
  const dev = deviceList();
  const serial = dev.ok && dev.devices.length > 0 ? dev.devices[0].serial : undefined;
  if (serial) {
    startScreenRecord(serial);
    sleepSync(1500);
  }
  const rr = runCmd(maestro, ['test', asset.flow], { cwd: join(VERIFIED, id), timeoutMs: 180000 });
  // 生成证据包（截图/层级/logcat/maestro/视频）
  let runId: string | undefined;
  let reportDir: string | undefined;
  if (serial) {
    const vid = stopScreenRecord(serial);
    const rep = generateReport({
      serial,
      assetId: id,
      result: rr.ok ? 'pass' : 'fail',
      maestroOutput: `${rr.stdout}\n${rr.stderr}`,
      video: vid.mp4,
    });
    runId = rep.runId;
    reportDir = rep.dir;
  }
  return { ok: rr.ok, exit: rr.ok ? 0 : 1, message: rr.error, stdout: rr.stdout, stderr: rr.stderr, runId, reportDir };
}
