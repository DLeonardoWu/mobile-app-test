// 快速回放执行器：拿资产库的锚点直接重放，不做 VLM 看图。
// 设计原则（用户 2026-12-10 定）：探索可以慢（agent 看图思考），回放必须快。
//   - 步骤级断言：每步点完/输入完立刻核对，不再等末屏（旧实现会把 6 条不同页面的断言堆到最后，必然假红）
//   - 输入是一等公民：text / secure（坐标盲点）/ keypad；没有绑定就 blocked，绝不「点一下就过」
//   - 步间不用固定 sleep，改成「轮询下一步锚点是否出现」；活动页没变就少 dump 几次
//   - 失败必须留证据：截图 + 层级 + 步骤级 run；锚点失效额外写 heal-proposal.json
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkField, checkPeriod, identityMatches } from './fields.ts';
import { sectionApp } from './sections.ts';
import { bankChoiceError } from './navigation.ts';
import { deviceSnapshot, deviceScreenshot, deviceLogcat, adbCmd } from './device.ts';
import { checkCapture, shotSummary } from './shotEvidence.ts';
import { controlCenter,inside,viewport } from './screenLayout.ts';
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
  knowledge?:import('./knowledge.ts').Knowledge;
  confirmBusiness?:string;
  previousChecked?:string;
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
  /** false 时关闭设备取证，保留结构化报告。 */
  capture?: boolean;
  /** 面板和批量执行只保留步骤图，不采集层级和日志。 */
  screenshotsOnly?: boolean;
  /** 有输入动作时整条流程在预检阶段阻塞。 */
  noInput?: boolean;
  verifyEnd?: () => Promise<void>;
  /** 仅供持有设备锁的 B01 台账专用运行进程核对自己的恢复记录。 */
  b01Switch?:string;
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

export function flatAll(xml: string): Flat[] {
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

export function createCtx(serial: string): ScreenCtx {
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
  const pkg=ctx.activity().split('/')[0];
  return ctx.nodes().filter(f=>!f.node.attrs.package||f.node.attrs.package===pkg)
    .map((f) => ({ text: f.node.attrs?.text ?? '', attrs: f.node.attrs ?? {} }));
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
export function documentStatus(texts: string[], title: string) {
  const heading = norm(title);
  const lines = [...new Set(texts.map(norm).filter(Boolean))];
  const needsRisk=heading==='小额免密支付服务协议及风险提示';
  const found = !!heading && lines.some(t => needsRisk?/小额免密(?:支付)?服务协议/.test(t):t.includes(heading));
  // 合并标题也含“风险提示”。只有正文另有提示段落，并有可读内容时才算读到提示。
  const riskText=needsRisk?lines.join('\n').replace(/小额免密(?:支付)?服务协议及风险提示/g,'').split('风险提示').slice(1).join(''):'';
  const risk=needsRisk&&/[\u4e00-\u9fff].*[。！？]/s.test(riskText);
  const body = lines.filter(t => t !== heading && t.length >= 12).join('').replaceAll(heading, '');
  const ok = found && (!needsRisk||risk) && body.length >= 80 && /[。！？]/.test(body);
  const detail = (found ? '标题匹配' : '未读到指定标题') + '，正文候选 ' + body.length + ' 字'+
    (needsRisk?(risk?'，已读到风险提示':'，未读到风险提示'):'');
  return {ok, detail};
}
export function readableDocument(texts: string[], title: string): boolean {
  return documentStatus(texts, title).ok;
}
function documentLines(ctx: ScreenCtx) {
  const pkg = ctx.activity().split('/')[0];
  return textNodes(ctx).filter(n => n.attrs.package === pkg).map(n => n.text || n.attrs['content-desc'] || '');
}

function evalFact(ctx: ScreenCtx, a: Assertion): boolean {
  const want = a.value ?? '';
  switch (a.fact) {
    case 'activity_equals':
      return sameActivity(ctx.activity(), want);
    case 'transaction_period': return checkPeriod(textNodes(ctx).filter(n => n.attrs.class === 'android.widget.Button').map(n => n.text), want);
    case 'document_body': return readableDocument(documentLines(ctx), want);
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
      const visible=textNodes(ctx);
      return !!visible.length && want !== '' && !visible.some((n) => norm(n.text).includes(norm(want)));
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
    const focus=ctx.activity(true);
    if(focus&&!focus.startsWith(app+'/'))return {ok:false,tried:[],blocked:'目标应用不在前台'};
    const nodes = focus?ctx.nodes(true):[];
    if (nodes.length) {
      for (const a of anchors) {
        if (a.kind === 'vision') continue;
        if (!tried.includes(a)) tried.push(a);
        const hits = nodes.filter(f => matchesAnchor(f, a));
        if (hits.length > 1 && a.index === undefined) {
          return { ok: false, tried: [], blocked: `定位匹配 ${hits.length} 个控件，请核对目标页面，优先补唯一 ID 或明确 index` };
        }
        const hit = hits[a.index ?? 0];
        if (!hit) continue;
        if(hit.node.attrs.enabled==='false')break;
        const excluded = bankChoiceError(app,hit.node.attrs,a.index !== undefined);
        if (excluded) return { ok:false, tried:[], blocked:excluded };
        const pkg = hit.node.attrs.package;
        if (pkg && pkg !== app) {
          return { ok: false, tried: [], blocked: '目标应用不在前台或控件不属于目标应用' };
        }
        const size=viewport(deviceScreen(ctx.serial));
        const point=size&&controlCenter(size,hit.bounds);
        if(!point)return {ok:false,tried:[],blocked:'定位控件未完整显示或无法确认屏幕尺寸，未点击'};
        if(ctx.activity(true)!==focus)return {ok:false,tried:[],blocked:'定位后窗口已变化，未点击'};
        return {ok:true,...point,anchor:a,tried};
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

type StepImage = { png?: Buffer; reason?: string; screenshotOnly?: boolean };

// 只核对失败时的前台窗口。相同 Activity 可能有多个窗口，不能用后台窗口的标记推断。
export function secureWindow(dump:string,focus:string) {
  const current=dump.match(/mCurrentFocus=Window\{([^\s}]+)\s+u\d+\s+([^\s}]+)/);
  if(!current||current[2]!==focus)return false;
  const blocks=dump.split(/^\s*Window #\d+ Window\{/m).slice(1);
  const active=blocks.filter(row=>row.startsWith(current[1]+' ')&&row.split('}',1)[0].split(/\s+/)[2]===focus);
  return active.length===1&&/^\s*fl=[^\r\n]*\bSECURE\b/m.test(active[0]);
}

// 截图是本机步骤证据。敏感标记只限制额外的层级和日志采集，不跳过画面。
export function stepImage(ctx: ScreenCtx, app: string, screenshotOnly = false, expectedFocus?: string): StepImage {
  try {
    const focus = ctx.activity(true);
    if (!focus.startsWith(app + '/')) return { reason: '未确认目标应用在前台' };
    if (expectedFocus && expectedFocus !== focus) return { reason: '取图前已离开核验页面' };
    // 只重读同一前台的画面，绝不重做输入、点击或业务操作。
    let blank=false;
    for (let attempt=0; attempt<2; attempt++) {
      const {ok,png} = deviceScreenshot(ctx.serial);
      if (ctx.activity(true) !== focus) return { reason: '截图时前台已切换' };
      const quality=ok && png ? checkCapture(png) : 'invalid';
      if (quality==='valid')
        return { png, screenshotOnly: screenshotOnly || /Login|VerifyCode|Password|PwdActivity/i.test(focus) };
      if(quality==='blank')blank=true;
    }
    const info=runCmd(adbCmd(),['-s',ctx.serial,'shell','dumpsys','window'],{timeoutMs:3500});
    if(info.ok&&secureWindow(info.stdout,focus))
      return {reason:'Android 当前窗口启用了安全显示（FLAG_SECURE），两次尝试都未取得有效截图'};
    return { reason: blank?'设备返回纯色画面，重取后仍无有效截图':'设备两次均未返回有效截图' };
  } catch {
    return { reason: '截图读取失败，保留步骤结果' };
  }
}

export function captureManualStep(serial: string, app: string): StepImage {
  return stepImage(createCtx(serial), app);
}

function captureFailure(ctx: ScreenCtx, plan: PlannedFlow, runId: string, failed: StepResult, image: StepImage, logcat = false) {
  const dir = runDir(runId);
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
  if (image.png && ctx.activity(true).startsWith(plan.flow.app + '/')) {
    writeFileSync(join(dir, 'failure-screen.png'), image.png);
    if (image.screenshotOnly) return { proposal };
    const xml = ctx.snapshot(true);
    if (!xml ||
        /password="true"|请输入.{0,8}(密码|验证码)|支付密码键盘|短信验证码|tv_realName_auth_|tv_realName_id_num_value|获取您钱包关联的实名信息|要求实名一致开通钱包快付|付款码|收款二维码|向我付钱|main_cv_qr_code|id\/[^"]*(?:qr_code|barcode|pay_code)|(?:^|\D)1[3-9]\d{9}(?:\D|$)|\d{15,19}/i.test(xml)) return { proposal };
    writeFileSync(join(dir, 'failure-hierarchy.xml'), xml);
    if (logcat) {
      const logs = deviceLogcat(ctx.serial);
      if (logs.ok && logs.log) writeFileSync(join(dir, 'failure-logcat.txt'), logs.log.slice(-200_000));
    }
  }
  return { proposal };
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
    const a = s.action;
    const view=viewport(deviceScreen(ctx.serial));
    if(!view||!inside(view,a.x!,a.y!)||(a.type==='swipe'&&!inside(view,a.x2!,a.y2!))){
      return stop('gesture','手势超出当前屏幕或分辨率不可用，未执行',true);
    }
    if (!focused()) return wrongApp();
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
  if (failed.length) {
    const describe = (a:AssertionResult) => a.fact === 'document_body'
      ? a.value + '（' + documentStatus(documentLines(ctx), a.value).detail + '）'
      : `${a.fact}=${a.value}`;
    return stop(result.action, '步骤断言未通过：' + failed.map(describe).join(', '));
  }
  return { ...result, ok: true, ms: Date.now() - started };
}

export async function runReplay(
  app: string, flowId: string, serial: string, opts: RunOptions = {},
): Promise<RunResult> {
  return runPlannedReplay(app, flowId, serial, planReplay(app, flowId), opts);
}

// 内部使用。浏览器和模型只可选择受控意图，不能直接提供可执行步骤。
export async function runPlannedReplay(app:string, flowId:string, serial:string, plan:ReturnType<typeof planReplay>, opts:RunOptions):Promise<RunResult>{
  const started = Date.now();
  if(plan.ok&&(plan.flow.id!==flowId||plan.flow.app!==app))throw Error('回放标识不匹配');
  const result: RunResult = { ok: false, flowId, totalMs: 0, steps: [], assertions: [] };
  if (!plan.ok) return { ...result, blocked: true, message: plan.message };
  const ctx = createCtx(serial);
  const runId = opts.evidence === false ? undefined : startRun(app === sectionApp && flowId.startsWith('CHECK-') ? plan.flow.title ?? flowId : `${flowId} replay`, app, flowId, 'replay', opts.batchId,opts.knowledge);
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
    if (plan.steps.some(s => s.action || s.input?.type === 'secure' || s.input?.type === 'keypad')) {
      const screen = deviceScreen(serial);
      if (!screen) return finish('blocked', '不能确认设备分辨率');
      const actual = checkReplay(plan, { serial, screen });
      if (actual.errors.length) return finish('blocked', actual.errors.join('；'));
    }
    if (plan.routes && !plan.steps[0]?.path) {
      const problem = mismatch(ctx, app, plan.routes, String(plan.flow.preconditions.startPage));
      if (problem) return finish('blocked', problem);
    }
    let identityCheck:((key:string)=>AssertionResult|undefined)|undefined;
    if(app===sectionApp&&['CASE-077','CASE-078'].includes(flowId)){
      const {SitDevice,SitStop}=await import('./sitDevice.ts');
      const {pendingRestore}=await import('./sitPlan.ts');
      const {existsSync}=await import('node:fs');
      try{
        if(existsSync(pendingRestore()))return finish('blocked','存在未完成的恢复记录');
        const device=new SitDevice(serial,true);
        device.verify();
        const owner=device.uniqueWallet(),balance=device.balance();
        const {walletLevel,name,idCard}=owner.fields;
        if(walletLevel!=='二类'||!name||!/^\d{17}[\dX]$/i.test(idCard))return finish('blocked','需已核实本人姓名及身份证的二类钱包');
        let inspected=false;
        identityCheck=key=>{
          if(key==='identity'||(flowId==='CASE-077'&&key==='close')){
            const ok=identityMatches(documentLines(ctx),name,idCard);
            inspected=true;
            return {fact:'business_check',ok,value:'姓名、证件号码可见部分、掩码长度及证件类型与登记本人相符'};
          }
          if(key==='home'){
            device.read();device.expectHome(owner,balance);
            return {fact:'business_check',ok:inspected,value:'已检查本人信息，返回原钱包并核对余额'};
          }
        };
      }catch(e){return finish('blocked',e instanceof SitStop?e.message:'无法确认实名钱包基线');}
    }
    let audit:import('./b01.ts').BusinessAudit|undefined;
    if(app===sectionApp&&flowId.startsWith('CASE-')){
      const {isB01,BusinessAudit}=await import('./b01.ts');
      if(isB01(app,flowId)){
        audit=new BusinessAudit(flowId,serial);
        try{audit.begin(opts.b01Switch);}
        catch(e){
          const {SitStop}=await import('./sitDevice.ts');
          return finish('blocked',e instanceof SitStop?e.message:'缺少独立业务证据或无法读取设备');
        }
      }
    }
    for (const step of plan.steps) {
      if (runId) opts.onStep?.(runId, step.index, step.intent);
      const checkMs = opts.assertionTimeoutMs === undefined && step.assertions.some(a => a.fact === 'document_body')
        ? 12000 : assertionTimeout;
      const s = await executeStep(ctx, app, step, check.data, outcomes, timeout, checkMs, routes);
      const stepKey=plan.flow.intent_steps[step.index]?.stepId||'';
      if(identityCheck&&s.ok){
        try{
          const proof=identityCheck(stepKey);
          if(proof){
            (s.assertions??=[]).push(proof);
            if(!proof.ok){s.ok=false;s.message='实名信息与当前钱包登记的本人数据未能匹配';}
          }
        }catch{ s.ok=false;s.blocked=true;s.message='无法确认返回原钱包及余额，请核实现场'; }
      }
      let mismatch:StepImage|undefined;
      if(audit&&s.ok){
        if(runId&&opts.capture!==false&&flowId==='CASE-094'){
          audit.onTimeMismatch=focus=>{mismatch=stepImage(ctx,app,true,focus);};
        }
        await audit.step(stepKey,step.assertions.find(a=>a.fact==='transaction_period')?.value,s,step.index===plan.steps.length-1);
        ctx.invalidate();
        if(s.blocked)result.failureKind='environment';
      }
      result.steps.push(s);
      if (runId) {
        const image: StepImage = opts.capture === false ? { reason: '执行时已关闭截图' }
          : stepImage(ctx, app, !!step.input);
        if (!s.ok && !s.blocked && opts.capture !== false && !opts.screenshotsOnly) {
          result.healProposal = captureFailure(ctx, plan, runId, s, image, opts.logcat).proposal;
        }
        const { ms, anchor, action, assertions, operations } = s;
        addStep(runId, s.intent, s.ok ? 'pass' : s.blocked ? 'blocked' : 'fail', image.png, s.message,
          { shotReason: image.reason, ms, anchor, action, assertions, operations },mismatch);
      }
      if (!s.ok) {
        // 已核实的只读协议页允许在正文空白时按原路径退出，双协议仍要检查另一份。
        // 前台、页面、导航等任一失败仍立即停止。失败证据始终保留。
        const next = plan.steps[step.index + 1]?.actions?.[0];
        const failed = s.assertions?.filter(a => !a.ok);
        // 仅本人比对失败时保留失败结果，仍可核对同一政策并按已知路径退出。
        if(identityCheck&&!s.blocked&&failed?.length===1&&failed[0].fact==='business_check'&&
          (stepKey==='identity'&&next?.type==='tap'&&next.target.text==='浙商银行数字人民币钱包个人信息保护政策'&&
          next.guard?.text==='更新证件信息'||stepKey==='close'&&next?.type==='back'))continue;
        if (app !== 'cn.gov.pbc.dcep' || !['CASE-010','CASE-053','CASE-071','CASE-077','CASE-078','CASE-080','CASE-081'].includes(flowId)
          || s.blocked || !failed?.length || failed.some(a => a.fact !== 'document_body')
          || !s.assertions?.some(a => a.ok && a.fact === 'activity_equals' && a.value === 'DcepWebActivity')
          || !textNodes(ctx).some(n => n.attrs['resource-id'] === app + ':id/web_view')
          || next?.type !== 'back' || next.guard?.id !== app + ':id/title_left_ly'
          || !plan.steps.every(v => v.actions?.length && !v.action && !v.input)) break;
      }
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
    const failures = result.steps.filter(s => !s.ok);
    if (failures.length) {
      if (failures.some(s => !s.blocked && s.assertions?.some(a => !a.ok))) result.failureKind = 'assertion';
      return finish(failures.every(s => s.blocked) ? 'blocked' : 'fail', failures.map(s => s.message).join('；'));
    }
    if (result.assertions.some(a => !a.ok)) {
      if (runId && opts.capture !== false && !opts.screenshotsOnly) {
        captureFailure(ctx, plan, runId, { ...last, action: 'assert' }, stepImage(ctx, app, !!plan.steps.at(-1)?.input), opts.logcat);
      }
      return finish('fail', '流程级断言未通过');
    }
    if(opts.verifyEnd){
      try { await opts.verifyEnd(); }
      catch { result.failureKind='environment';return finish('blocked','未确认原钱包及余额，需核实现场'); }
    }
    // 先完成只读检查和返回首页，再核实本次落盘的逐步截图，避免缺图时停在业务页面。
    if(runId&&opts.capture!==false&&audit&&['CASE-087','CASE-088','CASE-089','CASE-094','CASE-095'].includes(flowId)){
      const steps=loadRun(runId)?.steps??[];
      const photos=shotSummary(runDir(runId),steps,plan.steps.length);
      if(photos.evidence!=='complete'){
        result.failureKind='environment';
        return finish('blocked','业务步骤已完成，截图不完整（'+photos.shots+'/'+photos.steps+'），请核对本次报告的缺图原因');
      }
    }
    return finish('pass');
  } catch (e) {
    if (runId && loadRun(runId)?.meta.result === 'running') finishRun(runId, 'fail', '回放或证据写入异常');
    throw e;
  }
}
