// explore 子命令：在真机上执行用例步骤并记录 trace（语义步骤走本地 VLM）。
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { EXIT } from '../exit.ts';
import { validateCase } from '../validate.ts';
import { exploreCase } from '../explore.ts';
import type { CaseFile } from '../types.ts';

export async function exploreCmd(args: string[], json: boolean): Promise<number> {
  const casePath = args[1];
  if (!casePath) {
    console.error('用法: mtest explore <case.yaml> --serial <deviceId>');
    return EXIT.USAGE;
  }
  const sIdx = args.indexOf('--serial');
  const serial = sIdx >= 0 ? args[sIdx + 1] : '';
  if (!serial) {
    console.error('需要 --serial <deviceId>（adb devices 里的设备 id）');
    return EXIT.USAGE;
  }
  let raw: unknown;
  try {
    raw = parse(readFileSync(casePath, 'utf8'));
  } catch (e) {
    if (json) console.log(JSON.stringify({ ok: false, error: `读取用例失败: ${(e as Error).message}` }, null, 2));
    else console.error(`✗ 读取用例失败: ${(e as Error).message}`);
    return EXIT.USAGE;
  }
  const vr = validateCase(raw);
  if (!vr.ok) {
    if (json) console.log(JSON.stringify({ ok: false, errors: vr.errors }, null, 2));
    else console.error(`✗ 用例未通过校验:\n${vr.errors.map((e) => `[${e.path}] ${e.message}`).join('\n')}`);
    return EXIT.USAGE;
  }
  const caseFile = raw as CaseFile;
  const outPath = `traces/${caseFile.id}.trace.yaml`;
  const r = await exploreCase(caseFile, { serial, outPath });
  if (json) {
    console.log(JSON.stringify({ ok: r.ok, id: caseFile.id, exit: r.exit, message: r.message, trace: r.tracePath, stepCount: r.stepCount, aiSteps: r.aiSteps }, null, 2));
  } else if (r.ok) {
    console.log(`✓ explore 完成，${r.stepCount} 步（其中 ${r.aiSteps ?? 0} 个语义步骤）→ ${r.tracePath}`);
  } else {
    console.error(`✗ ${r.message}`);
  }
  return r.exit;
}
