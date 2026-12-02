// heal：定位自愈。旧选择器失效时，用本地 VLM 重新定位元素，产出 patch 提案，
// 必须人工确认（heal apply --yes）后才写入资产。绝不自动改绿。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import type { CaseFile, Selector, Step } from './types.ts';
import { loadAsset } from './script.ts';
import { compileCase } from './maestro.ts';
import { deviceList, deviceScreenshot } from './device.ts';
import { locateLabelWithVlm } from './vlm.ts';

export interface HealPatch {
  stepId: string;
  ok: boolean;
  oldSelector?: Selector;
  newSelector?: Selector;
  x?: number;
  y?: number;
  error?: string;
}

export interface HealResult {
  ok: boolean;
  exit: number;
  message?: string;
  proposal?: { id: string; generatedAt: string; patches: HealPatch[] };
}

export async function healAsset(id: string, stepId?: string): Promise<HealResult> {
  const a = loadAsset(id);
  if (!a.ok) return { ok: false, exit: 2, message: a.error };
  const casePath = join(a.dir, 'compiled.case.yaml');
  if (!existsSync(casePath)) return { ok: false, exit: 2, message: '缺少 compiled.case.yaml，无法自愈' };
  const caseFile = parse(readFileSync(casePath, 'utf8')) as CaseFile;
  const dev = deviceList();
  const serial = dev.ok && dev.devices.length > 0 ? dev.devices[0].serial : undefined;
  if (!serial) return { ok: false, exit: 3, message: '无已连接设备' };
  const shot = deviceScreenshot(serial);
  if (!shot.ok || !shot.png) return { ok: false, exit: 3, message: shot.message ?? '截图失败' };

  const patches: HealPatch[] = [];
  for (const step of caseFile.steps) {
    if (stepId && step.id !== stepId) continue;
    if ('ai' in step) continue;
    if (step.action !== 'tap' && step.action !== 'fill') continue;
    const sel = step.target;
    const hint = sel.text || sel.desc || sel.id || '';
    if (!hint) continue;
    const loc = await locateLabelWithVlm(shot.png, hint);
    if (!loc.ok) {
      patches.push({ stepId: step.id, ok: false, oldSelector: sel, error: loc.message });
      continue;
    }
    patches.push({
      stepId: step.id,
      ok: true,
      oldSelector: sel,
      newSelector: { text: loc.locate.text ?? hint },
      x: loc.locate.x,
      y: loc.locate.y,
    });
  }

  const proposal = { id, generatedAt: new Date().toISOString(), patches };
  mkdirSync(a.dir, { recursive: true });
  writeFileSync(join(a.dir, 'heal-proposal.json'), JSON.stringify(proposal, null, 2), 'utf8');
  return { ok: true, exit: 0, proposal };
}

export function healApply(id: string): { ok: boolean; exit: number; message?: string } {
  const a = loadAsset(id);
  if (!a.ok) return { ok: false, exit: 2, message: a.error };
  const propPath = join(a.dir, 'heal-proposal.json');
  if (!existsSync(propPath)) return { ok: false, exit: 4, message: '没有 heal 提案，先运行 `mtest heal <id>`' };
  const proposal = JSON.parse(readFileSync(propPath, 'utf8')) as { patches: HealPatch[] };
  const applied = proposal.patches.filter((p) => p.ok && p.newSelector);
  if (applied.length === 0) return { ok: false, exit: 4, message: '提案里没有可应用的 patch' };
  const casePath = join(a.dir, 'compiled.case.yaml');
  const caseFile = parse(readFileSync(casePath, 'utf8')) as CaseFile;
  for (const p of applied) {
    const step = caseFile.steps.find((s) => s.id === p.stepId) as (Step & { target?: Selector }) | undefined;
    if (step && 'target' in step) step.target = p.newSelector!;
  }
  writeFileSync(casePath, stringify(caseFile), 'utf8');
  const cr = compileCase(caseFile);
  if (!cr.ok) return { ok: false, exit: 5, message: `重编译失败: ${cr.errors?.map((e) => e.message).join('; ')}` };
  writeFileSync(join(a.dir, 'flow.yaml'), cr.yaml!, 'utf8');
  writeFileSync(join(a.dir, 'asset.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(a.dir, 'asset.json'), 'utf8')), state: 'compiled', verifications: [] }, null, 2), 'utf8');
  return { ok: true, exit: 0, message: `已应用 ${applied.length} 个 patch 并重编译 flow。注意：资产已降级为 compiled，需重新 verify + promote。` };
}
