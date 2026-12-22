import { readBatch } from './readBatch.ts';
// 面板数据组装：把 cases / assets / reports / data / kb 之间的引用关系算出来，
// 供 web 面板直接渲染（不把业务逻辑塞进 HTML）。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  resolveIntent,
  listFlows,
  loadFlow,
  listPages,
  loadPageMap,
  loadIssues,
  stability,
  type FlowAsset,
  type KnownIssue,
} from './assetlib.ts';
import { reportsDir } from './record.ts';
import { shotSummary } from './shotEvidence.ts';
import { loadRoutes } from './routes.ts';
import { describeAction } from './navigation.ts';
import { planReplay } from './replay.ts';
import { standardizeCase } from './standardize.ts';
import { groups, validFunds } from './fundsPlan.ts';
import { sitSpec, replayScope } from './sitPlan.ts';
import { validateCase } from './validate.ts';
import type { CaseFile } from './types.ts';
import { buildCaseReports } from './caseReports.ts';
import { listData, loadData } from './data.ts';
import { kbList, loadKb } from './kb.ts';

const ROOT = process.cwd();
const CASES = join(ROOT, 'cases');
export const ASSETS = process.env.MTEST_ASSETS_DIR ?? join(ROOT, 'assets');

export interface CaseMeta {
  file: string;
  id: string;
  title: string;
  app: string;
  steps: number;
  aiSteps: number;
  assertions: number;
  dataRefs: string[];
  raw?: Record<string, unknown>;
  error?: string;
}

/** 读全部用例文件（一次读盘，后续都从内存取） */
export function listCaseFiles(): CaseMeta[] {
  if (!existsSync(CASES)) return [];
  const out: CaseMeta[] = [];
  for (const f of readdirSync(CASES).filter((n) => n.endsWith('.case.yaml'))) {
    try {
      const raw = parse(readFileSync(join(CASES, f), 'utf8')) as Record<string, unknown>;
      const steps = (raw.steps as Array<Record<string, unknown>>) ?? [];
      const pre = (raw.preconditions as Record<string, unknown>) ?? {};
      const preData = (pre.data as Record<string, unknown>) ?? {};
      const dataRefs = Object.entries(preData)
        .map(([, v]) => String(v ?? ''))
        .filter((v) => v.startsWith('@'));
      const assertions = steps.reduce(
        (n, s) => n + (((s.expect as unknown[]) ?? []).length),
        0,
      );
      out.push({
        file: f,
        id: String(raw.id ?? f.replace('.case.yaml', '')),
        title: String(raw.title ?? ''),
        app: String(raw.app ?? ''),
        steps: steps.length,
        aiSteps: steps.filter((s) => s && typeof s === 'object' && 'ai' in s).length,
        assertions,
        dataRefs,
        raw,
      });
    } catch (e) {
      out.push({
        file: f,
        id: '?',
        title: 'parse error',
        app: '',
        steps: 0,
        aiSteps: 0,
        assertions: 0,
        dataRefs: [],
        error: (e as Error).message,
      });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export function listApps(): string[] {
  const dir = join(ASSETS, 'apps');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory());
}

export interface FlowSummary {
  id: string;
  title: string;
  steps: number;
  assertions: number;
  pages: number;
  observations: number;
  lastResult: string | null;
  dataRefs: string[];
  kbNames: string[];
}

export function flowSummaries(app: string): FlowSummary[] {
  return listFlows(app).map((id) => {
    const f = loadFlow(app, id);
    const last = f?.observations?.[f.observations.length - 1];
    return {
      id,
      title: f?.title ?? '',
      steps: f?.intent_steps?.length ?? 0,
      assertions:
        (f?.assertions?.length ?? 0) +
        (f?.intent_steps ?? []).reduce((n, s) => n + (s.assertions?.length ?? 0), 0),
      pages: f?.pages?.length ?? 0,
      observations: f?.observations?.length ?? 0,
      lastResult: last?.result ?? null,
      dataRefs: Object.values(f?.preconditions?.data ?? {}).map(String).filter((v) => v.startsWith('@')),
      kbNames: (f?.intent_steps ?? [])
        .map((s) => s.input?.keyboard)
        .filter((k): k is string => Boolean(k)),
    };
  });
}

export type PriorCheck = { date:string; source:string; round:number; note:string };

export function manualHistory(app:string): Map<string,PriorCheck[]> {
  const history = new Map<string,PriorCheck[]>();
  if (app !== 'cn.gov.pbc.dcep') return history;
  const path = join(ASSETS,'apps',app,'manual-history.yaml');
  if (!existsSync(path)) return history;
  const batches = parse(readFileSync(path,'utf8'));
  if (!Array.isArray(batches)) throw new Error('历史验收记录格式错误');
  for (const {date,source,round,cases} of batches) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^docs\/[a-z0-9-]+\.md$/.test(source)
        || !Number.isSafeInteger(round) || round < 1 || !cases || typeof cases !== 'object') {
      throw new Error('历史验收记录缺少日期、批次或报告');
    }
    for (const [id,note] of Object.entries(cases)) {
      const list = history.get(id) ?? [];
      if (!/^CASE-\d{3}(-[A-Z0-9]+)?$/.test(id) || typeof note !== 'string' || !note.trim() || list.some(p=>p.round===round)) {
        throw new Error('历史验收记录编号重复或缺少核对依据');
      }
      list.push({date,source,round,note});
      history.set(id,list);
    }
  }
  return history;
}

export interface CaseRow extends CaseMeta {
  priorChecks: PriorCheck[];
  manualChecks: number;
  sitEffect?: string;
  replayScope?: string;
  fundGroup?: 'card'|'phone';
  batchWeb: boolean;
  singleWeb: boolean;
  lastSource?: string;
  lastReplay?: {runId:string; result:string; steps:number; time:string; blocker?:string; failure?:string};
  sedimented: boolean;
  replayErrors: string[];
  flowSteps: number;
  flowAssertions: number;
  runs: number;
  passCount: number;
  failCount: number;
  blockedCount: number;
  lastResult: string | null;
  lastTime: string | null;
}

/** 用例列表 = 用例文件 + 沉淀状态 + 执行统计（面板「用例」页唯一数据源） */
export function caseRows(): CaseRow[] {
  return readBatch(() => buildCaseRows());
}

function buildCaseRows(): CaseRow[] {
  const bundle = buildCaseReports();
  const byId = new Map(bundle.cases.map((c) => [c.caseId, c]));
  const files = listCaseFiles();
  const apps = [...new Set(files.map((f) => f.app).filter(Boolean))];
  const history = new Map(apps.map(app => [app,manualHistory(app)]));
  const flows = new Map<string, FlowSummary>();
  for (const app of apps) for (const f of flowSummaries(app)) flows.set(`${app}/${f.id}`, f);

  return files.map((f) => {
    const flow = flows.get(`${f.app}/${f.id}`);
    const rep = byId.get(f.id);
    const replay=rep?.runs.find(run=>run.source==='replay'&&run.app===f.app);
    // 列表不需要整份 yaml，剥掉 raw 让 /api/cases 保持轻量
    const { raw: _raw, ...light } = f;
    return {
      ...light,
      fundGroup: (['card','phone'] as const).find(g=>groups[g].includes(f.id)&&f.raw&&validFunds(f.raw as unknown as CaseFile,loadFlow(f.app,f.id),g)),
      sitEffect: sitSpec(f.app, f.id)?.effect,
      replayScope: sitSpec(f.app,f.id)?replayScope(f.id):undefined,
      priorChecks: history.get(f.app)?.get(f.id) ?? [],
      manualChecks: (Array.isArray(f.raw?.steps) ? f.raw.steps : []).filter(s =>
        Array.isArray(s?.expect) && s.expect.some((a: {type?: string}) => a?.type === 'manualCheck')).length,
      batchWeb: Array.isArray(f.raw?.tags) && f.raw.tags.includes('batch-web'),
      singleWeb: Array.isArray(f.raw?.tags) && f.raw.tags.some((t: string) => ['batch-web','single-web'].includes(t)),
      lastSource: rep?.runs[0]?.source,
      lastReplay: replay&&{runId:replay.runId,result:replay.result,steps:replay.steps,time:replay.time,blocker:replay.blocker,failure:replay.failure},
      sedimented: Boolean(flow),
      replayErrors: flow ? readiness(f) : ['缺少流程资产'],
      flowSteps: flow?.steps ?? 0,
      flowAssertions: flow?.assertions ?? 0,
      runs: rep?.runs.length ?? 0,
      passCount: rep?.passCount ?? 0,
      failCount: rep?.failCount ?? 0,
      blockedCount: rep?.blockedCount ?? 0,
      lastResult: rep?.lastResult ?? null,
      lastTime: rep?.lastTime ?? null,
    };
  });
}

function readiness(meta: CaseMeta): string[] {
  try {
    if (!validateCase(meta.raw).ok) return ['用例格式错误'];
    const group=(['card','phone'] as const).find(g=>groups[g].includes(meta.id));
    if(group&&meta.raw&&validFunds(meta.raw as unknown as CaseFile,loadFlow(meta.app,meta.id),group))
      return ['仅限批量回归的资金往返组，需核实本轮额度，禁止单条扣款'];
    return standardizeCase(meta.raw as unknown as CaseFile).replayErrors;
  } catch {
    return ['用例或流程无法解析'];
  }
}

export interface DataRefIndex {
  byId: Record<string, { cases: string[]; flows: string[] }>;
}

/** 测试数据被谁引用：扫用例 preconditions.data + 流程 preconditions.data */
export function dataRefIndex(): DataRefIndex {
  const index: DataRefIndex = { byId: {} };
  const add = (ref: string, kind: 'cases' | 'flows', owner: string) => {
    const id = ref.replace(/^@/, '').split('.').slice(0, -1).join('.');
    index.byId[id] ??= { cases: [], flows: [] };
    if (!index.byId[id][kind].includes(owner)) index.byId[id][kind].push(owner);
  };
  for (const c of listCaseFiles()) for (const r of c.dataRefs) add(r, 'cases', c.id);
  for (const app of listApps()) {
    for (const f of flowSummaries(app)) for (const r of f.dataRefs) add(r, 'flows', f.id);
  }
  return index;
}

export interface CaseDetail {
  priorChecks: PriorCheck[];
  routes: string[][];
  case: CaseMeta;
  flow: FlowAsset | null;
  flowSummary: FlowSummary | null;
  replayErrors: string[];
  pages: string[];
  kb: string[];
  data: { key: string; ref: string; id: string; field: string; resolved: string | null; item: Record<string, unknown> | null }[];
  issues: KnownIssue[];
  runs: { runId: string; result: string; time: string; steps: number }[];
}

/** 用例详情：把 流程 / 页面 / 键盘表 / 数据 / 坑 / 执行 串成一条调用链 */
export function caseDetail(caseId: string): CaseDetail | null {
  const meta = listCaseFiles().find((c) => c.id === caseId);
  if (!meta) return null;
  const app = meta.app;
  const flow = app ? loadFlow(app, caseId) : null;
  const plan = flow ? planReplay(app, caseId) : undefined;
  const summary = app ? (flowSummaries(app).find((f) => f.id === caseId) ?? null) : null;
  const preData = ((meta.raw?.preconditions as Record<string, unknown>)?.data ?? {}) as Record<string, unknown>;
  const allData = loadData();
  const data = Object.entries(preData).map(([key, v]) => {
    const ref = String(v ?? '');
    const id = ref.replace(/^@/, '').split('.').slice(0, -1).join('.');
    const field = ref.split('.').at(-1) ?? '';
    const item = allData.find((d) => d.id === id) ?? null;
    const rawValue = item ? ((item.fields as Record<string, unknown>)[field] ?? null) : null;
    const shown = rawValue == null ? null : /^(amount|table|screen|walletLevel)$/.test(field) ? String(rawValue) : '••••';
    return { key, ref: ref.startsWith('@') ? ref : '••••', id, field: ref.startsWith('@') ? field : '', resolved: shown, item: item ? { verified: !!item.verified } : null };
  });
  const inferredPages = (() => {
    const fromFlow = flow?.pages ?? [];
    if (fromFlow.length || !app) return fromFlow;
    const found = new Set<string>();
    for (const st of flow?.intent_steps ?? []) {
      const hit = resolveIntent(app, st.intent);
      if (hit) found.add(hit.page);
    }
    return [...found];
  })();
  const issues = app ? loadIssues(app).filter((i) => {
    const sc = i.scopes ?? ['global'];
    return sc.includes('global') || sc.includes(`flow:${caseId}`) ||
      sc.some((s) => s.startsWith('page:') && (flow?.pages ?? []).includes(s.slice(5)));
  }) : [];
  const bundle = buildCaseReports();
  const rep = bundle.cases.find((c) => c.caseId === caseId);
  return {
    case: meta,
    priorChecks: manualHistory(app).get(caseId) ?? [],
    routes: plan?.ok ? plan.steps.map(s => s.path ? [s.path[0].from, ...s.path.map(link => link.to)] : []) : [],
    flow,
    flowSummary: summary,
    replayErrors: flow ? readiness(meta) : ['缺少流程资产'],
    pages: inferredPages,
    kb: [...new Set((flow?.intent_steps ?? []).map((s) => s.input?.keyboard).filter((k): k is string => Boolean(k)))],
    data,
    issues,
    runs: (rep?.runs ?? []).map((r) => ({ runId: r.runId, result: r.result, time: r.time, steps: r.steps })),
  };
}

const hkDate = (date: Date) => date.toLocaleDateString('sv-SE', {timeZone:'Asia/Hong_Kong'});

export function dailyActivity(history: {time:string; caseId:string}[], now = new Date()) {
  const date = hkDate(now);
  const today = new Set<string>(), previous = new Set<string>();
  let runs = 0;
  for (const entry of history) {
    if (!Number.isFinite(Date.parse(entry.time))) continue;
    const when = hkDate(new Date(entry.time));
    if (when < date) previous.add(entry.caseId);
    if (when === date) { today.add(entry.caseId); runs++; }
  }
  return {date, runs, cases:today.size, first:[...today].filter(id => !previous.has(id)).length};
}

export interface Overview {
  today: ReturnType<typeof dailyActivity>;
  bySource: ReturnType<typeof buildCaseReports>['bySource'];
  summary: { withPrior:number; onlyPrior:number; cases: number; sedimented: number; executed: number; notRun: number; pass: number; fail: number; blocked: number; runs: number; passRate: number };
  recent: { runId: string; caseId: string; name: string; result: string; time: string; steps: number }[];
  blockers: { caseId: string; title: string; reason: string; result: string; time: string }[];
  anchorHealth: { total: number; shaky: number; untested: number; exercised: number; neverFailed: number; worst: { page: string; intent: string; kind: string; value: string; rate: number; hits: number; misses: number }[] };
  dataHealth: { items: number; untagged: number; unverified: number };
}

export function overview(): Overview {
  const rows = caseRows();
  const bundle = buildCaseReports();
  const executed = bundle.cases.filter((c) => c.runs.length > 0).length;
  const pass = rows.filter((r) => r.lastResult === 'pass').length;
  const fail = rows.filter((r) => r.lastResult === 'fail').length;
  const blocked = rows.filter((r) => r.lastResult === 'blocked').length;
  const runs = bundle.cases.reduce((n, c) => n + c.runs.length, 0);
  const rated = pass + fail + blocked;

  const history = bundle.cases
    .flatMap((c) => c.runs.map((r) => ({ runId: r.runId, caseId: c.caseId, name: c.title, result: r.result, time: r.time, steps: r.steps })))
    .sort((a, b) => (a.time < b.time ? 1 : -1));
  const recent = history.slice(0, 8);

  const blockers: Overview['blockers'] = [];
  for (const r of rows.filter((x) => x.lastResult === 'blocked' || x.lastResult === 'fail')) {
    const run = bundle.cases.find((c) => c.caseId === r.id)?.runs?.[0];
    let reason = '';
    if (run) {
      try {
        const steps = JSON.parse(readFileSync(join(reportsDir(), run.runId, 'steps.json'), 'utf8'));
        const bad = [...steps].reverse().find((s: { status?: string }) => s.status === 'blocked' || s.status === 'fail');
        reason = String(bad?.note ?? JSON.parse(readFileSync(join(reportsDir(), run.runId, 'meta.json'), 'utf8')).reason ?? '').split(/[。;\n]/)[0].slice(0, 80);
      } catch { /* 报告缺失就算了 */ }
    }
    blockers.push({ caseId: r.id, title: r.title, reason, result:r.lastResult!, time: r.lastTime ?? '' });
  }

  const worst: Overview['anchorHealth']['worst'] = [];
  let total = 0;
  let shaky = 0;
  let untested = 0;
  let exercised = 0;
  let neverFailed = 0;
  for (const app of listApps()) {
    for (const page of listPages(app)) {
      for (const el of loadPageMap(app, page)) {
        for (const a of el.anchors ?? []) {
          total++;
          const used = (a.hits ?? 0) + (a.misses ?? 0);
          if (used === 0) { untested++; continue; }
          exercised++;
          const rate = used ? (a.hits ?? 0) / used : 0;
          if ((a.misses ?? 0) === 0) { neverFailed++; continue; }
          if (rate < 0.6) shaky++;
          worst.push({ page, intent: el.intent, kind: a.kind, value: a.value, rate, hits: a.hits, misses: a.misses });
        }
      }
    }
  }
  worst.sort((a, b) => a.rate - b.rate);

  const items = listData();
  return {
    today: dailyActivity(history),
    bySource: bundle.bySource,
    summary: {
      cases: rows.length,
      withPrior: rows.filter(r => r.priorChecks.length).length,
      onlyPrior: rows.filter(r => r.priorChecks.length && !r.runs).length,
      sedimented: rows.filter((r) => r.sedimented).length,
      executed,
      notRun: rows.length - executed,
      pass, fail, blocked, runs,
      passRate: rated ? Math.round((pass / rated) * 100) : 0,
    },
    recent,
    blockers: blockers.sort((a,b)=>b.time.localeCompare(a.time)).slice(0, 12),
    anchorHealth: { total, shaky, untested, exercised, neverFailed, worst: worst.sort((a, b) => a.rate - b.rate).slice(0, 6) },
    dataHealth: {
      items: items.length,
      untagged: items.filter((d) => !(d.tags ?? []).length).length,
      unverified: items.filter((d) => !d.verified).length,
    },
  };
}

// 同时兼容尚未记录截图数量的旧版报告。只统计指向本地文件的步骤。
function countShots(runId: string, expected:number) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(runId)) return shotSummary('',[],expected);
  const dir = join(reportsDir(),runId);
  try {
    const steps = JSON.parse(readFileSync(join(dir,'steps.json'),'utf8'));
    return shotSummary(dir,steps,expected);
  } catch { return shotSummary(dir,[],expected); }
}

export interface TimelineDay {
  date: string;
  runs: ({ runId: string; caseId: string; name: string; result: string; time: string; source: string } & ReturnType<typeof shotSummary>)[];
}

export function timeline(): TimelineDay[] {
  const bundle = buildCaseReports();
  const all = bundle.cases.flatMap((c) =>
    c.runs.map((r) => ({ source:r.source, ...countShots(r.runId,r.steps), runId: r.runId, caseId: c.caseId, name: c.title, result: r.result, time: r.time })),
  );
  const days = new Map<string, TimelineDay['runs']>();
  for (const r of all.sort((a, b) => (a.time < b.time ? 1 : -1))) {
    const d = Number.isNaN(Date.parse(r.time)) ? 'unknown'
      : hkDate(new Date(r.time));
    if (!days.has(d)) days.set(d, []);
    days.get(d)!.push(r);
  }
  return [...days.entries()].map(([date, runs]) => ({ date, runs }));
}

export interface KbGroup {
  screen: string;
  active: boolean;
  maps: {
    app: string;
    name: string;
    keys: number;
    path: string;
    updated: string;
    usedBy: string[];
    layout: { label: string; x: number; y: number; row: number; col: number }[];
  }[];
}

/** 键盘表按分辨率分组：最新修改的分辨率视为当前机型，其余标历史 */
export function kbGroups(): KbGroup[] {
  const list = kbList();
  if (!list.length) return [];
  const withTime = list.map((k) => {
    const path = join(ASSETS, 'kb', k.app, `${k.name}@${k.screen}.yaml`);
    let updated = '';
    try { updated = statSync(path).mtime.toISOString(); } catch { /* ignore */ }
    return { ...k, path, updated };
  });
  const latest = withTime
    .map((k) => k.screen)
    .sort((a, b) => {
      const ta = withTime.find((x) => x.screen === a)?.updated ?? '';
      const tb = withTime.find((x) => x.screen === b)?.updated ?? '';
      return ta < tb ? 1 : -1;
    })[0];
  const usedBy = new Map<string, string[]>();
  for (const app of listApps()) {
    for (const f of flowSummaries(app)) {
      for (const kbName of f.kbNames) {
        const key = `${app}/${kbName}`;
        if (!usedBy.has(key)) usedBy.set(key, []);
        usedBy.get(key)!.push(f.id);
      }
    }
  }
  const byScreen = new Map<string, KbGroup>();
  for (const k of withTime) {
    const map = loadKb(k.app, k.name, k.screen);
    const keys = Object.entries(map?.keys ?? {}).map(([label, [x, y]]) => ({ label, x, y, row: 0, col: 0 }));
    // 键位按 y 分行、按 x 排序，前端据此画网格
    const rows = [...new Set(keys.map((g) => g.y))].sort((a, b) => a - b);
    for (const g of keys) {
      g.row = rows.indexOf(g.y);
      g.col = keys.filter((o) => o.y === g.y && o.x < g.x).length;
    }
    if (!byScreen.has(k.screen)) byScreen.set(k.screen, { screen: k.screen, active: k.screen === latest, maps: [] });
    byScreen.get(k.screen)!.maps.push({
      app: k.app,
      name: k.name,
      keys: k.keys,
      path: k.path.replace(ROOT + '\\', '').replace(/\\/g, '/'),
      updated: k.updated,
      usedBy: usedBy.get(`${k.app}/${k.name}`) ?? [],
      layout: keys.sort((a, b) => a.row - b.row || a.col - b.col),
    });
  }
  return [...byScreen.values()].sort((a, b) => (a.active === b.active ? a.screen.localeCompare(b.screen) : a.active ? -1 : 1));
}


export interface PageRow {
  app: string;
  name: string;
  intents: number;
  anchors: number;
  shaky: number;
}

/** 页面清单（资产页「页面锚点」用） */
export function pagesByApp(): PageRow[] {
  const out: PageRow[] = [];
  for (const app of listApps()) {
    for (const name of listPages(app)) {
      const els = loadPageMap(app, name);
      const anchors = els.reduce((n, e) => n + (e.anchors?.length ?? 0), 0);
      const shaky = els.reduce(
        (n, e) => n + (e.anchors ?? []).filter((a) => (a.hits ?? 0) + (a.misses ?? 0) > 0 && stability(a) < 0.6).length,
        0,
      );
      out.push({ app, name, intents: els.length, anchors, shaky });
    }
  }
  return out.sort((a, b) => a.app.localeCompare(b.app) || a.name.localeCompare(b.name));
}

/** 共用路径的引用统计取自回放计划，包含自动补齐的中间页面。 */
export function routeGroups() {
  return readBatch(() => listApps().filter(app => existsSync(join(ASSETS, 'apps', app, 'routes.yaml'))).map(app => {
    try {
      const book = loadRoutes(app);
      const usage = new Map<string, Set<string>>();
      for (const id of listFlows(app)) {
        const flow = loadFlow(app, id);
        if (!flow?.preconditions?.startPage) continue;
        const plan = planReplay(app, id);
        if (!plan.ok) continue;
        for (const step of plan.steps) for (const link of step.path ?? []) {
          const key = link.from + '/' + link.to;
          if (!usage.has(key)) usage.set(key, new Set());
          usage.get(key)!.add(id);
        }
      }
      return { app, pages: Object.keys(book.pages).length, links: book.links.map(link => ({
        from: link.from, to: link.to, actions: link.actions.map(describeAction),
        usedBy: Array.from(usage.get(link.from + '/' + link.to) ?? []),
      })) };
    } catch (e) {
      return { app, pages: 0, links: [], error: (e as Error).message };
    }
  }));
}
