// case 子命令：lint / compile（case → maestro；--from trace → 编译成 case → maestro）
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse, stringify } from 'yaml';
import { validateCase, type Issue } from '../validate.ts';
import { compileCase } from '../maestro.ts';
import { compileTrace } from '../trace-compile.ts';
import { EXIT } from '../exit.ts';

function loadYaml(file: string): { ok: true; raw: unknown } | { ok: false; message: string } {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    return { ok: false, message: `无法读取文件: ${(e as Error).message}` };
  }
  try {
    return { ok: true, raw: parse(text) };
  } catch (e) {
    return { ok: false, message: `YAML 解析失败: ${(e as Error).message}` };
  }
}

function fmtIssues(issues: Issue[]): string {
  return issues.map((i) => `[${i.severity}] ${i.path}: ${i.message}`).join('\n');
}

export function caseLint(file: string, json: boolean): number {
  const loaded = loadYaml(file);
  if (!loaded.ok) {
    if (json) console.log(JSON.stringify({ ok: false, file, error: loaded.message }, null, 2));
    else console.error(`✗ ${loaded.message}`);
    return EXIT.USAGE;
  }
  const vr = validateCase(loaded.raw);
  const stepCount = (loaded.raw as { steps?: unknown[] }).steps?.length ?? 0;
  const aiCount = ((loaded.raw as { steps?: unknown[] }).steps ?? []).filter((s) => !!s && typeof s === 'object' && 'ai' in (s as object)).length;

  if (json) {
    console.log(JSON.stringify({ ok: vr.ok, file, stepCount, aiSteps: aiCount, errors: vr.errors, warnings: vr.warnings }, null, 2));
  } else {
    if (vr.ok) console.log(`✓ ${file} 通过（${stepCount} 步，其中 ${aiCount} 个 ai 步骤）`);
    else console.error(`✗ ${file} 有 ${vr.errors.length} 个错误:\n${fmtIssues(vr.errors)}`);
    for (const w of vr.warnings) console.error(`⚠ ${w.path}: ${w.message}`);
  }
  return vr.ok ? EXIT.OK : EXIT.USAGE;
}

function writeOutputs(
  caseId: string,
  caseFile: unknown,
  outDir: string | undefined,
  json: boolean,
  extra?: Record<string, unknown>,
): number {
  const cr = compileCase(caseFile);
  if (!cr.ok) {
    if (json) console.log(JSON.stringify({ ok: false, errors: cr.errors }, null, 2));
    else console.error(`✗ 编译失败:\n${fmtIssues(cr.errors ?? [])}`);
    return EXIT.USAGE;
  }
  const dest = resolve(outDir ?? `scripts/drafts/${caseId}`);
  mkdirSync(dest, { recursive: true });
  const flowPath = `${dest}/flow.yaml`;
  const reportPath = `${dest}/compile-report.md`;
  writeFileSync(flowPath, cr.yaml!, 'utf8');
  writeFileSync(reportPath, cr.report!, 'utf8');
  const asset = {
    schemaVersion: '1.0',
    id: caseId,
    state: 'compiled',
    determinismRatio: cr.determinismRatio,
    flow: 'flow.yaml',
    createdAt: new Date().toISOString(),
    verifications: [],
  };
  writeFileSync(join(dest, 'asset.json'), JSON.stringify(asset, null, 2), 'utf8');

  if (json) {
    console.log(JSON.stringify({
      ok: true,
      id: caseId,
      determinismRatio: cr.determinismRatio,
      covered: cr.maestroCoveredSteps,
      skipped: cr.skippedSteps,
      needsReview: cr.needsReview,
      flow: flowPath,
      report: reportPath,
      ...extra,
    }, null, 2));
  } else {
    console.log(`✓ 编译完成 → ${flowPath}`);
    console.log(`  determinismRatio=${cr.determinismRatio.toFixed(2)}（${cr.maestroCoveredSteps.length} 确定性 / ${cr.skippedSteps.length} 跳过）`);
    for (const n of cr.needsReview) console.log(`  ⚠ 待人工复核: ${n}`);
    console.log(`  报告 → ${reportPath}`);
  }
  return EXIT.OK;
}

export function caseCompile(file: string, outDir: string | undefined, json: boolean): number {
  const loaded = loadYaml(file);
  if (!loaded.ok) {
    if (json) console.log(JSON.stringify({ ok: false, file, error: loaded.message }, null, 2));
    else console.error(`✗ ${loaded.message}`);
    return EXIT.USAGE;
  }
  const id = (loaded.raw as { id?: string }).id ?? 'case';
  return writeOutputs(id, loaded.raw, outDir, json);
}

export function caseCompileTrace(file: string, outDir: string | undefined, json: boolean): number {
  const loaded = loadYaml(file); // trace 存为 YAML（JSON 是其子集），XML 用 | 块标量嵌入
  if (!loaded.ok) {
    if (json) console.log(JSON.stringify({ ok: false, file, error: loaded.message }, null, 2));
    else console.error(`✗ ${loaded.message}`);
    return EXIT.USAGE;
  }
  const tr = compileTrace(loaded.raw);
  if (!tr.ok) {
    if (json) console.log(JSON.stringify({ ok: false, errors: tr.errors, warnings: tr.warnings }, null, 2));
    else console.error(`✗ trace 编译失败:\n${fmtIssues(tr.errors)}`);
    return EXIT.USAGE;
  }
  const dest = resolve(outDir ?? `scripts/drafts/${tr.caseFile!.id}`);
  mkdirSync(dest, { recursive: true });
  writeFileSync(`${dest}/compiled.case.yaml`, stringify(tr.caseFile!), 'utf8');
  writeFileSync(`${dest}/trace-compile-report.md`, tr.report, 'utf8');
  return writeOutputs(tr.caseFile!.id, tr.caseFile!, outDir, json, {
    compiledCase: `${dest}/compiled.case.yaml`,
    traceReport: `${dest}/trace-compile-report.md`,
    traceWarnings: tr.warnings,
  });
}
