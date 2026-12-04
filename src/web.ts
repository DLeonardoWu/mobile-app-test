// 本地面板（新架构版）：列用例 / 资产库（flows+pages）/ 报告 / 实时截图。
import { createServer, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parse } from 'yaml';
import { listFlows, listPages, loadFlow, loadPageMap, loadIssues } from './assetlib.ts';
import { deviceList, deviceScreenshot } from './device.ts';
import { kbList } from './kb.ts';
import { loadRun } from './record.ts';
import { listData, listTags } from './data.ts';
import { buildCaseReports } from './caseReports.ts';

const ROOT = process.cwd();
const ASSETS = process.env.MTEST_ASSETS_DIR ?? join(ROOT, 'assets');

function listCases(): unknown[] {
  const dir = join(ROOT, 'cases');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.case.yaml'))
    .map((f) => {
      try {
        const raw = parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>;
        const steps = (raw.steps as unknown[]) ?? [];
        const aiSteps = steps.filter((s) => s && typeof s === 'object' && 'ai' in s).length;
        return { file: f, id: raw.id, title: raw.title, app: raw.app, steps: steps.length, aiSteps };
      } catch {
        return { file: f, id: '?', title: 'parse error', app: '', steps: 0, aiSteps: 0 };
      }
    });
}

function listApps(): unknown[] {
  const dir = join(ASSETS, 'apps');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((app) => {
    // 面板按 tab 展示，一次性把「行摘要」也算好，避免前端点开才知道尺寸
    const flows = listFlows(app).map((id) => {
      const f = loadFlow(app, id);
      const last = f?.observations?.[f.observations.length - 1];
      return {
        id,
        title: f?.title ?? '',
        steps: f?.intent_steps?.length ?? 0,
        assertions: f?.assertions?.length ?? 0,
        pages: f?.pages?.length ?? 0,
        observations: f?.observations?.length ?? 0,
        lastResult: last?.result ?? null,
      };
    });
    const pages = listPages(app).map((name) => {
      const els = loadPageMap(app, name);
      return {
        name,
        intents: els.length,
        anchors: els.reduce((n, e) => n + (e.anchors?.length ?? 0), 0),
      };
    });
    const issues = loadIssues(app);
    return { app, flows, pages, issues };
  });
}

function listReports(): unknown[] {
  const dir = join(ROOT, 'reports');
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
  res.end(JSON.stringify(data));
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

export function startWeb(port: number): { url: string; server: ReturnType<typeof createServer> } {
  const server = createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    try {
      if (url === '/' || url === '/index.html') return serveFile(res, join(ROOT, 'web', 'index.html'), 'text/html; charset=utf-8');
      if (url === '/api/cases') return sendJson(res, listCases());
      if (url === '/api/apps') return sendJson(res, listApps());
      if (url === '/api/reports') return sendJson(res, listReports());
      if (url === '/api/case-reports') return sendJson(res, buildCaseReports());
      if (url === '/api/kb') return sendJson(res, kbList());
      if (url === '/api/context') {
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        return sendJson(res, buildContext(q.get('app') ?? '', q.get('flow') ?? undefined));
      }
      if (url === '/api/data') {
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        return sendJson(res, listData({ app: q.get('app') ?? undefined, tag: q.get('tag') ?? undefined, kind: q.get('kind') ?? undefined }));
      }
      if (url === '/api/datatags') return sendJson(res, listTags());
      if (url === '/api/issues') {
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        return sendJson(res, loadIssues(q.get('app') ?? ''));
      }
      if (url === '/api/report') {
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        const r = loadRun(q.get('runId') ?? '');
        return r ? sendJson(res, r) : sendJson(res, { error: 'not found' }, 404);
      }
      if (url === '/api/case') {
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        const safe = (q.get('file') ?? '').replace(/[^a-zA-Z0-9._-]/g, '');
        const p = join(ROOT, 'cases', safe);
        if (!safe || !existsSync(p)) return sendJson(res, { error: 'not found' }, 404);
        try {
          const raw = parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
          return sendJson(res, { id: raw.id, title: raw.title, raw });
        } catch {
          return sendJson(res, { error: 'parse error' }, 500);
        }
      }
      if (url === '/api/page') {
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        const app = q.get('app') ?? '';
        const page = q.get('page') ?? '';
        return sendJson(res, { app, page, elements: loadPageMap(app, page) });
      }
      if (url === '/api/flow') {
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        const f = loadFlow(q.get('app') ?? '', q.get('flow') ?? '');
        return f ? sendJson(res, f) : sendJson(res, { error: 'not found' }, 404);
      }
      if (url === '/api/live.png') {
        const dev = deviceList();
        const serial = dev.ok && dev.devices.length > 0 ? dev.devices[0].serial : undefined;
        if (!serial) return sendJson(res, { error: 'no device' }, 503);
        const shot = deviceScreenshot(serial);
        if (!shot.ok || !shot.png) return sendJson(res, { error: shot.message ?? 'screencap 失败' }, 500);
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(shot.png);
      }
      if (url.startsWith('/reports/')) {
        const abs = join(ROOT, 'reports', decodeURIComponent(url.slice('/reports/'.length)));
        if (!existsSync(abs)) {
          res.writeHead(404);
          return res.end('not found');
        }
        const e = extname(abs).toLowerCase();
        return serveFile(res, abs, e === '.png' ? 'image/png' : e === '.jpg' ? 'image/jpeg' : 'text/plain; charset=utf-8');
      }
      res.writeHead(404);
      res.end('not found');
    } catch (e) {
      sendJson(res, { error: (e as Error).message }, 500);
    }
  });
  server.listen(port);
  return { url: `http://127.0.0.1:${port}`, server };
}
