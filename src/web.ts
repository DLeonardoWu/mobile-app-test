// 本地 Web 面板：列用例/资产/报告、查看证据、实时截图、一键回放。
// 零第三方依赖（node:http），HTML 在 web/index.html。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parse } from 'yaml';
import { listAssets, runScript } from './script.ts';
import { deviceList, deviceScreenshot } from './device.ts';

const ROOT = process.cwd();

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
        return { file: f, id: '?', title: '解析失败', app: '', steps: 0, aiSteps: 0 };
      }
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

function contentType(path: string): string {
  const e = extname(path).toLowerCase();
  if (e === '.png') return 'image/png';
  if (e === '.jpg' || e === '.jpeg') return 'image/jpeg';
  if (e === '.gif') return 'image/gif';
  if (e === '.html') return 'text/html; charset=utf-8';
  if (e === '.json') return 'application/json; charset=utf-8';
  return 'text/plain; charset=utf-8';
}

export function startWeb(port: number): { url: string; server: ReturnType<typeof createServer> } {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = (req.url ?? '/').split('?')[0];
    try {
      if (url === '/' || url === '/index.html') {
        const p = join(ROOT, 'web', 'index.html');
        if (existsSync(p)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(readFileSync(p));
        } else {
          res.writeHead(500);
          res.end('web/index.html 不存在');
        }
        return;
      }
      if (url === '/api/cases') return sendJson(res, listCases());
      if (url === '/api/assets') return sendJson(res, listAssets());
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
      if (url.startsWith('/api/report/')) {
        const runId = decodeURIComponent(url.slice('/api/report/'.length));
        const dir = join(ROOT, 'reports', runId);
        const metaPath = join(dir, 'meta.json');
        if (!existsSync(metaPath)) return sendJson(res, { error: 'not found' }, 404);
        const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        const files = readdirSync(dir).map((f) => ({ name: f, size: statSync(join(dir, f)).size }));
        return sendJson(res, { meta, files });
      }
      if (url.startsWith('/reports/')) {
        const abs = join(ROOT, 'reports', decodeURIComponent(url.slice('/reports/'.length)));
        if (!existsSync(abs)) {
          res.writeHead(404);
          return res.end('not found');
        }
        res.writeHead(200, { 'Content-Type': contentType(abs) });
        return res.end(readFileSync(abs));
      }
      if (url === '/api/run' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          try {
            const { id } = JSON.parse(body) as { id?: string };
            if (!id) return sendJson(res, { ok: false, error: '缺少 id' }, 400);
            const r = runScript(id);
            sendJson(res, { ok: r.ok, exit: r.exit, message: r.message, stdout: r.stdout, stderr: r.stderr, runId: r.runId, reportDir: r.reportDir });
          } catch (e) {
            sendJson(res, { ok: false, error: (e as Error).message }, 400);
          }
        });
        return;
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
