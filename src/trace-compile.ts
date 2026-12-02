// 轨迹 → 确定性用例（四道工序的核心）。
// 输入：explore 产出的 trace；输出：纯确定性 steps 的 CaseFile（可直接喂给 maestro 发射器）。
// 四道工序：
//   1) 定位器提纯：把 tap 坐标 + before 层级，反查成 resource-id / content-desc / text（丢弃坐标）
//   2) 断言固化：input 补 valueEquals；tap 从 before/after 层级 diff 反推新增语义节点
//   3) 环境契约：把 trace.device + fresh 前置固化成 preconditions
//   4) 反脆弱化：当前阶段为「输入值变量化」留警告（尚未自动抽取变量）
import { readFileSync } from 'node:fs';
import type { Assertion, CaseFile, Selector, Step, WaitAfter } from './types.ts';
import type { TraceFile, TraceSnapshot, TraceStep, TraceWaitAfter } from './trace.ts';
import { parseXml, parseBounds, type Bounds, type XmlNode } from './xml.ts';
import { validateCase, type Issue } from './validate.ts';

// 层级可内联，也可存文件（真实 explore 存文件，避免 trace 文件过大）
function resolveHierarchy(s: TraceSnapshot | undefined): string | undefined {
  if (!s) return undefined;
  if (s.hierarchy) return s.hierarchy;
  if (s.hierarchyFile) {
    try {
      return readFileSync(s.hierarchyFile, 'utf8');
    } catch {
      return undefined;
    }
  }
  return undefined;
}

interface FNode {
  node: XmlNode;
  bounds: Bounds | null;
  parent: FNode | null;
}

function flatten(root: XmlNode): FNode[] {
  const out: FNode[] = [];
  const walk = (n: XmlNode, parent: FNode | null): void => {
    const f: FNode = { node: n, bounds: parseBounds(n.attrs), parent };
    out.push(f);
    for (const c of n.children) walk(c, f);
  };
  for (const c of root.children) walk(c, null);
  return out;
}

// 工序一：定位器提纯。在层级里找「包含 (x,y) 的最深节点」，从它往上取第一个稳定锚点。
// 优先级：resource-id > content-desc > text。
function locatorForPoint(
  hierarchy: string | undefined,
  x: number | undefined,
  y: number | undefined,
): { selector: Selector; source: 'resource-id' | 'content-desc' | 'text' } | null {
  if (!hierarchy || x === undefined || y === undefined) return null;
  const root = parseXml(hierarchy);
  if (!root) return null;
  const flat = flatten(root);
  // 统计 resource-id 出现次数：被多个节点共享的 id（如 android:id/title）是歧义定位器，必须跳过。
  // 这是真机实测暴露的问题——Settings 列表项全部共享 android:id/title，若直接用 id 必然点错行。
  const idCount = new Map<string, number>();
  for (const f of flat) {
    const id = f.node.attrs['resource-id'];
    if (id) idCount.set(id, (idCount.get(id) ?? 0) + 1);
  }
  const containing = flat.filter(
    (f) => f.bounds && f.bounds[0] <= x && x <= f.bounds[2] && f.bounds[1] <= y && y <= f.bounds[3],
  );
  if (containing.length === 0) return null;
  const deepest = containing[containing.length - 1]; // 前序遍历里最后一个包含该点的即最深节点
  let cur: FNode | null = deepest;
  while (cur) {
    const a = cur.node.attrs;
    const id = a['resource-id'];
    if (id && (idCount.get(id) ?? 0) === 1) return { selector: { id }, source: 'resource-id' };
    if (a['content-desc']) return { selector: { desc: a['content-desc'] }, source: 'content-desc' };
    if (a.text && a.text.trim()) return { selector: { text: a.text }, source: 'text' };
    cur = cur.parent;
  }
  return null;
}

// 工序二：层级 diff 反推新增语义节点（id 优先，其次 desc/text），用于 tap 的隐式断言。
function newAnchors(beforeHierarchy: string | undefined, afterHierarchy: string | undefined): Assertion[] {
  if (!beforeHierarchy || !afterHierarchy) return [];
  const before = parseXml(beforeHierarchy);
  const after = parseXml(afterHierarchy);
  if (!before || !after) return [];
  // diff 键包含 class：同一段文字出现在不同控件（输入框 → 列表项）应算"新出现"，
  // 否则"保存后联系人出现在列表"这类断言会被误吞。
  const keyOf = (a: Record<string, string>, kind: 't' | 'd'): string =>
    `k:${kind}|${a.class ?? ''}|${kind === 't' ? a.text : a['content-desc']}`;
  const seen = new Set<string>();
  for (const f of flatten(before)) {
    const a = f.node.attrs;
    if (a['resource-id']) seen.add('id:' + a['resource-id']);
    if (a['content-desc']) seen.add(keyOf(a, 'd'));
    if (a.text) seen.add(keyOf(a, 't'));
  }
  // 第一优先：text 锚点（页面内容，最能证明"到了正确页面"）
  const textAnchors: Assertion[] = [];
  for (const f of flatten(after)) {
    const a = f.node.attrs;
    if (a.text && a.text.trim()) {
      const k = keyOf(a, 't');
      if (!seen.has(k)) {
        seen.add(k);
        textAnchors.push({ type: 'textVisible', text: a.text });
      }
    }
    if (textAnchors.length >= 2) break;
  }
  if (textAnchors.length > 0) return textAnchors;

  // 第二优先：content-desc 锚点（图标/动作），排除通用 chrome 标签
  const CHROME = new Set(['Navigate up', 'Back', 'More options', 'Search', 'Close', 'Menu', 'Settings', 'Done', 'Add', 'Open navigation menu']);
  const descAnchors: Assertion[] = [];
  for (const f of flatten(after)) {
    const d = f.node.attrs['content-desc'];
    if (d && !CHROME.has(d)) {
      const k = keyOf(f.node.attrs, 'd');
      if (!seen.has(k)) {
        seen.add(k);
        descAnchors.push({ type: 'textVisible', text: d });
      }
    }
    if (descAnchors.length >= 2) break;
  }
  if (descAnchors.length > 0) return descAnchors;
  const structural: Assertion[] = [];
  for (const f of flatten(after)) {
    const id = f.node.attrs['resource-id'];
    if (id && !seen.has('id:' + id)) {
      seen.add('id:' + id);
      structural.push({ type: 'elementPresent', id });
      if (structural.length >= 2) break;
    }
  }
  return structural;
}

function toWaitAfter(wa: TraceWaitAfter | undefined): WaitAfter | undefined {
  if (!wa || !wa.type) return undefined;
  const target: Selector = wa.selector ?? (wa.text ? { text: wa.text } : {});
  return { type: wa.type, target, timeoutMs: wa.timeoutMs };
}

export interface TraceCompileResult {
  ok: boolean;
  errors: Issue[];
  warnings: string[];
  caseFile?: CaseFile;
  report: string;
}

export function compileTrace(raw: unknown): TraceCompileResult {
  const errors: Issue[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: [{ severity: 'error', path: '$', message: 'trace 根节点必须是对象' }], warnings: [], report: '' };
  }
  const tf = raw as TraceFile;
  if (typeof tf.app !== 'string' || !tf.app.trim()) {
    errors.push({ severity: 'error', path: 'app', message: 'trace 缺少 app（包名）' });
  }
  if (typeof tf.caseId !== 'string' || !tf.caseId.trim()) {
    errors.push({ severity: 'error', path: 'caseId', message: 'trace 缺少 caseId' });
  }
  if (!Array.isArray(tf.steps) || tf.steps.length === 0) {
    errors.push({ severity: 'error', path: 'steps', message: 'trace 的 steps 不能为空' });
  }
  if (errors.length) return { ok: false, errors, warnings, report: '' };

  const steps: Step[] = [];
  tf.steps.forEach((ts: TraceStep, i: number) => {
    const base = `steps[${i}] (${ts.id})`;
    switch (ts.kind) {
      case 'tap': {
        const loc = locatorForPoint(resolveHierarchy(ts.before), ts.action.x, ts.action.y);
        if (!loc) {
          warnings.push(`${base}: tap 坐标未命中任何带 id/desc/text 的节点，已跳过，需人工补定位器`);
          notes.push(`- \`${ts.id}\`：⚠ 跳过（无法从层级提取定位器）`);
          return;
        }
        const step: Step = { id: ts.id, action: 'tap', target: loc.selector };
        const assertions = ts.expect && ts.expect.length ? ts.expect : newAnchors(resolveHierarchy(ts.before), resolveHierarchy(ts.after));
        if (assertions.length) step.expect = assertions;
        if (ts.waitAfter) step.waitAfter = toWaitAfter(ts.waitAfter);
        steps.push(step);
        notes.push(
          `- \`${ts.id}\`：tap → ${loc.source} = \`${loc.selector.id ?? loc.selector.desc ?? loc.selector.text}\`${assertions.length ? '，断言 ' + assertions.map((a) => a.type).join('/') : ''}`,
        );
        break;
      }
      case 'input': {
        const loc = locatorForPoint(resolveHierarchy(ts.before), ts.action.x, ts.action.y);
        if (!loc) {
          warnings.push(`${base}: input 坐标未命中输入框节点，已跳过，需人工补定位器`);
          notes.push(`- \`${ts.id}\`：⚠ 跳过（无法定位输入框）`);
          return;
        }
        const value = ts.action.text ?? '';
        const step: Step = { id: ts.id, action: 'fill', target: loc.selector, value, expect: [{ type: 'valueEquals', value }] };
        if (ts.waitAfter) step.waitAfter = toWaitAfter(ts.waitAfter);
        steps.push(step);
        notes.push(`- \`${ts.id}\`：input → ${loc.source} = \`${loc.selector.id ?? loc.selector.desc ?? loc.selector.text}\`，值 = \`${value}\`（建议后续变量化）`);
        break;
      }
      case 'swipe': {
        const dir = (['up', 'down', 'left', 'right'] as const).includes(ts.action.direction as never)
          ? (ts.action.direction as 'up' | 'down' | 'left' | 'right')
          : 'up';
        steps.push({ id: ts.id, action: 'swipe', direction: dir });
        notes.push(`- \`${ts.id}\`：swipe ${dir}`);
        break;
      }
      case 'back':
        steps.push({ id: ts.id, action: 'back' });
        notes.push(`- \`${ts.id}\`：back`);
        break;
      case 'pressKey':
        steps.push({ id: ts.id, action: 'pressKey', key: ts.action.key ?? 'ENTER' });
        notes.push(`- \`${ts.id}\`：pressKey ${ts.action.key ?? 'ENTER'}`);
        break;
      default:
        warnings.push(`${base}: 未知 kind "${(ts as { kind: string }).kind}"，已跳过`);
    }
  });

  if (steps.length === 0) {
    errors.push({ severity: 'error', path: 'steps', message: '没有能编译成确定性步骤的步骤' });
    return { ok: false, errors, warnings, report: '' };
  }

  const caseFile: CaseFile = {
    schemaVersion: '1.0',
    id: tf.caseId,
    title: tf.title || tf.caseId,
    app: tf.app,
    preconditions: { device: tf.device ?? {}, app: { state: 'fresh' } },
    steps,
  };

  const vr = validateCase(caseFile);
  const report = buildReport(tf, notes, warnings);
  if (!vr.ok) {
    return { ok: false, errors: vr.errors, warnings, report };
  }
  return { ok: true, errors: [], warnings, caseFile, report };
}

function buildReport(tf: TraceFile, notes: string[], warnings: string[]): string {
  const lines: string[] = [];
  lines.push(`# trace 编译报告 — ${tf.caseId}`);
  lines.push('');
  lines.push(`- 用例：${tf.caseId} ${tf.title ?? ''}`.trimEnd());
  lines.push(`- 目标 app：\`${tf.app}\``);
  lines.push(`- 设备：${Object.entries(tf.device ?? {}).map(([k, v]) => `${k}=${v}`).join(' ') || '（未记录）'}`);
  lines.push(`- 前置：app.state = fresh（回放必须新会话）`);
  lines.push('');
  lines.push('## 编译决策');
  lines.push(...notes);
  if (warnings.length) {
    lines.push('');
    lines.push('## 警告 / 待人工');
    lines.push(...warnings.map((w) => `- ${w}`));
  }
  lines.push('');
  lines.push('> 由 trace-compile 生成：坐标已丢弃，只保留语义锚点；断言由显式 expect 或层级 diff 固化。');
  return lines.join('\n') + '\n';
}
