// 编译器（确定性子集）：把一条用例里已确定性的步骤发射成 Maestro flow YAML。
// ai 步骤被跳过并标注「需先 explore 产出轨迹、编译成确定性步骤」。
// 完整编译链（explore → trace → compile）在设备就绪后接入；本模块是其中「发射」这一环。
import type { Assertion, CaseFile, Selector, Step, WaitAfter } from './types.ts';
import { validateCase, type Issue } from './validate.ts';

export interface CompileResult {
  ok: boolean;
  errors?: Issue[];
  yaml?: string;
  determinismRatio: number;
  maestroCoveredSteps: string[];
  skippedSteps: { id: string; reason: string }[];
  needsReview: string[];
  report?: string;
}

// 值：${var} 原样保留（Maestro 运行时替换），字面量用 JSON 字符串安全引号
function val(s: string): string {
  if (/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(s)) return s;
  return JSON.stringify(s);
}

function selectorYaml(sel: Selector): { shorthand: string | null; lines: string[] } {
  const defined = (Object.keys(sel) as (keyof Selector)[]).filter((k) => sel[k] !== undefined);
  if (defined.length === 1 && defined[0] === 'text') {
    return { shorthand: val(sel.text as string), lines: [] };
  }
  const lines: string[] = [];
  if (sel.id !== undefined) lines.push(`id: ${val(sel.id)}`);
  if (sel.text !== undefined) lines.push(`text: ${val(sel.text)}`);
  if (sel.desc !== undefined) lines.push(`text: ${val(sel.desc)}  # content-desc`);
  if (sel.index !== undefined) lines.push(`index: ${sel.index}`);
  if (sel.point) lines.push(`point: "${sel.point.x},${sel.point.y}"`);
  if (sel.below !== undefined) lines.push(`below: ${val(sel.below)}`);
  if (sel.above !== undefined) lines.push(`above: ${val(sel.above)}`);
  if (sel.childOf !== undefined) lines.push(`childOf: ${val(sel.childOf)}`);
  if (sel.enabled !== undefined) lines.push(`enabled: ${sel.enabled}`);
  if (sel.checked !== undefined) lines.push(`checked: ${sel.checked}`);
  return { shorthand: null, lines };
}

function pushCommand(out: string[], key: string, sel?: Selector): void {
  if (!sel) {
    out.push(`- ${key}`);
    return;
  }
  const { shorthand, lines } = selectorYaml(sel);
  if (shorthand !== null) {
    out.push(`- ${key}: ${shorthand}`);
  } else {
    out.push(`- ${key}:`);
    for (const l of lines) out.push(`    ${l}`);
  }
}

function pushWait(out: string[], wait: WaitAfter): void {
  const { shorthand, lines } = selectorYaml(wait.target);
  const key = wait.type === 'notVisible' ? 'notVisible' : 'visible';
  out.push('- extendedWaitUntil:');
  if (shorthand !== null) {
    out.push(`    ${key}: ${shorthand}`);
  } else {
    out.push(`    ${key}:`);
    for (const l of lines) out.push(`        ${l}`);
  }
  if (wait.timeoutMs !== undefined) out.push(`    timeout: ${wait.timeoutMs}`);
}

function pushAssertion(
  out: string[],
  a: Assertion,
  stepId: string,
  needsReview: string[],
  skipped: { id: string; reason: string }[],
): void {
  switch (a.type) {
    case 'textVisible':
      out.push(`- assertVisible: ${val(a.text)}`);
      break;
    case 'textAbsent':
      out.push(`- assertNotVisible: ${val(a.text)}`);
      break;
    case 'valueEquals':
      out.push(`- assertVisible: ${val(a.value)}`);
      needsReview.push(`${stepId}: valueEquals 用 assertVisible 校验回显文本，需真机确认输入值可见`);
      break;
    case 'elementPresent': {
      pushCommand(out, 'assertVisible', { id: a.id, text: a.text, desc: a.desc, enabled: a.enabled });
      break;
    }
    case 'activityEquals':
      skipped.push({ id: stepId, reason: 'activityEquals 需 harness 级断言（adb dumpsys），Maestro flow 无法表达' });
      break;
  }
}

function buildReport(doc: CaseFile, opts: {
  ratio: number;
  covered: string[];
  skipped: { id: string; reason: string }[];
  needsReview: string[];
  fresh: boolean;
  runtimeVars: string[];
}): string {
  const lines: string[] = [];
  lines.push(`# 编译报告 — ${doc.id}`);
  lines.push('');
  lines.push(`- 用例：${doc.id} ${doc.title}`);
  lines.push(`- 目标 app：\`${doc.app}\``);
  lines.push(`- determinismRatio：**${opts.ratio.toFixed(2)}**（${opts.covered.length} 个确定性步骤 / ${doc.steps.length} 个总步骤）`);
  lines.push(`- 前置状态：app.state = ${opts.fresh ? 'fresh → 已发射 launchApp clearState: true' : 'keep → 已发射 launchApp'}`);
  lines.push('');
  lines.push('## Maestro 覆盖');
  if (opts.covered.length) {
    for (const id of opts.covered) lines.push(`- 已发射：${id}`);
  } else {
    lines.push('- （无）');
  }
  if (opts.skipped.length) {
    lines.push('');
    lines.push('## 未发射（需后续处理）');
    for (const s of opts.skipped) lines.push(`- \`${s.id}\`：${s.reason}`);
  }
  if (opts.needsReview.length) {
    lines.push('');
    lines.push('## 需人工复核');
    for (const n of opts.needsReview) lines.push(`- ${n}`);
  }
  if (opts.runtimeVars.length) {
    lines.push('');
    lines.push('## 运行时需提供的变量（环境变量）');
    for (const v of opts.runtimeVars) lines.push(`- ${v}`);
  }
  lines.push('');
  lines.push('> 说明：本报告由 case compile 生成；完整流程（explore → trace → compile）接入后，ai 步骤会先被编译成确定性步骤再发射。');
  return lines.join('\n') + '\n';
}

export function compileCase(raw: unknown): CompileResult {
  const vr = validateCase(raw);
  if (!vr.ok) {
    return { ok: false, errors: vr.errors, determinismRatio: 0, maestroCoveredSteps: [], skippedSteps: [], needsReview: [] };
  }
  const doc = raw as CaseFile;

  const header = [`appId: ${doc.app}`, '---'];
  const body: string[] = [];
  const needsReview: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const covered: string[] = [];
  let deterministic = 0;

  const fresh = doc.preconditions?.app?.state === 'fresh';
  if (fresh) {
    body.push('- launchApp:');
    body.push('    clearState: true');
  } else {
    body.push('- launchApp');
  }

  const runtimeVars = Object.keys(doc.variables ?? {});

  for (const s of doc.steps) {
    if ('ai' in s) {
      skipped.push({ id: s.id, reason: 'ai 步骤需先 explore 产出轨迹、编译成确定性步骤后才能进 flow' });
      continue;
    }
    deterministic += 1;
    covered.push(s.id);
    switch (s.action) {
      case 'tap':
        pushCommand(body, 'tapOn', s.target);
        break;
      case 'fill':
        pushCommand(body, 'tapOn', s.target);
        body.push(`- inputText: ${val(s.value)}`);
        break;
      case 'swipe':
        body.push('- swipe:');
        body.push(`    direction: ${s.direction.toUpperCase()}`);
        break;
      case 'back':
        body.push('- back');
        break;
      case 'pressKey':
        body.push(`- pressKey: ${val(s.key)}`);
        break;
      case 'assert':
        pushAssertion(body, s.assertion, s.id, needsReview, skipped);
        break;
    }
    // 写操作无 waitAfter/expect 时自动补「目标可见」断言，并要求人工确认
    if ((s.action === 'tap' || s.action === 'fill') && !s.waitAfter && (!s.expect || s.expect.length === 0)) {
      pushCommand(body, 'assertVisible', s.target);
      needsReview.push(`${s.id}: 无 waitAfter/expect，已自动补 assertVisible(target)，请人工确认这是有意义的断言`);
    }
    if (s.waitAfter) pushWait(body, s.waitAfter);
    for (const a of s.expect ?? []) pushAssertion(body, a, s.id, needsReview, skipped);
  }

  const total = doc.steps.length;
  const ratio = total === 0 ? 0 : deterministic / total;
  const yaml = [...header, ...body].join('\n') + '\n';
  const report = buildReport(doc, { ratio, covered, skipped, needsReview, fresh, runtimeVars });

  return { ok: true, yaml, determinismRatio: ratio, maestroCoveredSteps: covered, skippedSteps: skipped, needsReview, report };
}
