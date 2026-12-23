// 本地面板（v2）：总览 / 用例（含调用链）/ 资产（页面·键盘表·已知坑）/ 数据 / 报告。
import {checkAI,startAI,studio,jobById} from './aiJobs.ts';
import {board,changeTeam,sampleFor} from './team.ts';
import {identity} from './teamGit.ts';
import {DeskError} from './aiPlan.ts';
import { fork } from 'node:child_process';
import { BatchError, batchMarkdown, listBatches, loadBatch, requestStop, validateSelection, type Selection } from './batch.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, isAbsolute } from 'node:path';
import { parse, stringify } from 'yaml';
import {receiptIds,receiptTemplate} from './receiptIntake.ts';
import { listFlows, listPages, loadFlow, loadPageMap, loadIssues } from './assetlib.ts';
import { inferCaseId, loadRun, reportsDir, runDir } from './record.ts';
import { hasAttachment, isFallback, shotSummary } from './shotEvidence.ts';
import { listData, listTags, loadConventions } from './data.ts';
import { buildCaseReports, listCaseRefs, listRuns } from './caseReports.ts';
import { registeredBatch } from './pairBook.ts';
import { groups } from './fundsPlan.ts';
import { planBatch } from './batch.ts';
import { localFunds } from './sitLedger.ts';
import { restoreStatus } from './sitRestore.ts';
import { deviceOverview } from './deviceProbe.ts';
import { deviceCases } from './deviceCases.ts';
import { reviewProgress,markReview } from './reviewProgress.ts';
import { sections, sectionApp } from './sections.ts';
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
  let body;
  try { body = JSON.parse(raw); } catch { return sendJson(res,{error:'请求格式无效'},400); }
  if (!body || typeof body!=='object' || Array.isArray(body)) return sendJson(res,{error:'请求格式无效'},400);
  if (!identity().write) return sendJson(res,{error:'当前角色只允许查看'},403);
  if (path === '/api/batch/confirm-restore') {
    if(body.confirm!==true || typeof body.runId!=='string' || !/^run-\d+-\d+-\d+$/.test(body.runId) ||
       Object.keys(body).length!==2) return sendJson(res,{error:'请明确确认当前恢复记录'},400);
    return startWorker(res,{restoreRunId:body.runId});
  }
  if (path === '/api/batch/stop') {
    requestStop(body.batchId);
    return sendJson(res, { ok: true });
  }
  const selection: Selection = { app: body.app, ids: body.ids, retries: body.retries, web: true, confirmSit: body.confirmSit === true };
  if(body.funds!==undefined){
    if(!['card','phone'].includes(body.funds)||body.confirmPair!==true) return sendJson(res,{error:'需明确确认两笔资金联跑'},400);
    selection.funds=body.funds;
  }
  validateSelection(selection);
  startWorker(res,selection);
}

function startWorker(res:ServerResponse, request:Selection|{restoreRunId:string}) {
  const child = fork(new URL('./batchWorker.ts', import.meta.url), [], {
    execArgv: ['--experimental-strip-types'], silent: true,
  });
  child.stdout?.resume();
  child.stderr?.resume();
  child.once('message', (message: { batchId?: string; confirmed?:boolean; error?: string }) => {
    sendJson(res, message, message.confirmed ? 200 : message.batchId ? 202 : 409);
  });
  const onEnd = () => {
    cache.clear();
    if (!res.headersSent) sendJson(res, { error: 'restoreRunId' in request?'未收到核对结果，请刷新查看恢复状态':'无法启动回归进程' }, 500);
  };
  child.once('error', onEnd);
  child.once('exit', onEnd);
  child.send(request);
}

// ADB 可能等到超时。并发的只读检测共用一个独立进程，不占用面板事件循环。
let probing:Promise<unknown>|undefined;
function probeOnce(){
  if(!probing)probing=new Promise((resolve,reject)=>{
    const child=fork(new URL('./deviceProbeWorker.ts',import.meta.url),[],{
      execArgv:['--experimental-strip-types'],silent:true,timeout:30000
    });
    child.stdout?.resume();child.stderr?.resume();
    child.once('message',resolve);
    child.once('error',reject);
    child.once('exit',()=>reject(Error('device probe stopped')));
  }).finally(()=>{probing=undefined;});
  return probing;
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
      if(['/api/ai/check','/api/ai/run','/api/team/change','/api/review-mark'].includes(url)){
        if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||req.headers['x-mtest']!=='studio'
          ||req.headers['content-type']!=='application/json'||!identity().write)return sendJson(res,{error:'仅允许本机有权限的成员操作'},403);
        let raw='';
        for await(const chunk of req.setEncoding('utf8')){
          raw+=chunk;if(raw.length>16384)return sendJson(res,{error:'请求过大'},413);
        }
        let body;
        try{body=JSON.parse(raw);}catch{}
        if(!body||typeof body!=='object'||Array.isArray(body))return sendJson(res,{error:'请求格式无效'},400);
        if(url==='/api/review-mark'){
          try{
            const result=markReview(body);
            return sendJson(res,{...result,canWrite:true},'error' in result?409:200);
          }catch{return sendJson(res,{error:'未保存，请检查本机人工核对记录和目录权限'},409);}
        }
        try{
          const result=url==='/api/ai/check'?await checkAI(body):url==='/api/ai/run'?startAI(body):await changeTeam(body);
          return sendJson(res,result,url==='/api/ai/run'?202:200);
        }catch(e){return sendJson(res,{error:e instanceof DeskError?e.message:'处理失败，请核对本地资产和协作仓库'},409);}
      }
      if (req.method === 'POST' && ['/api/batch/start', '/api/batch/stop','/api/batch/confirm-restore'].includes(url)) {
        return await batchPost(req, res, url);
      }
      if (req.method !== 'GET') return sendJson(res, { error: 'method not allowed' }, 405);
      if(['/studio.js','/team.js','/quality.js','/report-text.js','/studio.css'].includes(url))return serveFile(res,join(ROOT,'web',url.slice(1)),url.endsWith('js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8');
      if(['/api/studio','/api/team','/api/ai/job'].includes(url)){
        try{return sendJson(res,url==='/api/team'?await board():url==='/api/studio'?await studio():jobById(q.get('id')||''));}
        catch(e){return sendJson(res,{error:e instanceof DeskError?e.message:'无法读取，请检查本机数据目录和 Git 仓库'},409);}
      }
      if (url === '/api/sit-restore') return sendJson(res,{...restoreStatus(),canWrite:identity().write});
      if (url === '/api/device-profiles') return sendJson(res,deviceOverview());
      if (url === '/api/device-cases') return sendJson(res,deviceCases(cached('cases',3000,caseRows)));
      if (url === '/api/review-plan') return sendJson(res,{...reviewProgress(),canWrite:identity().write});
      if (url === '/api/device-probe') {
        if(req.headers['x-mtest']!=='inspect'||req.headers['sec-fetch-site']!=='same-origin')
          return sendJson(res,{error:'请在本机设备适配页面检测'},403);
        try { return sendJson(res,await probeOnce()); }
        catch { return sendJson(res,{error:'设备未及时响应，请检查连接。'},503); }
      }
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
      if (url === '/api/receipts/template') {
        const id=q.get('id')??'';
        if(id!=='all'&&!receiptIds.includes(id))return sendJson(res,{error:'未知凭证类型'},400);
        // 只用静态规则生成空表，不读取测试库。
        const items=(id==='all'?receiptIds:[id]).flatMap(receiptTemplate);
        res.writeHead(200,{'Content-Type':'application/yaml; charset=utf-8',
          'Content-Disposition':`attachment; filename="receipts-${id}.yaml"`});
        return res.end(stringify({items}));
      }
      if (url === '/api/fund-pairs') {
        const history=listBatches(), ledger=localFunds();
        const app='cn.gov.pbc.dcep';
        return sendJson(res, (['card','phone'] as const).map(funds=>{
          const ids=groups[funds];
          const reason=planBatch({app,ids,funds,retries:0}).find(x=>x.reason)?.reason;
          const recorded=registeredBatch(funds);
          const last=history.find(h=>h.batchId===recorded)??history.find(h=>h.funds===funds);
          const balanced=!!recorded&&!!ledger&&ledger.remaining!==null&&!ledger.held&&!ledger.issues.length;
          return {app,ids,funds,reason,last,balanced};
        }));
      }
      if (url === '/api/sit-funds') return sendJson(res, localFunds());
      if (url === '/api/sections') {
        const runs = listRuns().filter(r => r.app === sectionApp && r.caseId?.startsWith('CHECK-'));
        return sendJson(res, sections.map(({steps, ...s}) => ({
          ...s, app: sectionApp, steps: steps.map(step => step.intent), runs: runs.filter(r => r.caseId === s.id),
        })));
      }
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
      if (url === '/api/data/local') {
        // 仅供本机测试数据页主动读取。普通 API、用例详情和团队报告仍使用原来的脱敏规则。
        if (req.headers['x-mtest']!=='data' || req.headers['sec-fetch-site']!=='same-origin' ||
            (req.headers.origin && req.headers.origin!=='http://'+req.headers.host))
          return sendJson(res,{error:'请从本机管理台的测试数据页查看'},403);
        const items=listData().map(item=>{
          const {id,app,kind,env,tags,verified,verifiedAt,skip,skipReason,fields,note}=item;
          return {id,app,kind,env,tags,verified,verifiedAt,skip,skipReason,fields,note,sample:sampleFor(item)};
        });
        const {loginPwd,payPwd,smsCode}=loadConventions();
        const refs=cached('datarefs',5000,dataRefIndex);
        res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cross-Origin-Resource-Policy':'same-origin'});
        return res.end(JSON.stringify({items,refs,defaults:{loginPwd,payPwd,smsCode}}));
      }
      if (url === '/api/data') {
        const items = listData({ app: q.get('app') ?? undefined, tag: q.get('tag') ?? undefined, kind: q.get('kind') ?? undefined });
        const safeItems = items.map(item => {
          const {id,app,kind,env,tags,verified,skip,fields}=item;
          return {id, app, kind, env, tags, verified, skip, sample:sampleFor(item),
            fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, publicField(k, v)])),
          };
        });
        return sendJson(res, { items: safeItems, refs: cached('datarefs', 5000, dataRefIndex) });
      }
      if (url === '/api/datatags') return sendJson(res, cached('datatags', 5000, listTags));
      if (url === '/api/reports') return sendJson(res, cached('reports', 3000, listReports));
      if (url === '/api/case-reports') return sendJson(res, cached('caseReports', 3000, buildCaseReports));
      if (url === '/api/context') return sendJson(res, buildContext(q.get('app') ?? '', q.get('flow') ?? undefined));
      if (url === '/api/report') {
        const id=q.get('runId')??'';
        const r = loadRun(id);
        if(!r)return sendJson(res,{error:'not found'},404);
        const dir=runDir(id);
        const steps=r.steps.map(s=>{
          const step={...s};
          if(s.shot&&!hasAttachment(dir,s.shot)){
            step.shot=undefined;step.shotReason='截图文件丢失、为空或路径不可用';
          }else if(isFallback(s))step.shotFallback=s.shotFallback||'使用同一步较早画面';
          if(s.detailShot&&!hasAttachment(dir,s.detailShot)){
            step.detailShot=undefined;step.detailShotReason='详情截图文件丢失、为空或路径不可用';
          }
          return step;
        });
        const caseId=r.meta.caseId||inferCaseId(r.meta.name||'');
        const ref=caseId&&cached('reportCases',3000,listCaseRefs).find(c=>c.caseId===caseId&&(!r.meta.app||c.app===r.meta.app));
        const caseTitle=ref&&ref.title!=='（解析失败）'?ref.title:undefined;
        return sendJson(res,{meta:r.meta,caseId,caseTitle,steps,images:shotSummary(dir,steps,r.meta.steps)});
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
