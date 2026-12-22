// 用例静态校验（case lint）。
// 硬性规则：无坐标、无 sleep（schema 层直接不允许未知字段）、断言齐全、变量声明齐全。
import { validPeriod, fieldFormat } from './fields.ts';
import { isPage } from './routes.ts';
import { navigationError, waitAction } from './navigation.ts';
import type { Assertion, CaseFile, Selector, Step } from './types.ts';

export interface Issue {
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export interface ValidateResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
}

const ID_RE = /^[A-Z][A-Z0-9-]{2,63}$/;
const STEP_ID_RE = /^[a-z][a-z0-9-]{0,63}$/;

const STEP_ALLOWED: Record<string, string[]> = {
  tap: ['id', 'action', 'target', 'waitAfter', 'expect', 'exemptPoint'],
  fill: ['id', 'action', 'target', 'value', 'waitAfter', 'expect', 'exemptPoint'],
  swipe: ['id', 'action', 'direction', 'waitAfter', 'expect', 'exemptPoint'],
  back: ['id', 'action', 'waitAfter', 'expect', 'exemptPoint'],
  pressKey: ['id', 'action', 'key', 'waitAfter', 'expect', 'exemptPoint'],
  assert: ['id', 'action', 'assertion'],
  ai: ['id', 'ai', 'actions', 'toPage', 'expect', 'waitAfter', 'exemptPoint'],
};

const ASSERTION_KEYS: Record<string, string[]> = {
  transactionPeriod: ['type','text'],
  sitCheck: ['type', 'text'],
  manualCheck: ['type', 'text'],
  documentBody: ['type', 'text'],
  rowsStartWith: ['type', 'className', 'contains', 'prefix'],
  fieldFormat: ['type', 'text', 'format'],
  textVisible: ['type', 'text'],
  textContains: ['type', 'text'],
  textAbsent: ['type', 'text'],
  valueEquals: ['type', 'value'],
  elementPresent: ['type', 'id', 'text', 'desc', 'enabled'],
  activityEquals: ['type', 'activity'],
};

function refs(s: string): string[] {
  const out: string[] = [];
  const re = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1]);
  return out;
}

function checkRefs(value: string, declared: Set<string>, errors: Issue[], path: string): void {
  for (const r of refs(value)) {
    if (!declared.has(r)) {
      errors.push({ severity: 'error', path, message: `引用了未声明的变量 \${${r}}` });
    }
  }
}

function hasLocator(sel: Selector | undefined): boolean {
  return !!sel && !!(sel.id || sel.text || sel.desc || sel.point || sel.below || sel.above || sel.childOf);
}

function checkSelectorRefs(sel: Selector, declared: Set<string>, errors: Issue[], path: string): void {
  for (const k of ['id', 'text', 'desc', 'below', 'above', 'childOf'] as const) {
    const v = sel[k];
    if (typeof v === 'string') checkRefs(v, declared, errors, `${path}.${k}`);
  }
}

function checkSelector(
  sel: Selector | undefined,
  base: string,
  step: Step,
  errors: Issue[],
  warnings: Issue[],
  declared: Set<string>,
): void {
  if (!sel || typeof sel !== 'object') {
    errors.push({ severity: 'error', path: `${base}.target`, message: '必须提供 target 定位器' });
    return;
  }
  if (!hasLocator(sel)) {
    errors.push({ severity: 'error', path: `${base}.target`, message: 'target 至少含 id/text/desc/point/below/above/childOf 之一' });
    return;
  }
  if (sel.point) {
    if (!step.exemptPoint) {
      errors.push({ severity: 'error', path: `${base}.target.point`, message: '坐标定位被 lint 拒绝；确需使用请加 exemptPoint: true 并人工复核' });
    } else {
      warnings.push({ severity: 'warning', path: `${base}.target.point`, message: '使用了坐标定位（已豁免），promote 前必须人工复核' });
    }
  }
  checkSelectorRefs(sel, declared, errors, `${base}.target`);
}

function checkAssertion(a: Assertion | undefined, base: string, declared: Set<string>, errors: Issue[]): void {
  if (!a || typeof a !== 'object' || typeof a.type !== 'string') {
    errors.push({ severity: 'error', path: base, message: '断言必须含 type' });
    return;
  }
  const keys = ASSERTION_KEYS[a.type];
  if (!Array.isArray(keys)) {
    errors.push({ severity: 'error', path: base, message: `未知断言类型 "${a.type}"` });
    return;
  }
  for (const k of Object.keys(a)) {
    if (!keys.includes(k)) {
      errors.push({ severity: 'error', path: `${base}.${k}`, message: `断言 ${a.type} 不允许字段 "${k}"` });
    }
  }
  if (a.type === 'textVisible' || a.type === 'textAbsent' || a.type === 'textContains') {
    if (typeof a.text !== 'string' || a.text === '') {
      errors.push({ severity: 'error', path: `${base}.text`, message: '需提供非空 text' });
    } else {
      checkRefs(a.text, declared, errors, `${base}.text`);
    }
  }
  if (a.type === 'transactionPeriod' && !validPeriod(a.text)) {
    errors.push({ severity:'error', path:base, message:'无效的交易年月、区间或快捷项' });
  }
  if ((a.type === 'sitCheck' || a.type === 'manualCheck' || a.type === 'documentBody') && (typeof a.text !== 'string' || !a.text.trim())) {
    errors.push({ severity:'error', path:base, message:'需提供人工核对条件或文档标题' });
  }
  if (a.type === 'rowsStartWith' && [a.className, a.contains, a.prefix].some(s => typeof s !== 'string' || !s.trim())) {
    errors.push({ severity:'error', path:base, message:'列表校验需要控件类名、筛选文本和预期前缀' });
  }
  if (a.type === 'fieldFormat' && (typeof a.text !== 'string' || !a.text.trim() || !fieldFormat(a.format))) {
    errors.push({ severity: 'error', path: base, message: '字段名不能为空，需使用已登记的校验类型' });
  }
  if (a.type === 'valueEquals') {
    if (typeof a.value !== 'string' || a.value === '') {
      errors.push({ severity: 'error', path: `${base}.value`, message: '需提供非空 value' });
    } else {
      checkRefs(a.value, declared, errors, `${base}.value`);
    }
  }
  if (a.type === 'elementPresent') {
    if (!a.id && !a.text && !a.desc) {
      errors.push({ severity: 'error', path: base, message: 'elementPresent 需 id/text/desc 之一' });
    }
  }
  if (a.type === 'activityEquals') {
    if (typeof a.activity !== 'string' || a.activity === '') {
      errors.push({ severity: 'error', path: `${base}.activity`, message: '需提供非空 activity' });
    }
  }
}

export function validateCase(raw: unknown): ValidateResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: [{ severity: 'error', path: '$', message: '用例根节点必须是对象' }], warnings: [] };
  }
  const doc = raw as CaseFile;

  if (doc.schemaVersion !== '1.0') {
    errors.push({ severity: 'error', path: 'schemaVersion', message: 'schemaVersion 必须为 "1.0"' });
  }
  if (typeof doc.id !== 'string' || !ID_RE.test(doc.id)) {
    errors.push({ severity: 'error', path: 'id', message: `id 必须匹配 ${ID_RE}` });
  }
  if (typeof doc.title !== 'string' || doc.title.trim() === '') {
    errors.push({ severity: 'error', path: 'title', message: 'title 不能为空' });
  }
  if (typeof doc.app !== 'string' || doc.app.trim() === '') {
    errors.push({ severity: 'error', path: 'app', message: 'app（包名）不能为空' });
  }

  const declared = new Set<string>(Object.keys(doc.variables ?? {}));
  for (const [name, v] of Object.entries(doc.variables ?? {})) {
    const vd = v as VariableDefLike;
    if (!vd || typeof vd !== 'object' || !('type' in vd)) {
      errors.push({ severity: 'error', path: `variables.${name}`, message: '变量必须含 type' });
    } else if (!['string', 'integer', 'boolean'].includes(vd.type ?? '')) {
      errors.push({ severity: 'error', path: `variables.${name}.type`, message: 'type 必须为 string|integer|boolean' });
    }
  }

  if (!Array.isArray(doc.steps) || doc.steps.length === 0) {
    errors.push({ severity: 'error', path: 'steps', message: 'steps 不能为空数组' });
    return { ok: false, errors, warnings };
  }

  if (doc.preconditions?.startPage !== undefined && !isPage(doc.preconditions.startPage)) {
    errors.push({severity:'error', path:'preconditions.startPage', message:'起始页名称无效'});
  }
  const req = doc.preconditions?.requirements;
  if (req !== undefined && (!Array.isArray(req) || !req.length || req.some(s => typeof s !== 'string' || !s.trim()))) {
    errors.push({severity:'error', path:'preconditions.requirements', message:'前提须为非空文本列表'});
  }
  const seenIds = new Set<string>();
  doc.steps.forEach((s: Step, i: number) => {
    const base = `steps[${i}]`;
    if (!s || typeof s !== 'object') {
      errors.push({ severity: 'error', path: base, message: '步骤必须是对象' });
      return;
    }
    const isAi = 'ai' in s;
    const isAction = 'action' in s;
    if (isAi === isAction) {
      errors.push({ severity: 'error', path: base, message: '步骤必须恰好含 action（确定性）或 ai（语义）之一' });
      return;
    }
    const kind = isAi ? 'ai' : (s as { action: string }).action;
    if (!Array.isArray(STEP_ALLOWED[kind])) {
      errors.push({ severity: 'error', path: base, message: `未知 action: ${kind}` });
      return;
    }

    if (typeof s.id !== 'string' || !STEP_ID_RE.test(s.id)) {
      errors.push({ severity: 'error', path: `${base}.id`, message: `步骤 id 必须匹配 ${STEP_ID_RE}` });
    } else if (seenIds.has(s.id)) {
      errors.push({ severity: 'error', path: `${base}.id`, message: `步骤 id 重复: ${s.id}` });
    } else {
      seenIds.add(s.id);
    }

    for (const k of Object.keys(s)) {
      if (!STEP_ALLOWED[kind].includes(k)) {
        errors.push({ severity: 'error', path: `${base}.${k}`, message: `不允许的字段 "${k}"（${kind} 步骤）` });
      }
    }

    if (s.expect !== undefined && !Array.isArray(s.expect)) {
      errors.push({ severity: 'error', path: `${base}.expect`, message: 'expect 必须是数组' });
      return;
    }
    if (s.waitAfter !== undefined && (!s.waitAfter || !['visible','notVisible'].includes(s.waitAfter.type)
      || navigationError([waitAction(s.waitAfter)]))) {
      errors.push({ severity: 'error', path: `${base}.waitAfter`, message: 'waitAfter 类型、定位或超时无效' });
      return;
    }
    if (isAi) {
      if (s.toPage !== undefined && (!isPage(s.toPage) || s.actions !== undefined || !doc.preconditions?.startPage)) {
        errors.push({severity:'error', path:base + '.toPage', message:'需要有效起始页和目标页，不能混用 actions'});
      }
      if (s.actions !== undefined) {
        const message = navigationError(s.actions);
        if (message) errors.push({ severity: 'error', path: `${base}.actions`, message });
      }
      const ai = (s as { ai?: string | string[] }).ai;
      const list = Array.isArray(ai) ? ai : [ai];
      if (list.length === 0 || list.some((x) => typeof x !== 'string' || x.trim() === '')) {
        errors.push({ severity: 'error', path: `${base}.ai`, message: 'ai 步骤的描述不能为空（可为字符串或非空字符串数组）' });
      }
      if (!s.expect || s.expect.length === 0) {
        warnings.push({ severity: 'warning', path: base, message: 'ai 步骤建议写 expect（否则无法固化断言）' });
      }
      (s.expect ?? []).forEach((a, j) => checkAssertion(a, `${base}.expect[${j}]`, declared, errors));
      if (s.waitAfter) checkSelectorRefs(s.waitAfter.target, declared, errors, `${base}.waitAfter.target`);
      return;
    }

    switch (kind) {
      case 'tap': {
        const step = s as Extract<Step, { action: 'tap' }>;
        checkSelector(step.target, base, s, errors, warnings, declared);
        break;
      }
      case 'fill': {
        const step = s as Extract<Step, { action: 'fill' }>;
        checkSelector(step.target, base, s, errors, warnings, declared);
        if (typeof step.value !== 'string' || step.value === '') {
          errors.push({ severity: 'error', path: `${base}.value`, message: 'fill 必须有非空 value' });
        } else {
          checkRefs(step.value, declared, errors, `${base}.value`);
        }
        if (!s.expect || s.expect.length === 0) {
          warnings.push({ severity: 'warning', path: base, message: 'fill 建议写 expect（输入后回读校验）' });
        }
        break;
      }
      case 'swipe': {
        const step = s as Extract<Step, { action: 'swipe' }>;
        if (!['up', 'down', 'left', 'right'].includes(step.direction)) {
          errors.push({ severity: 'error', path: `${base}.direction`, message: 'direction 必须为 up|down|left|right' });
        }
        break;
      }
      case 'pressKey': {
        const step = s as Extract<Step, { action: 'pressKey' }>;
        if (typeof step.key !== 'string' || step.key === '') {
          errors.push({ severity: 'error', path: `${base}.key`, message: 'pressKey 必须有非空 key' });
        }
        break;
      }
      case 'assert': {
        const step = s as Extract<Step, { action: 'assert' }>;
        checkAssertion(step.assertion, `${base}.assertion`, declared, errors);
        break;
      }
      case 'back':
        break;
      default:
        break;
    }
    (s.expect ?? []).forEach((a, j) => checkAssertion(a, `${base}.expect[${j}]`, declared, errors));
    if (s.waitAfter) checkSelectorRefs(s.waitAfter.target, declared, errors, `${base}.waitAfter.target`);
  });

  return { ok: errors.length === 0, errors, warnings };
}

type VariableDefLike = { type?: string };
