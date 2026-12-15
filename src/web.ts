// 本地面板（v2）：总览 / 用例（含调用链）/ 资产（页面·键盘表·已知坑）/ 数据 / 报告。
import { fork } from 'node:child_process';
import { BatchError, batchMarkdown, listBatches, loadBatch, requestStop, validateSelection, type Selection } from './batch.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, isAbsolute } from 'node:path';
import { parse } from 'yaml';
import { listFlows, listPages, loadFlow, loadPageMap, loadIssues } from './assetlib.ts';
import { loadRun, reportsDir } from './record.ts';
import { listData, listTags } from './data.ts';
import { buildCaseReports } from './caseReports.ts';
import { coverage } from './coverage.ts';
import { caseDetail, caseRows, dataRefIndex, kbGroups, listApps, overview, pagesByApp, routeGroups, timeline } from './panel.ts';

const ROOT = process.cwd();
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const PUBLIC_FIELDS = new Set(['amount', 'walletLevel', 'screen', 'table']);

function publicField(key: string, value: string): string {
  if (PUBLIC_FIELDS.has(key)) return value;
  if (['boundCardCount', 'autoTopupCount', 'quickPayCount'].includes(key) && /^(0|[1-9]\d{0,2})$/.test(value)) return value;
  if (key === 'walletCheckedAt' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return '••••';
}

function publicJson(this: Record<string, unknown>, key: string, value: unknown): unknown {
  if (key === 'data' && value && !Array.isArray(value) && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('@') ? v : '••••']));
  }
  if (typeof value !== 'string') return value;
  if (key === 'value' && (this.type || this.action === 'fill') && !this.fact) return '••••';
  if (/pwd|password|cardNo|idCard|phone|serial|walletId|loginCode|smsCode/i.test(key) && !value.startsWith('@')) return '••••';
  if (['note', 'name', 'reason', 'symptom', 'workaround', 'title', 'intent', 'ai'].includes(key)) {
    return value.replace(/\d{11,}[Xx]?/g, '••••').replace(/(密码|验证码|口令)\s*[:：=]?\s*[A-Za-z0-9@!#$%._-]{3,}/g, '$1••••');
  }
  return value;
}

function listReports(): unknown[] {
  const dir = reportsDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => existsSync(join(dir, n, 'meta.json')))
    .map((n) => {
      try {
        const m = JSON.parse(readFileSync(join(dir, n, 'meta.json'), 'utf8'));
        return { runId: m.runId ?? n, name: m.name ?? m.assetId ?? n, app: m.app ?? '', result: m.result ?? '?', steps: m.steps ?? 0, time: m.startedAt ?? '' };
      } catch {
        return { runId: n, assetId: '', result: '?', time: '' };
      }
    })
    .sort((a: { time?: string }, b: { time?: string }) => ((a.time ?? '') < (b.time ?? '') ? 1 : -1));
}

// 按流程组装最小上下文包（与 commands/context.ts 同逻辑，供面板复用）
function buildContext(app: string, flowId?: string): unknown {
  const flow = flowId ? loadFlow(app, flowId) : null;
  const pages = (flow && (flow as { pages?: string[] }).pages) ?? listPages(app);
  const issues = loadIssues(app).filter((i) => {
    const sc = i.scopes ?? ['global'];
    if (sc.includes('global')) return true;
    if (flowId && sc.includes(`flow:${flowId}`)) return true;
    if (sc.some((s) => s.startsWith('page:') && pages.includes(s.slice(5)))) return true;
    return sc.some((s) => s.startsWith('kb:'));
  });
  return { app, flow, pages, issues };
}

function sendJson(res: ServerResponse, data: unknown, code = 200): void {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data, publicJson));
}

// 常规切页复用短缓存，手动刷新时只重读当前页面需要的数据。
const cache = new Map<string, { t: number; v: unknown }>();
function readCached<T>(key: string, ttlMs: number, fn: () => T, refresh: boolean): T {
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.t < ttlMs) return hit.v as T;
  const v = fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

function serveFile(res: ServerResponse, path: string, ct: string): void {
  if (!existsSync(path)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': ct });
  res.end(readFileSync(path));
}

async function batchPost(req: IncomingMessage, res: ServerResponse, path: string) {
  if (req.headers.origin !== 'http://' + req.headers.host || req.headers['x-mtest'] !== 'batch'
    || req.headers['content-type'] !== 'application/json') return sendJson(res, { error: '仅允许本机面板提交' }, 403);
  let raw = '';
  for await (const chunk of req.setEncoding('utf8')) {
    raw += chunk;
    if (raw.length > 16384) return sendJson(res, { error: '请求过大' }, 413);
  }
  const body = JSON.parse(raw);
  if (path === '/api/batch/stop') {
    requestStop(body.batchId);
    return sendJson(res, { ok: true });
  }
  const selection: Selection = { app: body.app, ids: body.ids, retries: body.retries, web: true };
  validateSelection(selection);
  const child = fork(new URL('./batchWorker.ts', import.meta.url), [], {
    execArgv: ['--experimental-strip-types'], silent: true,
  });
  child.stdout?.resume();
  child.stderr?.resume();
  child.once('message', (message: { batchId?: string; error?: string }) => {
    sendJson(res, message, message.batchId ? 202 : 409);
  });
  const onEnd = () => {
    cache.clear();
    if (!res.headersSent) sendJson(res, { error: '无法启动回归进程' }, 500);
  };
  child.once('error', onEnd);
  child.once('exit', onEnd);
  child.send(selection);
}

export function startWeb(port: number): { url: string; server: ReturnType<typeof createServer> } {
  cache.clear();
  const server = createServer(async (req, res) => {
    const cached = <T>(key: string, ttl: number, fn: () => T) =>
      readCached(key, ttl, fn, req.headers['x-mtest-refresh'] === '1');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host ?? '')) return sendJson(res, { error: 'invalid host' }, 403);
    const url = (req.url ?? '/').split('?')[0];
    const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
    try {
      if (req.method === 'POST' && ['/api/batch/start', '/api/batch/stop'].includes(url)) {
        return await batchPost(req, res, url);
      }
      if (req.method !== 'GET') return sendJson(res, { error: 'method not allowed' }, 405);
      if (url === '/api/batches') return sendJson(res, listBatches());
      if (url === '/api/batch' || url === '/api/batch/report') {
        const b = loadBatch(q.get('batchId') ?? '');
        if (!b) return sendJson(res, { error: '找不到批次' }, 404);
        if (url === '/api/batch/report') {
          res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': `attachment; filename="${b.batchId}.md"` });
          return res.end(batchMarkdown(b));
        }
        const { pid, ...detail } = b;
        return sendJson(res, detail);
      }
      for (const key of ['app', 'page', 'flow', 'file', 'runId']) {
        if (q.has(key) && !SAFE_ID.test(q.get(key)!)) return sendJson(res, { error: 'invalid identifier' }, 400);
      }
      if (url === '/panel.css') return serveFile(res, join(ROOT, 'web', 'panel.css'), 'text/css; charset=utf-8');
      if (url === '/dashboard.js') return serveFile(res, join(ROOT, 'web', 'dashboard.js'), 'text/javascript; charset=utf-8');
      if (url === '/' || url === '/index.html') return serveFile(res, join(ROOT, 'web', 'index.html'), 'text/html; charset=utf-8');

      // 总览 / 用例 / 资产 / 数据 / 报告
      if (url === '/api/overview') return sendJson(res, cached('overview', 3000, overview));
      if (url === '/api/coverage') return sendJson(res, cached('coverage', 3000, coverage));
      if (url === '/api/cases') return sendJson(res, cached('cases', 3000, caseRows));
      if (url === '/api/case-detail') {
        const id = q.get('caseId') ?? '';
        const d = caseDetail(id);
        return d ? sendJson(res, d) : sendJson(res, { error: '找不到用例 ' + id }, 404);
      }
      if (url === '/api/timeline') return sendJson(res, cached('timeline', 3000, timeline));
      if (url === '/api/apps') return sendJson(res, cached('apps', 3000, listApps));
      if (url === '/api/routes') return sendJson(res, cached('routes', 3000, routeGroups));
      if (url === '/api/pages') return sendJson(res, cached('pages', 3000, pagesByApp));
      if (url === '/api/kb') return sendJson(res, cached('kb', 5000, kbGroups));
      if (url === '/api/issues') {
        return sendJson(res, loadIssues(q.get('app') ?? ''));
      }
      if (url === '/api/data') {
        const items = listData({ app: q.get('app') ?? undefined, tag: q.get('tag') ?? undefined, kind: q.get('kind') ?? undefined });
        const safeItems = items.map(({ id, app, kind, env, tags, verified, skip, fields }) => ({
          id, app, kind, env, tags, verified, skip,
          fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, publicField(k, v)])),
        }));
        return sendJson(res, { items: safeItems, refs: cached('datarefs', 5000, dataRefIndex) });
      }
      if (url === '/api/datatags') return sendJson(res, cached('datatags', 5000, listTags));
      if (url === '/api/reports') return sendJson(res, cached('reports', 3000, listReports));
      if (url === '/api/case-reports') return sendJson(res, cached('caseReports', 3000, buildCaseReports));
      if (url === '/api/context') return sendJson(res, buildContext(q.get('app') ?? '', q.get('flow') ?? undefined));
      if (url === '/api/report') {
        const r = loadRun(q.get('runId') ?? '');
        return r ? sendJson(res, r) : sendJson(res, { error: 'not found' }, 404);
      }
      if (url === '/api/case') {
        const safe = (q.get('file') ?? '').replace(/[^a-zA-Z0-9._-]/g, '');
        const p = join(ROOT, 'cases', safe);
        if (!safe.endsWith('.case.yaml') || !existsSync(p)) return sendJson(res, { error: 'not found' }, 404);
        try {
          const raw = parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
          return sendJson(res, { id: raw.id, title: raw.title, raw });
        } catch {
          return sendJson(res, { error: 'parse error' }, 500);
        }
      }
      if (url === '/api/page') {
        return sendJson(res, { app: q.get('app') ?? '', page: q.get('page') ?? '', elements: loadPageMap(q.get('app') ?? '', q.get('page') ?? '') });
      }
      if (url === '/api/flow') {
        const f = loadFlow(q.get('app') ?? '', q.get('flow') ?? '');
        return f ? sendJson(res, f) : sendJson(res, { error: 'not found' }, 404);
      }
      if (url === '/api/flows') return sendJson(res, listFlows(q.get('app') ?? ''));

      if (url.startsWith('/reports/')) {
        const parts = decodeURIComponent(url.slice('/reports/'.length)).split('/');
        if (!SAFE_ID.test(parts[0]) || !(parts.length === 2 || (parts.length === 3 && parts[1] === 'steps'))
          || !/^[^\\/:\x00-\x1f]+\.(png|jpe?g)$/i.test(parts.at(-1)!)) return sendJson(res, { error: 'not found' }, 404);
        const file = join(reportsDir(), ...parts);
        if (!existsSync(file)) return sendJson(res, { error: 'not found' }, 404);
        const real = realpathSync(file);
        const rel = relative(realpathSync(reportsDir()), real);
        if (rel.startsWith('..') || isAbsolute(rel) || !statSync(real).isFile()) return sendJson(res, { error: 'not found' }, 404);
        return serveFile(res, real, extname(real).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg');
      }
      res.writeHead(404);
      res.end('not found');
    } catch (e) {
      if (e instanceof BatchError || e instanceof SyntaxError) return sendJson(res, { error: e.message }, 400);
      sendJson(res, { error: '读取面板数据失败' }, 500);
    }
  });
  server.listen(port, '127.0.0.1');
  return { url: `http://127.0.0.1:${port}`, server };
}
