// 语义重放与沉淀：流程资产 → 重放计划（锚点候选按稳定性排序）→ 执行后写回资产库。
// 这是「语义资产」取代「确定性脚本」的核心：重放用资产库记忆（锚点优先），失效才回退 VLM；
// 执行结果沉淀回资产库（命中/失效统计 + 观测 + 自愈新锚点），让资产越用越准。
import type { Anchor, FlowAsset } from './assetlib.ts';
import {
  addAnchor, appendObservation, loadFlow, loadPageMap, lookupAnchorsAppWide,
  recordHit, recordMiss, saveFlow, savePageMap, upsertElement,
} from './assetlib.ts';

export interface ReplayStepPlan {
  intent: string;
  var?: string;
  anchors: Anchor[]; // 按稳定性排序的候选（空 = 需 VLM 探索）
  matched: boolean;
}

export type PlanResult =
  | { ok: true; flow: FlowAsset; steps: ReplayStepPlan[]; needsExploration: string[] }
  | { ok: false; message: string };

// 生成重放计划：把流程的每个意图步骤，解析成「该用哪些锚点去试」
export function planReplay(app: string, flowId: string): PlanResult {
  const flow = loadFlow(app, flowId);
  if (!flow) return { ok: false, message: `找不到流程 ${flowId}（app ${app}）` };
  const needsExploration: string[] = [];
  const steps: ReplayStepPlan[] = flow.intent_steps.map((s) => {
    const anchors = lookupAnchorsAppWide(app, s.intent);
    if (anchors.length === 0) needsExploration.push(s.intent);
    return { intent: s.intent, var: s.var, anchors, matched: anchors.length > 0 };
  });
  return { ok: true, flow, steps, needsExploration };
}

// 沉淀一步：把「意图 → 用到的锚点 → 命中/失效」写回页面地图
export function sedimentStep(
  app: string, page: string, intent: string, kind: Anchor['kind'], value: string, hit: boolean,
): void {
  const elements = loadPageMap(app, page);
  const entry = upsertElement(elements, intent, page);
  const anchor = addAnchor(entry, kind, value);
  if (hit) recordHit(entry, anchor);
  else recordMiss(entry, anchor);
  savePageMap(app, page, elements);
}

// 沉淀一次流程执行结果：追加观测（留痕），写回流程资产
export function sedimentFlow(flow: FlowAsset, result: 'pass' | 'fail', note?: string): void {
  appendObservation(flow, result, note);
  saveFlow(flow);
}
