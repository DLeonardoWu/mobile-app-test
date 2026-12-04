// 语义资产库：独立的、可共享的、增量丰富的一份「经验」存储。
// 与用例（cases）分开存：默认 ./assets，可用 MTEST_ASSETS_DIR 指向别处（如单独 git 仓库做团队共享）。
// 资产不是脚本，是「意图 → 锚点候选（带稳定性）→ 断言 → 前置 → 观测」。
// 它反哺两件事：① 案例标准化的依据（意图能不能匹配到已知元素）② 有限度自愈（锚点失效时换候选/VLM 重定位写回）。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

export type AnchorKind = 'resource-id' | 'text' | 'desc' | 'vision';

export interface Anchor {
  kind: AnchorKind;
  value: string;
  hits: number;
  misses: number;
  lastSeen?: string;
}

export interface ElementEntry {
  intent: string; // 语义名，如「搜索框」「保存按钮」
  page: string;
  anchors: Anchor[];
  lastSeen?: string;
}

export interface Assertion {
  fact: 'text_visible' | 'text_absent' | 'element_present' | 'value_equals' | 'activity_equals';
  value?: string;
  id?: string;
}

export interface FlowStep {
  intent: string;
  var?: string;
}

export interface Observation {
  ts: string;
  result: 'pass' | 'fail';
  note?: string; // 失效原因 / 自愈记录 / 人工确认
}

export interface FlowAsset {
  id: string;
  app: string;
  title?: string;
  intent_steps: FlowStep[];
  assertions: Assertion[];
  preconditions: Record<string, unknown>;
  observations: Observation[];
  // 这个流程会经过的页面（用于按需加载页面锚点 + 页面级坑）
  pages?: string[];
}

// 已知坑 / bad cases：某个 app 在真机上踩过的坑（前置条件、输入、安全控件、UI 陷阱、环境等）。
// 和锚点资产一起共享：下次做同类用例前先看这些，能少走弯路。
export interface KnownIssue {
  id: string;
  category: 'precondition' | 'input' | 'navigation' | 'security' | 'ui' | 'environment' | 'other';
  symptom: string;
  workaround: string;
  confidence?: 'confirmed' | 'observed';
  date?: string;
  // 作用域：global / page:<名> / flow:<id> / kb:<名>。测试某流程时只加载 global + flow:<id>（+相关 page）的坑。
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

function writeYaml(path: string, data: unknown): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, stringify(data), 'utf8');
}

export function loadPageMap(app: string, page: string): ElementEntry[] {
  const p = pagePath(app, page);
  if (!existsSync(p)) return [];
  try {
    return (parse(readFileSync(p, 'utf8')) as { elements?: ElementEntry[] }).elements ?? [];
  } catch {
    return [];
  }
}

export function savePageMap(app: string, page: string, elements: ElementEntry[]): void {
  writeYaml(pagePath(app, page), { page, elements });
}

export function loadFlow(app: string, id: string): FlowAsset | null {
  const p = flowPath(app, id);
  if (!existsSync(p)) return null;
  try {
    return parse(readFileSync(p, 'utf8')) as FlowAsset;
  } catch {
    return null;
  }
}

export function saveFlow(flow: FlowAsset): void {
  writeYaml(flowPath(flow.app, flow.id), flow);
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
  writeYaml(issuePath(app), { issues });
}

export function upsertIssue(app: string, issue: KnownIssue): void {
  const issues = loadIssues(app);
  const i = issues.findIndex((x) => x.id === issue.id);
  if (i >= 0) issues[i] = { ...issues[i], ...issue };
  else issues.push(issue);
  saveIssues(app, issues);
}

export function listFlows(app: string): string[] {
  const dir = join(appDir(app), 'flows');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, ''));
}

export function listPages(app: string): string[] {
  const dir = join(appDir(app), 'pages');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, ''));
}

// app 级查找：跨所有页面按意图找锚点（v1 不要求流程步骤显式声明页面）
export function lookupAnchorsAppWide(app: string, intent: string): Anchor[] {
  for (const page of listPages(app)) {
    const anchors = lookupAnchors(loadPageMap(app, page), intent);
    if (anchors.length > 0) return anchors;
  }
  return [];
}

// ---- 稳定性与操作 ----

// Laplace 平滑：hits/(hits+misses+1)。新锚点初始分数 0，命中一次即上升。
export function stability(a: Anchor): number {
  return a.hits / (a.hits + a.misses + 1);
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

export function addAnchor(entry: ElementEntry, kind: AnchorKind, value: string): Anchor {
  const found = entry.anchors.find((a) => a.kind === kind && a.value === value);
  if (found) return found;
  const anchor: Anchor = { kind, value, hits: 0, misses: 0 };
  entry.anchors.push(anchor);
  return anchor;
}

export function recordHit(entry: ElementEntry, anchor: Anchor): void {
  anchor.hits += 1;
  anchor.lastSeen = new Date().toISOString();
  entry.lastSeen = new Date().toISOString();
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
