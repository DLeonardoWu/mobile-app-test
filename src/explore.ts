// explore：在真机上执行用例步骤，记录「事实轨迹」（trace）。
// - 语义步骤（ai:）：截图 → 本地视觉模型（Ollama/qwen2.5vl）定位 → 执行 → 记录
// - 确定性步骤（action:）：dump 层级 → 匹配元素 → adb 注入 → 记录
// 产出的 trace 可直接喂给 `case compile --from`。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { stringify } from 'yaml';
import type { CaseFile } from './types.ts';
import type { TraceStep } from './trace.ts';
import { adbCmd, deviceScreenshot, deviceSnapshot } from './device.ts';
import { runCmd } from './util.ts';
import { findElement, tap, typeText, sleepSync } from './executor.ts';
import { locateWithVlm } from './vlm.ts';

export interface ExploreResult {
  ok: boolean;
  exit: number;
  message?: string;
  tracePath?: string;
  stepCount?: number;
  aiSteps?: number;
}

function snapOrEmpty(s: { ok: boolean; hierarchy?: string }): { hierarchy?: string } {
  return s.ok && s.hierarchy ? { hierarchy: s.hierarchy } : {};
}

export async function exploreCase(caseFile: CaseFile, opts: { serial: string; outPath: string }): Promise<ExploreResult> {
  const steps: TraceStep[] = [];
  let aiSteps = 0;

  for (const step of caseFile.steps) {
    // ---- 语义步骤：本地 VLM 定位（ai 可为 string 或 string[]，数组=多步语义子步骤） ----
    if ('ai' in step) {
      aiSteps += 1;
      const subInstructions: string[] = Array.isArray(step.ai) ? step.ai : [step.ai as string];
      for (let i = 0; i < subInstructions.length; i++) {
        const instr = subInstructions[i];
        const shot = deviceScreenshot(opts.serial);
        if (!shot.ok || !shot.png) return { ok: false, exit: 3, message: `${step.id}[${i}]: 截图失败 — ${shot.message ?? ''}` };
        const before = deviceSnapshot(opts.serial);
        const loc = await locateWithVlm(shot.png, instr);
        if (!loc.ok) {
          return {
            ok: false,
            exit: 3,
            message: `${step.id}[${i}]: 语义定位失败 — ${loc.message}。` +
              `本地 VLM 可用（Ollama qwen2.5vl），也可配置 MTEST_VLM_BASE_URL/MTEST_VLM_MODEL 指向其它 OpenAI 兼容视觉端点。`,
          };
        }
        const { x, y, text } = loc.locate;
        // 只有指令本身要求输入文字时才把 text 当输入值。
        // 实测：3B 视觉模型常把「元素文本」误塞进 text 字段，不设这道守卫会把点击变成输入。
        const wantsInput = /输入|填写|键入|录入|type|enter/i.test(instr);
        const inputValue = wantsInput && text ? text : undefined;
        tap(opts.serial, x, y);
        sleepSync(1500);
        if (inputValue) {
          typeText(opts.serial, inputValue);
          sleepSync(800);
        }
        const after = deviceSnapshot(opts.serial);
        const subId = subInstructions.length > 1 ? `${step.id}-s${i + 1}` : step.id;
        steps.push({
          id: subId,
          kind: inputValue ? 'input' : 'tap',
          action: { type: inputValue ? 'input' : 'tap', x, y, ...(inputValue ? { text: inputValue } : {}) },
          before: snapOrEmpty(before),
          after: snapOrEmpty(after),
          ...(i === subInstructions.length - 1 && step.expect ? { expect: step.expect } : {}),
        });
      }
      continue;
    }

    // ---- 确定性步骤 ----
    const target = (step as { target?: { id?: string; text?: string; desc?: string } }).target;
    if (step.action === 'tap' || step.action === 'fill') {
      if (!target) return { ok: false, exit: 2, message: `${step.id}: 缺少 target` };
      const found = findElement(opts.serial, { id: target.id, text: target.text, desc: target.desc });
      if (!found.ok) return { ok: false, exit: 1, message: `${step.id}: ${found.message}` };
      const before = found.hierarchy;
      if (step.action === 'tap') {
        tap(opts.serial, found.x, found.y);
        sleepSync(1200);
      } else {
        tap(opts.serial, found.x, found.y);
        sleepSync(500);
        typeText(opts.serial, step.value);
        sleepSync(800);
      }
      const afterSnap = deviceSnapshot(opts.serial);
      steps.push({
        id: step.id,
        kind: step.action,
        action:
          step.action === 'tap'
            ? { type: 'tap', x: found.x, y: found.y }
            : { type: 'input', x: found.x, y: found.y, text: step.value },
        before: { hierarchy: before },
        after: snapOrEmpty(afterSnap),
        ...(step.expect ? { expect: step.expect } : {}),
      });
    } else if (step.action === 'back') {
      const before = deviceSnapshot(opts.serial);
      runCmd(adbCmd(), ['-s', opts.serial, 'shell', 'input', 'keyevent', '4']);
      sleepSync(1000);
      const after = deviceSnapshot(opts.serial);
      steps.push({
        id: step.id,
        kind: 'back',
        action: { type: 'back' },
        before: snapOrEmpty(before),
        after: snapOrEmpty(after),
      });
    } else {
      return { ok: false, exit: 2, message: `explore 暂不支持 ${step.action} 步骤（支持 tap/fill/back/ai）` };
    }
  }

  const trace = {
    schemaVersion: '1.0',
    caseId: caseFile.id,
    title: caseFile.title,
    app: caseFile.app,
    device: {},
    steps,
  };
  mkdirSync(dirname(opts.outPath), { recursive: true });
  writeFileSync(opts.outPath, stringify(trace), 'utf8');
  return { ok: true, exit: 0, tracePath: opts.outPath, stepCount: steps.length, aiSteps };
}
