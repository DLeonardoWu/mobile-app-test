import { findPath, loadRoutes, isPage, type Routes } from './routes.ts';
import { readBatch } from './readBatch.ts';
// 语义重放与沉淀：流程资产 → 重放计划（锚点候选按稳定性排序）→ 执行后写回资产库。
// 这是「语义资产」取代「确定性脚本」的核心：重放用资产库记忆（锚点优先），失效才回退 VLM；
// 执行结果沉淀回资产库（命中/失效统计 + 观测 + 自愈新锚点），让资产越用越准。
import { sectionFlow } from './sections.ts';
import type { Anchor, Assertion, FlowAsset, FlowInput, FlowStep } from './assetlib.ts';
import {
  addAnchor, appendObservation, listPages, loadFlow, loadPageMap, recordHit, recordMiss, resolveIntent,
  saveFlow, updatePageMap, sortAnchors, upsertElement,
} from './assetlib.ts';

export interface ReplayStepPlan {
  index: number;
  path?: Routes['links'];
  actions?: FlowStep['actions'];
  waitAfter?: FlowStep['waitAfter'];
  assertOnly?: boolean;
  unsupported?: string;
  fuzzy?: boolean;
  intent: string;
  page?: string;
  /** 页面地图里的元素名（写回归位用）。 */
  pageIntent?: string;
  anchors: Anchor[];
  source: 'bound' | 'scoped' | 'app' | 'none';
  needsExploration: boolean;
  /** 兼容旧字段：是否有可用锚点。 */
  matched: boolean;
  /** 只有 vision 锚点：回放无法自动定位，只能当人工线索。 */
  visionOnly: boolean;
  input?: FlowInput;
  assertions: Assertion[];
  timeoutMs?: number;
  action?: FlowStep['action'];
}

export type PlanResult =
  | {
      ok: true;
      flow: FlowAsset;
      routes?: Routes;
      steps: ReplayStepPlan[];
      needsExploration: string[];
      /** 兼容旧流程：流程级末态断言。 */
      finalAssertions: Assertion[];
    }
  | { ok: false; message: string };

// 生成重放计划：优先用步骤上已绑定的锚点；没有才按意图在页面范围内反查。
export function planReplay(app: string, flowId: string): PlanResult {
  return readBatch(() => buildPlanReplay(app, flowId));
}

export function buildPlanReplay(app: string, flowId: string, flow = sectionFlow(app, flowId) ?? loadFlow(app, flowId)): PlanResult {
  if (!flow) return { ok: false, message: `找不到流程 ${flowId}（app ${app}）` };
  if (flow.app !== app || flow.id !== flowId || !Array.isArray(flow.intent_steps)
    || flow.intent_steps.some(s => !s || typeof s.intent !== 'string' || !s.intent.trim()
      || (s.anchors !== undefined && (!Array.isArray(s.anchors) || s.anchors.some(a => !a))))) {
    return { ok: false, message: '流程标识不匹配或步骤格式无效' };
  }
  const needsExploration: string[] = [];
  const paths = new Map<number, Routes['links']>();
  let routes: Routes | undefined;
  const initial = flow.preconditions?.startPage;
  if (initial !== undefined || flow.intent_steps.some(s => s.toPage !== undefined)) {
    try {
      routes = loadRoutes(app);
      if (!isPage(initial) || !Object.hasOwn(routes.pages, initial)) throw new Error('起始页面未登记');
      let current: string = initial;
      for (const [index, step] of flow.intent_steps.entries()) {
        if (step.toPage === undefined) {
          if (!step.assertOnly && (!Array.isArray(step.actions) || !step.actions.every(a => a.type === 'wait'))) {
            throw new Error(`第 ${index + 1} 步：路由流程只允许目标页、等待或独立断言`);
          }
          continue;
        }
        if (!isPage(step.toPage) || step.actions !== undefined || step.action || step.input || step.assertOnly || step.anchors?.length) {
          throw new Error(`第 ${index + 1} 步：目标页无效或混用其他动作`);
        }
        paths.set(index, findPath(routes, current, step.toPage));
        current = step.toPage;
      }
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }
  const flowPages = flow.pages ?? [];

  const steps: ReplayStepPlan[] = flow.intent_steps.map((s, i) => {
    const path = paths.get(i);
    const independent = !!path || s.actions !== undefined || !!s.action || s.assertOnly || s.input?.before === 'none';
    let fuzzy = false;
    let anchors: Anchor[] = sortAnchors(s.anchors ?? []);
    // 步骤上写的页面只有在 flow.pages 里才算数：否则它会变成一个过期的搜索范围
    let page = s.page && (!flowPages.length || flowPages.includes(s.page)) ? s.page : undefined;
    let pageIntent: string | undefined;
    let source: ReplayStepPlan['source'] = anchors.length ? 'bound' : 'none';

    if (!anchors.length && !independent) {
      // 页面范围：先单页，再流程声明的页面。
      // 只在流程没有声明任何页面时才退到全 app——否则「支付密码」会被绑到别的页面去。
      const scopedPages = page ? [page] : flowPages;
      const hit = resolveIntent(app, s.intent, scopedPages);
      if (hit) {
        fuzzy = !!hit.fuzzy;
        anchors = hit.anchors;
        page = page ?? hit.page;
        pageIntent = hit.intent;
        source = scopedPages.length ? 'scoped' : 'app';
      }
    }

    // 绑定在步骤上的锚点可能是旧的：用页面地图里的实时统计覆盖，别拿过期 hits 排序
    if (anchors.length) anchors = hydrateAnchors(app, page, anchors);
    if (independent) anchors = [];
    const visionOnly = anchors.length > 0 && anchors.every(a => a.kind === 'vision');
    const explore = !independent && (!anchors.length || visionOnly || fuzzy);
    if (explore) needsExploration.push(s.intent);
    return {
      index: i,
      path, actions: path ? path.flatMap(link => link.actions) : s.actions, waitAfter: s.waitAfter,
      assertOnly: s.assertOnly, unsupported: s.unsupported, fuzzy,
      intent: s.intent,
      page,
      pageIntent,
      anchors,
      source,
      needsExploration: explore,
      matched: !explore,
      visionOnly,
      input: s.input,
      assertions: s.assertions ?? [],
      timeoutMs: s.timeoutMs,
      action: s.action,
    };
  });

  return { ok: true, flow, routes, steps, needsExploration, finalAssertions: flow.assertions ?? [] };
}

/**
 * 把计划里解析出来的锚点固化到流程步骤上（一次性绑定）。
 * 绑定后回放不再依赖中文意图匹配——这是「让资产越跑越稳」的关键一步。
 */
export function bindFlow(
  app: string, flowId: string, opts: { force?: boolean } = {},
): { ok: boolean; bound: number; missing: string[]; message?: string } {
  const flow = loadFlow(app, flowId);
  if (!flow) return { ok: false, bound: 0, missing: [], message: `找不到流程 ${flowId}（app ${app}）` };
  const candidate = structuredClone(flow);
  if (opts.force) {
    // 重新绑定：清掉旧锚点和「不在 flow.pages 里的旧页面归属」，
    // 避免上一版错绑的锚点/页面一直被带着。
    const declared = new Set(flow.pages ?? []);
    for (const s of candidate.intent_steps) {
      delete s.anchors;
      if (s.page && !declared.has(s.page)) delete s.page;
    }
  }
  const plan = readBatch(() => buildPlanReplay(app, flowId, candidate));
  if (!plan.ok) return { ok: false, bound: 0, missing: [], message: plan.message };
  let bound = 0;
  const missing: string[] = [];
  plan.steps.forEach((s, i) => {
    const step = plan.flow.intent_steps[i];
    if (!step) return;
    if (step.toPage || step.actions || step.action || step.assertOnly) return;
    if (s.fuzzy || s.visionOnly) { missing.push(step.intent); return; }
    if (step.input?.before === 'none') { delete step.anchors; return; }
    if (step.anchors?.length) {
      bound += 1;
      return;
    }
    if (s.anchors.length) {
      step.anchors = s.anchors.map((a) => ({ kind: a.kind, value: a.value, hits: a.hits ?? 0, misses: a.misses ?? 0, ...(a.index !== undefined ? { index: a.index } : {}) }));
      if (s.page) {
        step.page = step.page ?? s.page;
        // 反哺：这一页确实是流程经过的页面，补进 pages，下次搜索范围更准
        const pages = plan.flow.pages ?? [];
        if (!pages.includes(s.page)) plan.flow.pages = [...pages, s.page];
      }
      bound += 1;
    } else {
      missing.push(step.intent);
    }
  });
  if (opts.force && missing.length) return { ok: false, bound: 0, missing, message: '重新绑定不完整，原流程已保留' };
  saveFlow(plan.flow);
  return { ok: true, bound, missing };
}

// 用页面地图里的实时锚点替换流程里绑定的旧副本（命中率会随回放变化）
function hydrateAnchors(app: string, page: string | undefined, bound: Anchor[]): Anchor[] {
  const pages = page ? [page] : listPages(app);
  const live: Anchor[] = [];
  for (const a of bound) {
    let found: Anchor | undefined;
    for (const p of pages) {
      const el = loadPageMap(app, p).find((e) => (e.anchors ?? []).some((x) => x.kind === a.kind && x.value === a.value && (x.index ?? 0) === (a.index ?? 0)));
      found = el?.anchors.find((x) => x.kind === a.kind && x.value === a.value && (x.index ?? 0) === (a.index ?? 0));
      if (found) break;
    }
    live.push(found ?? a);
  }
  return sortAnchors(live);
}

// 沉淀一步：把「意图 → 用到的锚点 → 命中/失效」写回页面地图
export function sedimentStep(
  app: string, page: string, intent: string, kind: Anchor['kind'], value: string, hit: boolean, index?: number,
): void {
  updatePageMap(app, page, elements => {
    const entry = upsertElement(elements, intent, page);
    const anchor = addAnchor(entry, kind, value, index);
    if (hit) recordHit(entry, anchor);
    else recordMiss(entry, anchor);
  });
}

// 沉淀一次流程执行结果：追加观测（留痕），写回流程资产
export function sedimentFlow(flow: FlowAsset, result: 'pass' | 'fail', note?: string): void {
  appendObservation(flow, result, note);
  saveFlow(flow);
}
