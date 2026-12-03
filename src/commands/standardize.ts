// standardize 子命令：执行前的可执行性预检（对着资产库）。
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { EXIT } from '../exit.ts';
import { validateCase } from '../validate.ts';
import { standardizeCase } from '../standardize.ts';
import type { CaseFile } from '../types.ts';

export function standardizeCmd(args: string[], json: boolean): number {
  const casePath = args[1];
  if (!casePath) {
    console.error('用法: mtest standardize <case.yaml>');
    return EXIT.USAGE;
  }
  let raw: unknown;
  try {
    raw = parse(readFileSync(casePath, 'utf8'));
  } catch (e) {
    if (json) console.log(JSON.stringify({ ok: false, error: `读取失败: ${(e as Error).message}` }, null, 2));
    else console.error(`✗ 读取失败: ${(e as Error).message}`);
    return EXIT.USAGE;
  }
  const vr = validateCase(raw);
  if (!vr.ok) {
    if (json) console.log(JSON.stringify({ ok: false, errors: vr.errors }, null, 2));
    else console.error(`✗ 用例未通过校验:\n${vr.errors.map((e) => `[${e.path}] ${e.message}`).join('\n')}`);
    return EXIT.USAGE;
  }
  const result = standardizeCase(raw as CaseFile);
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`标准化: ${result.app} ${result.ok ? '✅ 可执行' : '❌ 需补齐'}`);
    if (!result.hasAssets) console.log(`  ⚠ app "${result.app}" 尚无资产库（首次探索）`);
    for (const st of result.steps) {
      const flags = [];
      if (st.matched) flags.push('已匹配资产');
      if (st.hasAssertion) flags.push('有断言');
      console.log(`  [${st.id}] ${st.intent}${flags.length ? '  (' + flags.join(', ') + ')' : ''}`);
    }
    for (const m of result.missing) console.log(`  ✗ ${m}`);
    for (const w of result.warnings) console.log(`  ⚠ ${w}`);
  }
  return result.ok ? EXIT.OK : EXIT.USAGE;
}
