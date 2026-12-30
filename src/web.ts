import {knowledge,knowledgeBoard,saveRule,KnowledgeError,mismatch,diagnostics} from './knowledge.ts';
import {posMerchants} from './pos.ts';
import {lookup} from './references.ts';
import {scriptSource} from './scriptSource.ts';
import {posCents} from './b08Plan.ts';
// 本地面板（v2）：总览 / 用例（含调用链）/ 资产（页面·键盘表·已知坑）/ 数据 / 报告。
import {checkAI,startAI,studio,jobById} from './aiJobs.ts';
import {board,changeTeam,sampleFor} from './team.ts';
import {identity} from './teamGit.ts';
import {DeskError} from './aiPlan.ts';
import {StudioModel,ModelError} from './aiModel.ts';
import { fork } from 'node:child_process';
import { BatchError, batchMarkdown, listBatches, loadBatch, requestStop, validateSelection, type Selection } from './batch.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { extname, join, relative, isAbsolute } from 'node:path';
import { parse, stringify } from 'yaml';
import {receiptIds,receiptTemplate} from './receiptIntake.ts';
import { listFlows, listPages, loadFlow, loadPageMap, loadIssues } from './assetlib.ts';
import { inferCaseId, loadRun, reportsDir, runDir } from './record.ts';
import { attachmentIssue, hasAttachment, isFallback, shotSummary } from './shotEvidence.ts';
import { listData, listTags, loadConventions } from './data.ts';
import { buildCaseReports, listCaseRefs, listRuns } from './caseReports.ts';
import { registeredBatch } from './pairBook.ts';
import { groups } from './fundsPlan.ts';
import { planBatch } from './batch.ts';
import { localFunds } from './sitLedger.ts';
import { restoreStatus } from './sitRestore.ts';
import { deviceOverview } from './deviceProbe.ts';
import { deviceCases } from './deviceCases.ts';
import {reviewEvidence,groupEvidence} from './reviewEvidence.ts';
import { reviewProgress,markReview } from './reviewProgress.ts';
import { sections, sectionApp } from './sections.ts';
import { coverage, reportTargets } from './coverage.ts';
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
  const selection: Selection = { app: body.app, ids: body.ids, retries: body.retries, web: true, confirmSit: body.confirmSit === true,
    confirmBusiness:typeof body.confirmBusiness==='string'?body.confirmBusiness:undefined };
  if(body.funds!==undefined){
    if(!['card','phone'].includes(body.funds)||body.confirmPair!==true) return sendJson(res,{error:'需明确确认两笔资金联跑'},400);
    selection.funds=body.funds;
  }
  validateSelection(selection);
  startWorker(res,selection);
}

let posLogin={MTEST_POS_USER:process.env.MTEST_POS_USER??'',MTEST_POS_PASSWORD:process.env.MTEST_POS_PASSWORD??''};
function startWorker(res:ServerResponse, request:Selection|{restoreRunId:string}) {
  const pos='ids' in request&&request.ids.length===1&&posCents(request.ids[0]);
  if(pos&&(!posLogin.MTEST_POS_USER||!posLogin.MTEST_POS_PASSWORD))
    return sendJson(res,{error:'请在资产库「商户 POS 线下支付」提供平台凭据并读取商户，再重新确认本笔消费。'},409);
  const child = fork(new URL('./batchWorker.ts', import.meta.url), [], {
    env:pos?{...process.env,...posLogin}:process.env,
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
  const aiModel=new StudioModel();
  const server = createServer(async (req, res) => {
    const cached = <T>(key: string, ttl: number, fn: () => T) =>
      readCached(key, ttl, fn, req.headers['x-mtest-refresh'] === '1');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host ?? '')) return sendJson(res, { error: 'invalid host' }, 403);
    const url = (req.url ?? '/').split('?')[0];
    const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
    try {
      if(url==='/api/knowledge'&&req.method==='POST'||['/api/ai/model','/api/ai/check','/api/ai/run','/api/team/change','/api/review-mark'].includes(url)){
        if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||req.headers['x-mtest']!=='studio'
          ||req.headers['content-type']!=='application/json'||!identity().write)return sendJson(res,{error:'仅允许本机有权限的成员操作'},403);
        let raw='';
        for await(const chunk of req.setEncoding('utf8')){
          raw+=chunk;if(raw.length>16384)return sendJson(res,{error:'请求过大'},413);
        }
        let body;
        try{body=JSON.parse(raw);}catch{}
        if(!body||typeof body!=='object'||Array.isArray(body))return sendJson(res,{error:'请求格式无效'},400);
        if(url==='/api/knowledge'){
          if(!identity().review)return sendJson(res,{error:'仅维护人可修改业务规则'},403);
          if(body.action==='posMerchants'){
            const session=body.username||body.password?{MTEST_POS_USER:body.username,MTEST_POS_PASSWORD:body.password}:posLogin;
            const {MTEST_POS_USER:user,MTEST_POS_PASSWORD:password}=session;
            if(![user,password].every(v=>typeof v==='string'&&v.length>0&&v.length<=128&&!/[\x00-\x1F]/.test(v)))
              return sendJson(res,{error:'请填写平台账号和密码，再读取商户。'},409);
            try{
              const names=posMerchants(body.environment,user,password);
              posLogin=session;
              return sendJson(res,{names});
            }catch{return sendJson(res,{error:'无法加载商户，请检查测试平台网络、环境与登录信息。'},409);}
          }
          try{const saved=saveRule(body);cache.clear();return sendJson(res,saved);}
          catch(e){return sendJson(res,{error:e instanceof KnowledgeError?e.message:'保存失败，请检查规则文件'},409);}
        }
        if(url==='/api/review-mark'){
          try{
            const result=markReview(body);
            return sendJson(res,{...result,canWrite:true},'error' in result?409:200);
          }catch{return sendJson(res,{error:'未保存，请检查本机人工核对记录和目录权限'},409);}
        }
        try{
          if(url==='/api/ai/model')return sendJson(res,await aiModel.configure(body));
          const result=url==='/api/ai/check'?await checkAI(body,aiModel):url==='/api/ai/run'?startAI(body):await changeTeam(body);
          return sendJson(res,result,url==='/api/ai/run'?202:200);
        }catch(e){return sendJson(res,{error:e instanceof DeskError||e instanceof ModelError?e.message:'处理失败，请核对本地资产和协作仓库'},409);}
      }
      if (req.method === 'POST' && ['/api/batch/start', '/api/batch/stop','/api/batch/confirm-restore'].includes(url)) {
        return await batchPost(req, res, url);
      }
      if (req.method !== 'GET') return sendJson(res, { error: 'method not allowed' }, 405);
      if(['/references.js','/studio.js','/team.js','/quality.js','/report-text.js','/targets.js','/knowledge.js','/studio.css'].includes(url))return serveFile(res,join(ROOT,'web',url.slice(1)),url.endsWith('js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8');
      if(['/api/studio','/api/team','/api/ai/job'].includes(url)){
        try{return sendJson(res,url==='/api/team'?await board():url==='/api/studio'?await studio(aiModel):jobById(q.get('id')||''));}
        catch(e){return sendJson(res,{error:e instanceof DeskError?e.message:'无法读取，请检查本机数据目录和 Git 仓库'},409);}
      }
      if (url === '/api/sit-restore') return sendJson(res,{...restoreStatus(),canWrite:identity().write});
      if (url === '/api/device-profiles') return sendJson(res,deviceOverview());
      if (url === '/api/device-cases') return sendJson(res,deviceCases(cached('cases',3000,caseRows)));
      if(url==='/api/review-board'){
        const plan=reviewProgress();
        const board=cached('reviewBoard',5000,()=>{
          const rows=caseRows();
          const extras=[];
          const keys=Object.values(plan.reviewEvidence).flatMap(ref=>[
            ...('earlier' in ref?ref.earlier.map(part=>part.runId):[]),
            'supplement' in ref?ref.supplement:ref.runId
          ]);
          for(const key of new Set(keys)){
            const meta=loadRun(key)?.meta;
            if(meta?.runId===key&&meta.source==='manual')extras.push({runId:key,caseId:meta.caseId,source:meta.source,time:meta.startedAt,result:meta.result,steps:meta.steps});
          }
          return {rows,catalog:coverage(rows),extras};
        });
        const group=q.get('group')||plan.groups.find(b=>/^B\d{2}$/.test(b.id)&&!b.ids.every(id=>plan.manual[id]==='checked'))?.id||'B01';
        return sendJson(res,{...board,plan:{...plan,canWrite:identity().write},proofs:groupEvidence(group,board.rows)});
      }
      if(url==='/api/review-evidence')return sendJson(res,groupEvidence(q.get('group')||'',cached('cases',3000,caseRows)));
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
        if (!d) return sendJson(res, { error: '找不到用例 ' + id }, 404);
        // 先按普通接口规则脱敏，再生成可读 YAML。禁止把原始文件作为字符串返回。
        const scriptYaml = d.case.raw ? stringify(JSON.parse(JSON.stringify(d.case.raw, publicJson)), { lineWidth: 0 }) : null;
        return sendJson(res, { ...d, scriptYaml,typescript:scriptSource(d.case.app,d.case.id) });
      }
      if (url === '/api/timeline') return sendJson(res, cached('timeline',3000,()=>{
        const days=timeline();
        try{
          const targets=reportTargets(listCaseRefs());
          return days.map(day=>({...day,runs:day.runs.map(run=>{
            const t=targets?.get(run.caseId);
            return t?{...run,target:{id:t.id,module:t.module,title:t.title,feature:t.feature}}:run;
          })}));
        }catch{return days;}
      }));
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
      if(url==='/api/knowledge')return sendJson(res,{...knowledgeBoard(),canEdit:identity().review,posReady:!!(posLogin.MTEST_POS_USER&&posLogin.MTEST_POS_PASSWORD)});
      if(url==='/api/references'){
        const text=q.get('task')?.trim(),id=q.get('flow')||undefined;
        if(!text&&!id||text&&text.length>500||id&&!/^[A-Za-z0-9_-]{1,100}$/.test(id))
          return sendJson(res,{error:'请输入案例编号或 500 字以内的业务描述'},400);
        return sendJson(res,lookup(sectionApp,{text,id}));
      }
      if(url==='/api/context'){
        const app=q.get('app')??sectionApp,id=q.get('flow')||undefined,text=q.get('task')||undefined;
        if(!/^[\w-]+(?:\.[\w-]+)*$/.test(app)||id&&!/^[\w-]+$/.test(id)||text&&text.length>500)return sendJson(res,{error:'上下文参数无效'},400);
        const flow=id?loadFlow(app,id):null;
        const k=knowledge(app,{id,flow,text});
        return sendJson(res,{app,flow,...k,...lookup(app,{id,text}),problem:text&&mismatch(k,text)});
      }
      if (url === '/api/report') {
        const id=q.get('runId')??'';
        const r = loadRun(id);
        if(!r)return sendJson(res,{error:'not found'},404);
        const dir=runDir(id);
        const steps=r.steps.map(s=>{
          const step={...s};
          const issue=s.shot&&attachmentIssue(dir,s.shot);
          if(issue){
            step.shot=undefined;step.shotReason=issue;
          }else if(isFallback(s))step.shotFallback=s.shotFallback||'使用同一步替代画面';
          const detail=s.detailShot&&attachmentIssue(dir,s.detailShot);
          if(detail){
            step.detailShot=undefined;step.detailShotReason='详情'+detail;
          }
          return step;
        });
        const caseId=r.meta.caseId||inferCaseId(r.meta.name||'');
        const refs=caseId?cached('reportCases',3000,listCaseRefs):[];
        const matches=refs.filter(c=>c.caseId===caseId&&(!r.meta.app||c.app===r.meta.app));
        const ref=matches.length===1?matches[0]:undefined;
        const caseTitle=ref&&ref.title!=='（解析失败）'?ref.title:undefined;
        let target;
        if(ref?.app==='cn.gov.pbc.dcep'&&caseTitle){
          try {target=cached('reportTargets',3000,()=>reportTargets(refs))?.get(ref.caseId);}
          catch { /* 原表或脚本映射异常时仍可查看原始报告，不推断业务结论。 */ }
        }
        let proof;
        if(ref)try{proof=reviewEvidence(id,ref.app,ref.caseId);}catch{/* 原始记录仍可查阅 */}
        let current;
        if(caseId&&ref?.app===sectionApp)try{current=knowledge(sectionApp,{id:caseId});}
        catch{/* 规则损坏不能遮住原始执行记录。 */}
        const suggestions=diagnostics(r.meta.knowledge??current,[r.meta.reason,...r.steps.filter(s=>s.status!=='pass').map(s=>s.note)]);
        return sendJson(res,{meta:r.meta,current,suggestions,caseId,caseTitle,target,proof,steps,images:shotSummary(dir,steps,r.meta.steps)});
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
        if (rel.startsWith('..') || isAbsolute(rel) || !hasAttachment(join(reportsDir(),parts[0]),parts.slice(1).join('/'))) return sendJson(res, { error: 'not found' }, 404);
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
