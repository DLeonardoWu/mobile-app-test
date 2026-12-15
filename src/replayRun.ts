// 快速回放执行器：拿资产库的锚点直接重放，不做 VLM 看图。
// 设计原则（用户 2026-12-10 定）：探索可以慢（agent 看图思考），回放必须快。
//   - 步骤级断言：每步点完/输入完立刻核对，不再等末屏（旧实现会把 6 条不同页面的断言堆到最后，必然假红）
//   - 输入是一等公民：text / secure（坐标盲点）/ keypad；没有绑定就 blocked，绝不「点一下就过」
//   - 步间不用固定 sleep，改成「轮询下一步锚点是否出现」；活动页没变就少 dump 几次
//   - 失败必须留证据：截图 + 层级 + 步骤级 run；锚点失效额外写 heal-proposal.json
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkField, checkPeriod } from './fields.ts';
import { deviceSnapshot, deviceScreenshot, deviceLogcat, adbCmd } from './device.ts';
import { parseXml, parseBounds, type XmlNode } from './xml.ts';
import { tap, typeTextSlow, sleep } from './executor.ts';
import { planReplay, type ReplayStepPlan } from './replay.ts';
import { applyStepOutcomes, type Anchor, type Assertion, type StepOutcome } from './assetlib.ts';
import { deviceScreen, ensureNativeIme, blindTap, loadKb } from './kb.ts';
import { checkReplay } from './preflight.ts';
import { addStep, finishRun, loadRun, runDir, startRun } from './record.ts';
import { followPath, identify, loadRoutes, optionalRoutes, mismatch, type Routes } from './routes.ts';
import { navigate, waitAction, type ActionResult } from './navigation.ts';
import { runCmd } from './util.ts';

export interface AssertionResult {
  fact: string;
  value: string;
  ok: boolean;
}

export interface StepResult {
  seq: number;
  intent: string;
  ok: boolean;
  blocked?: boolean;
  action: string;
  operations?: ActionResult[];
  ms: number;
  message?: string;
  anchor?: string;
  assertions?: AssertionResult[];
}

export interface RunResult {
  failureKind?: 'preflight' | 'environment' | 'device' | 'navigation' | 'assertion' | 'input' | 'execution';
  ok: boolean;
  blocked?: boolean;
  flowId: string;
  totalMs: number;
  steps: StepResult[];
  assertions: AssertionResult[];
  message?: string;
  runId?: string;
  sediment?: { hits: number; misses: number };
  healProposal?: string;
}

export interface RunOptions {
  batchId?: string;
  onStep?: (runId: string, index: number, intent: string) => void;
  /** 仅重试尚未发送任何操作时的空前台读数。 */
  focusRetries?: number;
  onRetry?: (retry: number) => void;
  stepTimeoutMs?: number;
  assertionTimeoutMs?: number;
  skipUnanchored?: boolean;
  /** 把命中/失效写回资产库，默认 true。 */
  sediment?: boolean;
  /** 失败时留截图/层级/run 目录，默认 true。 */
  evidence?: boolean;
  /** 仅显式启用时附加本机设备日志。 */
  logcat?: boolean;
  /** 关闭失败时的设备取证，保留结构化报告。 */
  capture?: boolean;
  /** 有输入动作时整条流程在预检阶段阻塞。 */
  noInput?: boolean;
}

interface Flat {
  node: XmlNode;
  bounds: [number, number, number, number];
}

function walk(node: XmlNode, out: Flat[]): void {
  const b = parseBounds(node.attrs ?? {});
  if (b && b[2] > b[0] && b[3] > b[1] && node.attrs?.['visible-to-user'] !== 'false') {
    out.push({ node, bounds: b });
  }
  for (const c of node.children ?? []) walk(c, out);
}

function flatAll(xml: string): Flat[] {
  const root = parseXml(xml);
  if (!root) return [];
  const out: Flat[] = [];
  walk(root, out);
  return out;
}

function norm(s: string | undefined): string {
  return (s ?? '').replace(/\s+/g, '').trim();
}

// 文本比较前统一去空白：WebView 里「退出登录」实际是 " 退出登录 "。
function matchesAnchor(f: Flat, a: Anchor): boolean {
  const at = f.node.attrs ?? {};
  switch (a.kind) {
    case 'resource-id':
      return at['resource-id'] === a.value;
    case 'text':
      return norm(at.text) === norm(a.value);
    case 'desc':
      return norm(at['content-desc']) === norm(a.value);
    default:
      return false;
  }
}

// 部分系统在组件后附加 type=1 等字段，另一些显示器可能先输出 null。
export function parseFocus(output: string): string {
  return output.match(/mCurrentFocus=Window\{[^}\r\n]*?\s([\w.]+\/[\w.$]+)(?=[\s}])/)?.[1] ?? '';
}

function currentActivity(serial: string): string {
  const r = runCmd(adbCmd(), ['-s', serial, 'shell', 'dumpsys', 'window']);
  return r.ok ? parseFocus(r.stdout) : '';
}

/** 一屏的读取缓存：同一步里多条断言共用一次 dump。 */
interface ScreenCtx {
  serial: string;
  snapshot(force?: boolean): string | null;
  nodes(force?: boolean): Flat[];
  activity(force?: boolean): string;
  invalidate(): void;
}

function createCtx(serial: string): ScreenCtx {
  let xml: string | null | undefined;
  let act: string | undefined;
  let flats: Flat[] | undefined;

  const snapshot = (force = false): string | null => {
    if (xml === undefined || force) {
      const snap = deviceSnapshot(serial);
      xml = snap.ok && snap.hierarchy ? snap.hierarchy : null;
    }
    return xml;
  };
  const nodes = (force = false): Flat[] => {
    if (flats === undefined || force) {
      const x = snapshot(force);
      flats = x ? flatAll(x) : [];
    }
    return flats;
  };
  const activity = (force = false): string => {
    if (act === undefined || force) act = currentActivity(serial);
    return act ?? '';
  };
  const invalidate = (): void => {
    xml = undefined;
    flats = undefined;
    act = undefined;
  };
  return { serial, snapshot, nodes, activity, invalidate };
}

export function inspectPage(app: string, serial: string) {
  return identify(createCtx(serial), app, loadRoutes(app));
}

function textNodes(ctx: ScreenCtx): { text: string; attrs: Record<string, string> }[] {
  return ctx.nodes().map((f) => ({ text: f.node.attrs?.text ?? '', attrs: f.node.attrs ?? {} }));
}

function sameActivity(actual: string, expected: string): boolean {
  if (!actual || !expected) return false;
  const expand = (s: string) => {
    const [pkg, name] = s.split('/');
    return !name ? pkg : name.startsWith('.') ? pkg + name : name;
  };
  if (expected.includes('/')) return actual.split('/')[0] === expected.split('/')[0] && expand(actual) === expand(expected);
  return expected.includes('.') ? expand(actual) === expected : expand(actual).split('.').pop() === expected;
}

// 目录、重复标题、空网页容器都不能证明协议正文已加载。
export function readableDocument(texts: string[], title: string): boolean {
  const heading = norm(title);
  const lines = new Set(texts.map(norm).filter(Boolean));
  if (!heading || ![...lines].some(t => t.includes(heading))) return false;
  const body = [...lines].filter(t => t !== heading && t.length >= 12).join('').replaceAll(heading, '');
  return body.length >= 80 && /[。！？]/.test(body);
}

function evalFact(ctx: ScreenCtx, a: Assertion): boolean {
  const want = a.value ?? '';
  switch (a.fact) {
    case 'activity_equals':
      return sameActivity(ctx.activity(), want);
    case 'transaction_period': return checkPeriod(textNodes(ctx).filter(n => n.attrs.class === 'android.widget.Button').map(n => n.text), want);
    case 'document_body': return readableDocument(textNodes(ctx).map(n => n.text), want);
    case 'rows_start_with': {
      const rows = textNodes(ctx).filter(n => n.attrs.class === a.className && norm(n.text).includes(norm(a.contains)));
      return rows.length > 0 && rows.every(n => norm(n.text).startsWith(norm(want)));
    }
    case 'field_format': return !!a.format && checkField(textNodes(ctx).map(n => n.text), want, a.format);
    case 'text_visible':
      return !!norm(want) && textNodes(ctx).some(n => norm(n.text) === norm(want));
    case 'text_contains':
      return want !== '' && textNodes(ctx).some((n) => norm(n.text).includes(norm(want)));
    case 'text_absent': {
      if (!ctx.nodes().length) return false; // 读不到层级时不能断言「不存在」
      return want !== '' && !textNodes(ctx).some((n) => norm(n.text).includes(norm(want)));
    }
    case 'element_present': {
      if (!a.id && !want && !a.desc) return false;
      return textNodes(ctx).some((n) => {
        if (a.id && n.attrs['resource-id'] !== a.id) return false;
        if (want && norm(n.text) !== norm(want)) return false;
        if (a.desc && norm(n.attrs['content-desc']) !== norm(a.desc)) return false;
        if (a.enabled !== undefined && n.attrs.enabled !== String(a.enabled)) return false;
        return true;
      });
    }
    case 'value_equals': {
      if (a.id) return textNodes(ctx).some((n) => n.attrs['resource-id'] === a.id && norm(n.text) === norm(want));
      return want !== '' && textNodes(ctx).some((n) => norm(n.text) === norm(want));
    }
    default:
      return false;
  }
}

const UNSUPPORTED_FACT = 'unsupported';

async function checkAssertions(
  ctx: ScreenCtx, list: Assertion[], timeoutMs: number, reuseWaitFrame = false,
): Promise<AssertionResult[]> {
  if (!list.length) return [];
  const deadline = Date.now() + timeoutMs;
  let last: AssertionResult[] = [];
  for (;;) {
    // wait 刚刚验证了同一屏且没有发送操作，可以复用一次。后续轮询必须重新读取。
    if (!reuseWaitFrame) ctx.invalidate();
    reuseWaitFrame = false;
    last = list.map((a) => {
      const known = ['transaction_period', 'document_body', 'rows_start_with', 'field_format', 'activity_equals', 'text_visible', 'text_contains', 'text_absent', 'element_present', 'value_equals'];
      const ok = known.includes(a.fact) ? evalFact(ctx, a) : false;
      return { fact: known.includes(a.fact) ? a.fact : UNSUPPORTED_FACT, value: a.fact === 'field_format' ? `${a.value} (${a.format})` : a.value ?? a.id ?? '', ok };
    });
    if (last.every((r) => r.ok) || Date.now() >= deadline) return last;
    await sleep(Math.min(250, Math.max(0, deadline - Date.now())));
  }
}

interface LocateResult {
  ok: boolean;
  x?: number;
  y?: number;
  anchor?: Anchor;
  tried: Anchor[];
  blocked?: string;
}

// 每次读取新层级都要重新匹配。tried 只用于统计，每个候选在一步中最多记一次。
async function locate(ctx: ScreenCtx, app: string, anchors: Anchor[], timeoutMs: number): Promise<LocateResult> {
  const tried: Anchor[] = [];
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const nodes = ctx.nodes(true);
    if (nodes.length) {
      for (const a of anchors) {
        if (a.kind === 'vision') continue;
        if (!tried.includes(a)) tried.push(a);
        const hits = nodes.filter(f => matchesAnchor(f, a));
        if (hits.length > 1 && a.index === undefined) {
          return { ok: false, tried: [], blocked: `定位匹配 ${hits.length} 个控件，请核对目标页面，优先补唯一 ID 或明确 index` };
        }
        const hit = hits[a.index ?? 0];
        if (!hit || hit.node.attrs.enabled === 'false') continue;
        const [l, t, r, b] = hit.bounds;
        if (r <= l || b <= t) continue;
        const pkg = hit.node.attrs.package;
        if ((pkg && pkg !== app) || !ctx.activity(true).startsWith(app + '/')) {
          return { ok: false, tried: [], blocked: '目标应用不在前台或控件不属于目标应用' };
        }
        return { ok: true, x: Math.floor((l + r) / 2), y: Math.floor((t + b) / 2), anchor: a, tried };
      }
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: false, tried, blocked: tried.length ? undefined : '无法获取有效页面层级' };
    await sleep(Math.min(250, remaining));
  }
}

/** 输入后回读：只对能拿到 resource-id 且确实是 EditText 的框校验；拿不到就跳过（不假装校验过）。 */
function verifyField(ctx: ScreenCtx, step: ReplayStepPlan, expected: string): boolean | undefined {
  const idAnchor = step.anchors.find((a) => a.kind === 'resource-id');
  if (!idAnchor) return undefined;
  ctx.invalidate();
  const field = ctx.nodes().find((f) => f.node.attrs?.['resource-id'] === idAnchor.value);
  if (!field) return undefined; // 锚点不是输入框（可能是按钮），不做回读
  const cls = field.node.attrs?.class ?? '';
  if (!/EditText/i.test(cls)) return undefined;
  return norm(field.node.attrs?.text) === norm(expected);
}

interface InputOutcome {
  ok: boolean;
  blocked?: boolean;
  message?: string;
}

async function executeInput(
  app: string, serial: string, step: ReplayStepPlan, data: Record<string, string>, ctx: ScreenCtx,
): Promise<InputOutcome> {
  const inp = step.input!;
  const raw = inp.value ?? (inp.ref ? data[inp.ref] : undefined);
  if (!raw) {
    return { ok: false, blocked: true, message: `输入值未绑定：ref=${inp.ref ?? '(无)'}（可在 flow 里加 input.ref）` };
  }
  if (raw.includes('*')) return { ok: false, blocked: true, message: '掩码不能用于输入' };
  if (inp.type === 'ime') {
    return { ok: false, blocked: true, message: '中文/IME 输入未自动化（需人工或拼音候选），见 known-issue chinese-input' };
  }
  if (inp.type === 'text') {
    const r = await typeTextSlow(serial, raw, inp.delayMs ?? 350);
    if (!r.ok) return { ok: false, message: '文本输入失败' };
    const verified = verifyField(ctx, step, raw);
    if (verified === false) return { ok: false, message: '输入回读不一致' };
    return { ok: true };
  }
  // secure / keypad：FLAG_SECURE 或 app 自绘键盘，只能按坐标表盲点
  const table = inp.keyboard ?? (inp.type === 'secure' ? 'pwd' : 'amount');
  const screen = deviceScreen(serial);
  const map = loadKb(app, table, screen);
  if (!map) {
    return {
      ok: false, blocked: true,
      message: `缺少安全键盘表 ${table}@${screen}；先校准：mtest kb set --app ${app} --keyboard ${table} --screen ${screen} --char <c> --x <n> --y <n>`,
    };
  }
  await ensureNativeIme(serial);
  const r = await blindTap(serial, map, raw, (inp.delayMs ?? 200) / 1000);
  if (!r.ok) return { ok: false, blocked: true, message: '键盘输入失败' };
  return { ok: true, message: `盲点 ${r.tapped} 键（${table}@${screen}）` };
}

type PlannedFlow = Extract<ReturnType<typeof planReplay>, { ok: true }>;

function captureFailure(ctx: ScreenCtx, plan: PlannedFlow, runId: string, failed: StepResult, logcat = false) {
  const dir = runDir(runId);
  let shot: string | undefined;
  let proposal: string | undefined;
  if (failed.action === 'locate') {
    const step = plan.steps[failed.seq - 1];
    proposal = join(dir, 'heal-proposal.json');
    writeFileSync(proposal, JSON.stringify({
      flow: plan.flow.id, app: plan.flow.app, step: failed.intent, page: step.page,
      reason: failed.message, tried: step.anchors.filter(a => a.kind !== 'vision').map(a => `${a.kind}="${a.value}"`),
      howToHeal: ['确认当前页面与步骤一致', '核对定位并更新页面资产，保留原有断言'],
    }, null, 2));
  }
  // 不采集其他应用的画面，也不默认收集全设备日志。
  if (ctx.activity(true).startsWith(plan.flow.app + '/')) {
    const screen = deviceScreenshot(ctx.serial);
    if (screen.ok && screen.png) {
      shot = join(dir, 'failure-screen.png');
      writeFileSync(shot, screen.png);
    }
    const xml = ctx.snapshot(true);
    if (xml) writeFileSync(join(dir, 'failure-hierarchy.xml'), xml);
    if (logcat) {
      const logs = deviceLogcat(ctx.serial);
      if (logs.ok && logs.log) writeFileSync(join(dir, 'failure-logcat.txt'), logs.log.slice(-200_000));
    }
  }
  return { shot, proposal };
}

async function executeStep(
  ctx: ScreenCtx, app: string, s: ReplayStepPlan, data: Record<string, string>,
  outcomes: StepOutcome[], timeout: number, assertionTimeout: number, routes?: Routes,
): Promise<StepResult> {
  const started = Date.now();
  const result: StepResult = { seq: s.index + 1, intent: s.intent, ok: false, action: 'assert', ms: 0 };
  const stop = (action: string, message: string, blocked?: boolean): StepResult =>
    ({ ...result, action, message, blocked, ms: Date.now() - started });
  const focused = () => ctx.activity(true).startsWith(app + '/');
  const wrongApp = () => stop('foreground', '目标应用不在前台或无法确认当前窗口', true);

  // 非路由动作同样可能进入已登记的网络错误页。复用当前帧，不额外 dump 或重发操作。
  const perform = async (a: Parameters<typeof navigate>[2]) => {
    let blockerPage: string | undefined;
    const op = await navigate(ctx, app, a, s.timeoutMs ?? timeout, () => {
      if (!routes?.blockers) return;
      const state = identify(ctx, app, routes);
      if (state.blocker) {
        blockerPage = state.page;
        return state.blocker;
      }
    });
    if (blockerPage) op.blockerPage = blockerPage;
    return op;
  };

  if (s.path) {
    if (!routes) return stop('route', '缺少页面定义', true);
    result.action = 'route';
    result.operations = await followPath(ctx, app, routes, s.path, s.timeoutMs ?? timeout);
    const failed = result.operations.find(o => !o.ok);
    if (failed) return stop('route', `${failed.route}：${failed.message}`, failed.blocked);
  } else if (s.actions) {
    result.action = 'navigation';
    result.operations = [];
    for (const a of s.actions) {
      const op = await perform(a);
      result.operations.push(op);
      if (!op.ok) return stop('navigation', `子动作 ${result.operations.length}：${op.message}`, op.blocked);
    }
  } else if (s.action) {
    if (!focused()) return wrongApp();
    const a = s.action;
    const args = a.type === 'swipe'
      ? ['swipe', a.x, a.y, a.x2, a.y2, a.ms ?? 300] : ['tap', a.x, a.y];
    result.action = args.join(' ');
    const r = runCmd(adbCmd(), ['-s', ctx.serial, 'shell', 'input', ...args.map(String)]);
    if (!r.ok) return stop(result.action, '手势动作失败');
  } else if (!s.assertOnly) {
    if (s.input?.before !== 'none') {
      const loc = await locate(ctx, app, s.anchors, s.timeoutMs ?? timeout);
      if (loc.blocked) return stop('locate', loc.blocked, true);
      if (s.page && loc.tried.length) {
        outcomes.push({ page: s.page, intent: s.intent, pageIntent: s.pageIntent, tried: loc.tried, matched: loc.anchor });
      }
      if (!loc.ok || !loc.anchor) {
        const kinds = loc.tried.map(a => a.kind).join('、');
        return stop('locate', `${s.page ?? '当前页面'} 在 ${s.timeoutMs ?? timeout}ms 内未命中 ${kinds}，请核对前置页面、弹窗和控件可用状态`);
      }
      result.anchor = `${loc.anchor.kind}="${loc.anchor.value}"`;
      result.action = 'tap';
      const tr = tap(ctx.serial, loc.x!, loc.y!);
      if (!tr.ok) return stop('tap', tr.message || '点击失败');
    }
    if (s.input) {
      if (!focused()) return wrongApp();
      result.action = `input(${s.input.type})`;
      const input = await executeInput(app, ctx.serial, s, data, ctx);
      if (!input.ok) return stop(result.action, input.message ?? '输入失败', input.blocked);
    }
  } else if (!focused()) return wrongApp();

  if (s.waitAfter) {
    const op = await perform(waitAction(s.waitAfter));
    (result.operations ??= []).push(op);
    if (!op.ok) return stop('waitAfter', op.message ?? '等待失败', op.blocked);
  }
  const checks = await checkAssertions(ctx, s.assertions, assertionTimeout, result.operations?.at(-1)?.type === 'wait');
  if (checks.length && !ctx.activity().startsWith(app + '/')) return wrongApp();
  if (checks.length) result.assertions = checks;
  const failed = checks.filter(a => !a.ok);
  if (failed.length) return stop(result.action, '步骤断言未通过：' + failed.map(a => `${a.fact}=${a.value}`).join(', '));
  return { ...result, ok: true, ms: Date.now() - started };
}

export async function runReplay(
  app: string, flowId: string, serial: string, opts: RunOptions = {},
): Promise<RunResult> {
  const started = Date.now();
  const plan = planReplay(app, flowId);
  const result: RunResult = { ok: false, flowId, totalMs: 0, steps: [], assertions: [] };
  if (!plan.ok) return { ...result, blocked: true, message: plan.message };
  const ctx = createCtx(serial);
  const runId = opts.evidence === false ? undefined : startRun(`${flowId} replay`, app, flowId, 'replay', opts.batchId);
  result.runId = runId;
  const outcomes: StepOutcome[] = [];
  const timeout = opts.stepTimeoutMs ?? plan.flow.stepTimeoutMs ?? 6000;
  const assertionTimeout = opts.assertionTimeoutMs ?? 2500;

  const finish = (status: 'pass' | 'fail' | 'blocked', message?: string) => {
    if (status !== 'pass') {
      const last = result.steps.at(-1);
      result.failureKind ??= !last ? 'preflight' : last.action === 'foreground' ? 'device'
        : last.operations?.some(o => o.blockerPage) ? 'environment'
        : last.assertions?.some(a => !a.ok) || result.assertions.some(a => !a.ok) ? 'assertion'
        : last.action.startsWith('input') ? 'input' : 'navigation';
    }
    if (runId) status = finishRun(runId, status, message, result.assertions);
    result.ok = status === 'pass';
    result.blocked = status === 'blocked' || undefined;
    result.message = message;
    result.totalMs = Date.now() - started;
    return result;
  };

  try {
    const check = checkReplay(plan, { serial, noInput: opts.noInput });
    if (!Number.isFinite(timeout) || timeout <= 0 || !Number.isFinite(assertionTimeout) || assertionTimeout < 0) {
      check.errors.push('超时参数无效');
    }
    if (check.errors.length) {
      const reason = check.errors.join('；');
      return finish('blocked', opts.skipUnanchored ? `跳过不完整流程：${reason}` : reason);
    }
    let routes = plan.routes;
    if (!routes && plan.steps.some(s => s.actions || s.waitAfter)) {
      try { routes = optionalRoutes(app); }
      catch { return finish('blocked','页面定义无效，无法识别环境阻塞，请检查 routes.yaml'); }
    }
    let focus = ctx.activity();
    for (let n = 1; !focus && n <= Math.min(2, opts.focusRetries ?? 0); n++) {
      opts.onRetry?.(n);
      await sleep(400 * n);
      focus = ctx.activity(true);
    }
    if (!focus.startsWith(app + '/')) {
      result.failureKind = 'device';
      return finish('blocked', focus ? '目标应用不在前台' : '无法读取前台窗口');
    }
    if (plan.steps.some(s => s.input?.type === 'secure' || s.input?.type === 'keypad')) {
      const screen = deviceScreen(serial);
      if (!screen) return finish('blocked', '不能确认设备分辨率');
      const actual = checkReplay(plan, { serial, screen });
      if (actual.errors.length) return finish('blocked', actual.errors.join('；'));
    }
    if (plan.routes && !plan.steps[0]?.path) {
      const problem = mismatch(ctx, app, plan.routes, String(plan.flow.preconditions.startPage));
      if (problem) return finish('blocked', problem);
    }
    for (const step of plan.steps) {
      if (runId) opts.onStep?.(runId, step.index, step.intent);
      const s = await executeStep(ctx, app, step, check.data, outcomes, timeout, assertionTimeout, routes);
      result.steps.push(s);
      if (runId) {
        let shot: string | undefined;
        if (!s.ok && !s.blocked && opts.capture !== false) {
          const ev = captureFailure(ctx, plan, runId, s, opts.logcat);
          shot = ev.shot;
          result.healProposal = ev.proposal;
        }
        const { ms, anchor, action, assertions, operations } = s;
        addStep(runId, s.intent, s.ok ? 'pass' : s.blocked ? 'blocked' : 'fail', shot, s.message, { ms, anchor, action, assertions, operations });
      }
      if (!s.ok) break;
    }
    const last = result.steps.at(-1)!;
    if (last.ok) {
      result.assertions = await checkAssertions(ctx, plan.finalAssertions, assertionTimeout);
      if (result.assertions.length && !ctx.activity().startsWith(app + '/')) {
        result.assertions = [];
        result.failureKind = 'device';
        return finish('blocked', '未能在目标应用核对末态');
      }
    }
    if (opts.sediment !== false) result.sediment = applyStepOutcomes(app, outcomes);
    if (!last.ok) return finish(last.blocked ? 'blocked' : 'fail', last.message);
    if (result.assertions.some(a => !a.ok)) {
      if (runId && opts.capture !== false) captureFailure(ctx, plan, runId, { ...last, action: 'assert' }, opts.logcat);
      return finish('fail', '流程级断言未通过');
    }
    return finish('pass');
  } catch (e) {
    if (runId && loadRun(runId)?.meta.result === 'running') finishRun(runId, 'fail', '回放或证据写入异常');
    throw e;
  }
}
