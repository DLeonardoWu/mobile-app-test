import { readOnce } from './readBatch.ts';
// 语义资产库：独立的、可共享的、增量丰富的一份「经验」存储。
// 与用例（cases）分开存：默认 ./assets，可用 MTEST_ASSETS_DIR 指向别处（如单独 git 仓库做团队共享）。
// 资产不是脚本，是「意图 → 锚点候选（带稳定性）→ 断言 → 前置 → 观测」。
// 它反哺两件事：① 案例标准化的依据（意图能不能匹配到已知元素）② 有限度自愈（锚点失效时换候选/VLM 重定位写回）。
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';

/** 资产文件格式版本。v2 = 步骤级锚点/断言/输入绑定。 */
export const SCHEMA_VERSION = 2;

export type AnchorKind = 'resource-id' | 'text' | 'desc' | 'vision';

export interface Anchor {
  kind: AnchorKind;
  value: string;
  hits: number;
  misses: number;
  lastSeen?: string;
  /** 同名元素第 n 个（0 起）。用于「退出登录」「确认退出登录」这类同文案多按钮。 */
  index?: number;
}

export interface ElementEntry {
  intent: string; // 语义名，如「搜索框」「保存按钮」
  page: string;
  anchors: Anchor[];
  lastSeen?: string;
}

export interface Assertion {
  format?: import('./fields.ts').FieldFormat;
  className?: string;
  contains?: string;
  fact: 'transaction_period' | 'sit_check' | 'manual_check' | 'document_body' | 'rows_start_with' | 'field_format' | 'text_visible' | 'text_absent' | 'text_contains' | 'element_present' | 'value_equals' | 'activity_equals';
  value?: string;
  id?: string;
  desc?: string;
  enabled?: boolean;
}

/** 回放时如何把值送进输入框。没有绑定的输入步骤会 blocked，而不是「点一下就过」。 */
export interface FlowInput {
  type: 'text' | 'secure' | 'keypad' | 'ime';
  /** 指向 preconditions.data 里的键名；值在回放时解析（支持 @id.field）。 */
  ref?: string;
  /** 直接写死的值（优先级高于 ref）。 */
  value?: string;
  /** secure/keypad 用的安全键盘表名（assets/kb/<app>/<name>@<WxH>.yaml）。 */
  keyboard?: string;
  /** 点锚点再输入，还是键盘已经打开（盲点密码常见）。默认 tap。 */
  before?: 'tap' | 'none';
  /** 逐字符输入间隔，默认 350ms（known-issue：快输入会丢键）。 */
  delayMs?: number;
}

export interface FlowStep {
  toPage?: string;
  actions?: import('./navigation.ts').NavigationAction[];
  waitAfter?: import('./types.ts').WaitAfter;
  stepId?: string;
  assertOnly?: boolean;
  unsupported?: string;
  intent: string;
  /** 该步骤所在页面；限定锚点搜索范围，也用于写回。 */
  page?: string;
  var?: string;
  /** 探索时绑定下来的锚点候选（优先级高于按意图反查）。 */
  anchors?: Anchor[];
  /** 输入动作；不写 = 该步不输入。 */
  input?: FlowInput;
  /** 步骤级断言：点完/输入完立刻核对，而不是等流程结束再看末屏。 */
  assertions?: Assertion[];
  /** 单步等待超时（毫秒），覆盖流程/CLI 默认值。 */
  timeoutMs?: number;
  // 手势类步骤（翻转卡片、上滑等）没有可点的锚点，回放时按动作执行。
  // 坐标是设备相关的，换分辨率要重新标；能用锚点的步骤不要用 action。
  action?: { type: 'tap' | 'swipe' | 'x' | 'tapAt'; x?: number; y?: number; x2?: number; y2?: number; ms?: number };
}

export interface Observation {
  ts: string;
  result: 'pass' | 'fail';
  note?: string; // 失效原因 / 自愈记录 / 人工确认
}

export interface FlowAsset {
  schemaVersion?: number;
  id: string;
  app: string;
  title?: string;
  intent_steps: FlowStep[];
  /** 兼容旧数据：流程级末态断言。新流程断言落 steps[].assertions。 */
  assertions: Assertion[];
  preconditions: Record<string, unknown>;
  observations: Observation[];
  // 这个流程会经过的页面（用于按需加载页面锚点 + 页面级坑）
  pages?: string[];
  /** 流程级单步超时（毫秒）。H5 页面建议 12000。 */
  stepTimeoutMs?: number;
}

// 已知坑 / bad cases：某个 app 在真机上踩过的坑（前置条件、输入、安全控件、UI 陷阱、环境等）。
// 和锚点资产一起共享：下次做同类用例前先看这些，能少走弯路。
export interface KnownIssue {
  id: string;
  category: 'precondition' | 'input' | 'navigation' | 'security' | 'ui' | 'environment' | 'state' | 'permission' | 'other';
  symptom: string;
  workaround: string;
  actionsOnly?: boolean;
  signals?: string[];
  confidence?: 'confirmed' | 'observed';
  date?: string;
  // 按 global、rule、page、flow 或 kb 作用域匹配。
  scopes?: string[];
}

// ---- 存储 ----

export function assetsDir(): string {
  return process.env.MTEST_ASSETS_DIR ?? join(process.cwd(), 'assets');
}

function appDir(app: string): string {
  return join(assetsDir(), 'apps', app);
}

function pagePath(app: string, page: string): string {
  return join(appDir(app), 'pages', `${page}.yaml`);
}

function flowPath(app: string, id: string): string {
  return join(appDir(app), 'flows', `${id}.yaml`);
}

/** 原子写：先写临时文件再 rename，进程崩了也不会留下半个 YAML。 */
function writeYaml(path: string, data: unknown): void {
  writeAsset(path,stringify(data));
}
export function writeAsset(path:string,content:string){
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp,content, {encoding:'utf8',flag:'wx'});
    renameSync(tmp, path);
  } finally { if(existsSync(tmp)) unlinkSync(tmp); }
}

/**
 * 读-改-写期间加文件锁，避免两个 Agent 同时沉淀时丢更新。
 * 用 O_EXCL 创建 .lock 文件；超时后报错，不能移除其他写入者的锁。
 */
export function withLock<T>(path: string, fn: () => T, timeoutMs = 3000): T {
  mkdirSync(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  const start = Date.now();
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      if (Date.now() - start > timeoutMs) {
        throw new Error(`资产正在写入，请稍后重试：${path}`);
      }
      sleepBusy(15);
    }
  }
  try {
    return fn();
  } finally {
    try { unlinkSync(lock); } catch { /* ignore */ }
  }
}

function sleepBusy(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// 页面地图缓存：一次进程内反复按意图查锚点时，不要每次都读盘 + 解析 YAML。
const pageCache = new Map<string, { stamp: string; elements: ElementEntry[] }>();

export function clearCache(): void {
  pageCache.clear();
}

export function loadPageMap(app: string, page: string, fresh = false): ElementEntry[] {
  if (fresh) return readPageMap(app, page, true);
  return readOnce(`page:${app}/${page}`, () => readPageMap(app, page));
}

function readPageMap(app: string, page: string, fresh = false): ElementEntry[] {
  const p = pagePath(app, page);
  if (!existsSync(p)) return [];
  const stat = statSync(p);
  const stamp = `${stat.mtimeMs}/${stat.size}/${stat.ino}`;
  const cached = pageCache.get(p);
  if (!fresh && cached?.stamp === stamp) return cached.elements;
  const doc = parse(readFileSync(p, 'utf8'));
  if (!Array.isArray(doc?.elements)) throw new Error(`页面资产格式错误：${page}`);
  pageCache.set(p, { stamp, elements: doc.elements });
  return doc.elements;
}

export function savePageMap(app: string, page: string, elements: ElementEntry[]): void {
  const path = pagePath(app, page);
  withLock(path, () => writeYaml(path, { page, elements }));
  pageCache.delete(path);
}

export function updatePageMap(app: string, page: string, update: (elements: ElementEntry[]) => void): void {
  const path = pagePath(app, page);
  withLock(path, () => {
    const elements = loadPageMap(app, page, true);
    try {
      update(elements);
      writeYaml(path, { page, elements });
    } finally {
      pageCache.delete(path);
    }
  });
}

export function loadFlow(app: string, id: string): FlowAsset | null {
  return readOnce(`flow:${app}/${id}`, () => readFlow(app, id));
}

function readFlow(app: string, id: string): FlowAsset | null {
  const p = flowPath(app, id);
  if (!existsSync(p)) return null;
  try {
    return parse(readFileSync(p, 'utf8')) as FlowAsset;
  } catch {
    return null;
  }
}

export function saveFlow(flow: FlowAsset): void {
  const doc: FlowAsset = { ...flow, schemaVersion: flow.schemaVersion ?? SCHEMA_VERSION };
  withLock(flowPath(flow.app, flow.id), () => writeYaml(flowPath(flow.app, flow.id), doc));
}

function issuePath(app: string): string {
  return join(appDir(app), 'known-issues.yaml');
}

export function loadIssues(app: string): KnownIssue[] {
  const p = issuePath(app);
  if (!existsSync(p)) return [];
  try {
    return (parse(readFileSync(p, 'utf8')) as { issues?: KnownIssue[] }).issues ?? [];
  } catch {
    return [];
  }
}

export function saveIssues(app: string, issues: KnownIssue[]): void {
  withLock(issuePath(app), () => writeYaml(issuePath(app), { issues }));
}

export function upsertIssue(app: string, issue: KnownIssue): void {
  withLock(issuePath(app), () => {
    const issues = loadIssues(app);
    const i = issues.findIndex((x) => x.id === issue.id);
    if (i >= 0) issues[i] = { ...issues[i], ...issue };
    else issues.push(issue);
    writeYaml(issuePath(app), { issues });
  });
}

export function listFlows(app: string): string[] {
  const dir = join(appDir(app), 'flows');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, ''));
}

export function listPages(app: string): string[] {
  return readOnce(`pages:${app}`, () => readPageNames(app));
}

function readPageNames(app: string): string[] {
  const dir = join(appDir(app), 'pages');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, ''));
}

// ---- 意图匹配 ----

/** 去掉动作词/页面词，留下「点的是什么」。用于跨 step 与页面地图对齐。 */
export function normalizeIntent(t: string): string {
  return t
    .replace(/[\s，。、,.;；:：]/g, '')
    .replace(/(首页|主页|我的页|服务页|点击|点开|点选|点|进入|打开|并等待|等待|加载|并确认|确认|核对|检查|查看|回到|返回|切换到底部|切换到|底部)/g, '')
    .replace(/H5/gi, '');
}

export interface IntentMatch {
  page: string;
  /** 页面地图里那个元素的语义名（写回时按它归位，而不是按步骤原话新建一条）。 */
  intent: string;
  anchors: Anchor[];
  fuzzy?: boolean;
  score: number; // 1 = 精确；0~1 = 模糊命中比例
}

/**
 * 在指定页面集合里按意图找锚点：
 *  1) 精确匹配 intent
 *  2) 去掉动作词后精确匹配
 *  3) 模糊包含（短串 ≥4 字且占比 ≥25%，避免「翻转钱包卡片到背面」错配「转钱包」）
 * 返回命中的页面，便于限定作用域与写回。
 */
export function resolveIntent(app: string, intent: string, pages?: string[]): IntentMatch | null {
  const scope = pages && pages.length ? pages : listPages(app);
  const norm = normalizeIntent(intent);

  for (const page of scope) {
    const el = findElement(loadPageMap(app, page), intent);
    if (el) return { page, intent: el.intent, anchors: sortAnchors(el.anchors ?? []), score: 1 };
  }

  if (norm.length >= 2) {
    for (const page of scope) {
      for (const el of loadPageMap(app, page)) {
        if (normalizeIntent(el.intent) === norm) {
          return { page, intent: el.intent, anchors: sortAnchors(el.anchors ?? []), score: 0.9 };
        }
      }
    }
  }

  if (norm.length < 2) return null;
  let best: IntentMatch | null = null;
  for (const page of scope) {
    for (const el of loadPageMap(app, page)) {
      const e = normalizeIntent(el.intent);
      if (e.length < 4) continue;
      if (!norm.includes(e) && !e.includes(norm)) continue;
      const ratio = Math.min(norm.length, e.length) / Math.max(norm.length, e.length);
      if (ratio < 0.25) continue;
      if (!best || ratio > best.score) {
        best = { page, intent: el.intent, anchors: sortAnchors(el.anchors ?? []), fuzzy: true, score: ratio };
      }
    }
  }
  return best;
}

// app 级查找：跨所有页面按意图找锚点（v1 行为，保留给自测/兼容）
export function lookupAnchorsAppWide(app: string, intent: string): Anchor[] {
  return resolveIntent(app, intent)?.anchors ?? [];
}

// ---- 稳定性与操作 ----

const KIND_WEIGHT: Record<AnchorKind, number> = {
  'resource-id': 1,
  desc: 0.96,
  text: 0.92,
  vision: 0.25, // 回放阶段无法自动定位，只能当人工线索
};

// Laplace 平滑 + 类型权重 + 试用期：hits/(hits+misses+1) 会让新锚点一步冲到 0.5，
// 这里做三件事：① 平滑 ② resource-id > desc > text >> vision ③ 样本 <3 次打 0.6 折。
export function stability(a: Anchor): number {
  const base = (a.hits + 1) / (a.hits + a.misses + 2);
  const trial = a.hits + a.misses < 3 ? 0.6 : 1;
  const kind = KIND_WEIGHT[a.kind] ?? 0.9;
  return base * trial * kind;
}

export function sortAnchors(anchors: Anchor[]): Anchor[] {
  return [...anchors].sort((a, b) => stability(b) - stability(a));
}

export function findElement(elements: ElementEntry[], intent: string): ElementEntry | undefined {
  return elements.find((e) => e.intent === intent);
}

export function lookupAnchors(elements: ElementEntry[], intent: string): Anchor[] {
  const e = findElement(elements, intent);
  return e ? sortAnchors(e.anchors) : [];
}

export function upsertElement(elements: ElementEntry[], intent: string, page: string): ElementEntry {
  const existing = findElement(elements, intent);
  if (existing) return existing;
  const entry: ElementEntry = { intent, page, anchors: [] };
  elements.push(entry);
  return entry;
}

export function addAnchor(entry: ElementEntry, kind: AnchorKind, value: string, index?: number): Anchor {
  const found = entry.anchors.find((a) => a.kind === kind && a.value === value && (a.index ?? 0) === (index ?? 0));
  if (found) return found;
  const anchor: Anchor = { kind, value, hits: 0, misses: 0 };
  if (index !== undefined) anchor.index = index;
  entry.anchors.push(anchor);
  return anchor;
}

export function recordHit(entry: ElementEntry, anchor: Anchor): void {
  anchor.hits += 1;
  const now = new Date().toISOString();
  anchor.lastSeen = now;
  entry.lastSeen = now;
}

export function recordMiss(entry: ElementEntry, anchor: Anchor): void {
  anchor.misses += 1;
  entry.lastSeen = new Date().toISOString();
}

// 自愈：给元素追加一个新锚点（只增不改，历史留痕）。返回新锚点。
export function healAnchor(entry: ElementEntry, kind: AnchorKind, value: string, note: string): Anchor {
  const anchor = addAnchor(entry, kind, value);
  // 新锚点先计一次命中（VLM 刚验证过它），note 记录在流程观测里，这里不落 note（ElementEntry 无 note 字段）
  recordHit(entry, anchor);
  return anchor;
}

export function appendObservation(flow: FlowAsset, result: 'pass' | 'fail', note?: string): void {
  flow.observations.push({ ts: new Date().toISOString(), result, note });
}

// ---- 回放结果写回 ----

export interface StepOutcome {
  page: string;
  intent: string;
  /** 页面地图里的元素名；有就按它归位，避免把「点去详情」当成新元素。 */
  pageIntent?: string;
  /** 实际尝试过的锚点（按顺序；命中后剩下的不再尝试）。 */
  tried: Anchor[];
  /** 命中的锚点；没命中则 undefined。 */
  matched?: Anchor;
  /** 这次是否被判定为「无锚点/跳过」，不写 miss。 */
  skipped?: boolean;
}

/**
 * 把一次回放的命中/失效批量写回页面地图。
 * 只对「真正尝试过」的锚点记 miss，避免把没试过的候选冤枉成失效。
 */
export function applyStepOutcomes(app: string, outcomes: StepOutcome[]): { hits: number; misses: number } {
  let hits = 0;
  let misses = 0;
  const byPage = new Map<string, StepOutcome[]>();
  for (const o of outcomes) {
    if (o.skipped) continue;
    byPage.set(o.page, [...(byPage.get(o.page) ?? []), o]);
  }
  for (const [page, list] of byPage) {
    updatePageMap(app, page, elements => {
      for (const o of list) {
        const entryIntent = o.pageIntent ?? o.intent;
        const entry = findElement(elements, entryIntent)
          ?? elements.find((e) => e.anchors?.some((x) => o.matched && x.kind === o.matched.kind && x.value === o.matched.value && (x.index ?? 0) === (o.matched.index ?? 0)))
          ?? upsertElement(elements, entryIntent, page);
        for (const a of o.tried) {
          const anchor = addAnchor(entry, a.kind, a.value, a.index);
          if (o.matched && anchor.kind === o.matched.kind && anchor.value === o.matched.value && (anchor.index ?? 0) === (o.matched.index ?? 0)) {
            recordHit(entry, anchor);
            hits += 1;
          } else {
            recordMiss(entry, anchor);
            misses += 1;
          }
        }
      }
    });
  }
  return { hits, misses };
}
