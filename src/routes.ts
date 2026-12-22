// 页面识别仅使用明确的设备标记。路由只走资产库中登记的有向边。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { assetsDir } from './assetlib.ts';
import { readOnce } from './readBatch.ts';
import { sleep } from './executor.ts';
import { navigate, navigationError, select, validSelector, type ActionResult, type NavigationAction, type Screen } from './navigation.ts';
import type { Selector } from './types.ts';

interface Link {
  from: string;
  to: string;
  actions: NavigationAction[];
  timeoutMs?: number;
}
export interface Routes {
  pages: Record<string, Selector[]>;
  blockers?: Record<string, string>;
  links: Link[];
}

export function isPage(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);
}

export function optionalRoutes(app: string): Routes | undefined {
  return /^[\w]+(?:\.[\w]+)+$/.test(app) && existsSync(join(assetsDir(), 'apps', app, 'routes.yaml'))
    ? loadRoutes(app) : undefined;
}

export function loadRoutes(app: string): Routes {
  if (!/^[\w]+(?:\.[\w]+)+$/.test(app)) throw new Error('无效应用标识');
  const path = join(assetsDir(), 'apps', app, 'routes.yaml');
  return readOnce(path, () => {
    let book: Routes;
    try { book = parse(readFileSync(path, 'utf8')); }
    catch { throw new Error('无法加载 routes.yaml，请检查文件及 YAML 格式'); }
    if (!book?.pages || !Object.keys(book.pages).length || !Array.isArray(book.links)) throw new Error('路由表缺少 pages 或 links');
    for (const [page, markers] of Object.entries(book.pages)) {
      if (!isPage(page) || !Array.isArray(markers) || !markers.length || !markers.every(validSelector)) {
        throw new Error(`页面标记无效：${page}`);
      }
    }
    for (const [page, reason] of Object.entries(book.blockers ?? {})) {
      if (!Object.hasOwn(book.pages, page) || typeof reason !== 'string' || !reason.trim()) throw new Error('阻塞页面定义无效');
    }
    const seen = new Set<string>();
    for (const link of book.links) {
      if (!link || !isPage(link.from) || !isPage(link.to) || link.from === link.to ||
          !Object.hasOwn(book.pages, link.from) || !Object.hasOwn(book.pages, link.to)) throw new Error('路由起点或终点无效');
      const key = link.from + ' → ' + link.to;
      if (book.blockers?.[link.from] || book.blockers?.[link.to]) throw new Error('阻塞页面不能作为导航入口或目标');
      if (seen.has(key)) throw new Error('重复路径：' + key);
      seen.add(key);
      const error = navigationError(link.actions);
      if (error) throw new Error(`${key} ${error}`);
      if (link.timeoutMs !== undefined && (!Number.isSafeInteger(link.timeoutMs) || link.timeoutMs <= 0)) throw new Error('页面超时设置无效');
      // 一条边只允许最后一个动作换页，中途滚动和等待均需仍在起始页面。
      if (link.actions.slice(0,-1).some(a => !['scrollUntil','wait','swipe','dismiss'].includes(a.type)) ||
          !['tap','back','swipe'].includes(link.actions.at(-1)!.type)) throw new Error(`${key} 需以一次换页动作结束`);
    }
    return book;
  });
}

export function findPath(book: Routes, from: string, to: string): Link[] {
  if (from === to) throw new Error(`已在 ${to}，请使用显式断言或等待步骤`);
  const seen = new Set([from]);
  const queue: { page: string; path: Link[] }[] = [{ page: from, path: [] }];
  for (const current of queue) {
    for (const link of book.links) {
      if (link.from !== current.page || seen.has(link.to)) continue;
      const path = [...current.path, link];
      if (link.to === to) return path;
      seen.add(link.to);
      queue.push({ page: link.to, path });
    }
  }
  throw new Error(`没有可用路径：${from} → ${to}，请先核对页面并登记导航动作`);
}

// 只返回已登记的页面名及不匹配的预期标记，不记录屏幕中的用户数据。
export function identify(ctx: Screen, app: string, book: Routes) {
  const focus = ctx.activity();
  const foreground = focus.startsWith(app + '/');
  const nodes = foreground ? ctx.nodes().filter(n => !n.node.attrs.package || n.node.attrs.package === app) : [];
  const candidates = Object.entries(book.pages).map(([page, markers]) => {
    const missing = markers.filter(s => !select(nodes, s).length)
      .map(s => s.id || s.text || s.desc || s.textContains);
    return { page, missing, matched: markers.length - missing.length };
  });
  const matches = candidates.filter(c => !c.missing.length).map(c => c.page);
  const page = matches.length === 1 ? matches[0] : undefined;
  const problem = !focus ? '窗口切换中或无法读取前台' : !foreground ? '应用不在前台' : !nodes.length ? '没有可读控件'
    : matches.length > 1 ? '同时匹配 ' + matches.join('、') : !page ? '未识别页面' : undefined;
  return { page, problem, candidates, blocker: page && book.blockers?.[page], incomplete:foreground&&matches.length===0, empty:!nodes.length };
}

export function mismatch(ctx: Screen, app: string, book: Routes, expected: string,
  state = identify(ctx, app, book)): string | undefined {
  if (state.blocker) return `期望 ${expected}，识别为 ${state.page}。${state.blocker}`;
  if (state.page === expected) return undefined;
  const missing = state.candidates.find(c => c.page === expected)?.missing;
  return `期望 ${expected}，实际 ${state.page ?? state.problem}。` +
    (missing?.length ? '缺少标记 ' + missing.join('、') + '。' : '') +
    '请核对起始页面、弹窗及 routes.yaml，不自动尝试其他入口';
}

export async function followPath(ctx: Screen, app: string, book: Routes, path: Link[], timeout: number): Promise<ActionResult[]> {
  const operations: ActionResult[] = [];
  // 同一步内，上一跳刚确认目标页，下一跳首个动作可复用这一帧，同时再次检查前台。
  let justArrived = false;
  for (const link of path) {
    const name = link.from + ' → ' + link.to;
    for (const action of link.actions) {
      const op = await navigate(ctx, app, action, timeout, () => {
        const state=identify(ctx,app,book);
        const problem=mismatch(ctx,app,book,link.from,state);
        // 加载中的空层级、部分标记可补读。其他已识别页面、阻塞页或歧义页不能继续。
        if(problem&&state.incomplete&&(state.empty||state.candidates.some(c=>c.page===link.from&&c.matched>0))){
          return {pending:problem};
        }
        return problem;
      }, justArrived);
      justArrived = false;
      op.route = name;
      operations.push(op);
      if (!op.ok) return operations;
    }
    const start = Date.now();
    const deadline = start + (link.timeoutMs ?? timeout);
    let frames=0;
    for (;;) {
      frames++;
      ctx.invalidate();
      const state = identify(ctx, app, book);
      const message = mismatch(ctx, app, book, link.to, state);
      // 页面跳转时 mCurrentFocus 可能短暂为 null。只重读窗口，禁止重发已完成的点击。
      const focus = ctx.activity();
      if (!message || state.blocker || (focus && !focus.startsWith(app + '/')) || Date.now() >= deadline) {
        operations.push({ type:'wait', target:'到达 ' + link.to, route:name, frames,ms:Date.now()-start,
          ok: !message, message, blocked: !!message, blockerPage: state.blocker ? state.page : undefined });
        if (message) return operations;
        justArrived = true;
        break;
      }
      await sleep(Math.min(250, deadline-Date.now()));
    }
  }
  return operations;
}
