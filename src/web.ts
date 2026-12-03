// 本地面板（新架构版）：列用例 / 资产库（flows+pages）/ 报告 / 实时截图。
import { createServer, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parse } from 'yaml';
import { listFlows, listPages } from './assetlib.ts';
import { deviceList, deviceScreenshot } from './device.ts';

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
  return readdirSync(dir).map((app) => ({ app, flows: listFlows(app), pages: listPages(app) }));
}

function listReports(): unknown[] {
  const dir = join(ROOT, 'reports');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => existsSync(join(dir, n, 'meta.json')))
    .map((n) => {
      try {
        const m = JSON.parse(readFileSync(join(dir, n, 'meta.json'), 'utf8'));
        return { runId: m.runId ?? n, assetId: m.assetId, result: m.result, time: m.startedAt };
      } catch {
        return { runId: n, assetId: '', result: '?', time: '' };
      }
    })
    .sort((a: { time?: string }, b: { time?: string }) => ((a.time ?? '') < (b.time ?? '') ? 1 : -1));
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
