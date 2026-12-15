// 只执行显式导航动作。对话框与滚动不会在未知页面自动触发。
import type { Selector, Step, WaitAfter } from './types.ts';
import { adbCmd } from './device.ts';
import { sleep, tap } from './executor.ts';
import { deviceScreen } from './kb.ts';
import { runCmd } from './util.ts';

type Direction = 'up' | 'down' | 'left' | 'right';
export type NavigationAction = { guard?: Selector; timeoutMs?: number } & (
  | { type: 'tap'; target: Selector }
  | { type: 'wait'; target: Selector; absent?: boolean }
  | { type: 'swipe'; direction: Direction }
  | { type: 'scrollUntil'; direction: Direction; target: Selector; maxSwipes: number; guard: Selector }
  | { type: 'back' }
  | { type: 'dismiss'; guard: Selector; target: Selector }
);

export interface ActionResult {
  type: NavigationAction['type'];
  target?: string;
  ms: number;
  ok: boolean;
  blocked?: boolean;
  message?: string;
  swipes?: number;
  route?: string;
  blockerPage?: string;
}

export function actionsFor(step: Step): NavigationAction[] | undefined {
  if ('ai' in step) return step.actions;
  switch (step.action) {
    case 'tap': return [{ type: 'tap', target: step.target }];
    case 'swipe': return [{ type: 'swipe', direction: step.direction }];
    case 'back': return [{ type: 'back' }];
    case 'pressKey': return ['BACK', 'KEYCODE_BACK'].includes(step.key) ? [{ type: 'back' }] : undefined;
    default: return undefined;
  }
}

export function waitAction(wait: WaitAfter): NavigationAction {
  return { type: 'wait', target: wait.target, absent: wait.type === 'notVisible', timeoutMs: wait.timeoutMs };
}

export function validSelector(s: Selector | undefined): boolean {
  if (!s || typeof s !== 'object' || !(s.id || s.text || s.desc || (s.textContains && s.className))) return false;
  return Object.entries(s).every(([k, v]) => {
    if (['id','text','desc','textContains','className'].includes(k)) return typeof v === 'string' && !!v.trim() && !v.includes('${');
    if (k === 'index') return Number.isSafeInteger(v) && v >= 0;
    return ['enabled','checked','selected'].includes(k) && typeof v === 'boolean';
  });
}

export function navigationError(actions: NavigationAction[]): string | undefined {
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 32) return '动作序列需包含 1 到 32 个动作';
  for (const [i, a] of actions.entries()) {
    const fields: Record<string, string[]> = {
      tap: ['target'], wait: ['target','absent'], swipe: ['direction'], back: [],
      scrollUntil: ['target','direction','maxSwipes'], dismiss: ['target'],
    };
    const error = `子动作 ${i + 1} 格式无效`;
    if (!a || typeof a.type !== 'string' || !Object.hasOwn(fields, a.type)) return error;
    const allowed = ['type','guard','timeoutMs', ...fields[a.type]];
    if (Object.keys(a).some(k => !allowed.includes(k))) return error;
    if (a.timeoutMs !== undefined && (!Number.isSafeInteger(a.timeoutMs) || a.timeoutMs <= 0)) return error;
    if ((a.guard !== undefined || a.type === 'dismiss' || a.type === 'scrollUntil') && !validSelector(a.guard)) return error;
    if (a.type !== 'back' && a.type !== 'swipe' && !validSelector(a.target)) return error;
    if ((a.type === 'swipe' || a.type === 'scrollUntil') && !['up','down','left','right'].includes(a.direction)) return error;
    if (a.type === 'wait' && a.absent !== undefined && typeof a.absent !== 'boolean') return error;
    if (a.type === 'scrollUntil' && (!Number.isInteger(a.maxSwipes) || a.maxSwipes < 1 || a.maxSwipes > 8)) return error;
  }
}

export interface NodeBounds {
  node: { attrs: Record<string, string> };
  bounds: [number, number, number, number];
}
export interface Screen {
  serial: string;
  nodes(force?: boolean): NodeBounds[];
  activity(force?: boolean): string;
  invalidate(): void;
}

export function describeAction(a: NavigationAction): string {
  if (!a || typeof a !== 'object') return '无效动作';
  const target = 'target' in a ? a.target : undefined;
  return [a.type, 'direction' in a && a.direction, a.type === 'wait' && a.absent && '消失',
    target?.id || target?.text || target?.desc || target?.textContains, target?.index !== undefined && `第${target.index+1}项`].filter(Boolean).join(' ');
}

export function select(nodes: NodeBounds[], s: Selector): NodeBounds[] {
  const clean = (v: string) => (v ?? '').replace(/\s+/g, '');
  const hits = nodes.filter(({ node: { attrs: at } }) =>
    (!s.id || at['resource-id'] === s.id) &&
    (!s.text || clean(at.text) === clean(s.text)) &&
    (!s.textContains || clean(at.text).includes(clean(s.textContains))) &&
    (!s.className || s.className === at.class) &&
    (!s.desc || clean(at['content-desc']) === clean(s.desc)) &&
    (s.enabled === undefined || at.enabled === String(s.enabled)) &&
    (s.checked === undefined || at.checked === String(s.checked)) &&
    (s.selected === undefined || at.selected === String(s.selected)));
  return s.index === undefined ? hits : hits.slice(s.index, s.index + 1);
}

function swipe(serial: string, direction: Direction, screen: string): boolean {
  const [w,h] = screen.split('x').map(Number);
  if (!w || !h) return false;
  const positions = { up: [.5,.76,.5,.29], down: [.5,.29,.5,.76], left: [.8,.5,.2,.5], right: [.2,.5,.8,.5] };
  const pixels = positions[direction].map((n,i) => String(Math.round(n * (i % 2 ? h : w))));
  return runCmd(adbCmd(), ['-s',serial,'shell','input','swipe',...pixels,'350']).ok;
}

export async function navigate(ctx: Screen, app: string, a: NavigationAction, timeout: number, pageError?: () => string | undefined, reuseFrame = false): Promise<ActionResult> {
  const start = Date.now();
  const deadline = start + (a.timeoutMs ?? timeout);
  const result: ActionResult = { type: a.type, target: describeAction(a), ms: 0, ok: false };
  const end = (message?: string, blocked?: boolean) => ({ ...result, ok: !message, message, blocked, ms: Date.now() - start });
  const screen = a.type === 'scrollUntil' || a.type === 'swipe' ? deviceScreen(ctx.serial) : '';
  let dismissed = false;
  for (;;) {
    if (!reuseFrame) ctx.invalidate();
    else ctx.activity(true);
    reuseFrame = false;
    const nodes = ctx.nodes().filter(({ node: {attrs}, bounds: [l,t,r,b] }) =>
      (!attrs.package || attrs.package === app) && r > l && b > t && attrs['visible-to-user'] !== 'false');
    const focus = ctx.activity();
    if (!focus) {
      // H5 弹层切换时系统可能暂时没有焦点。丢弃旧帧并重新核对，不重放上一动作。
      if (Date.now() >= deadline) return end('无法读取前台窗口', true);
      await sleep(Math.min(200, deadline - Date.now()));
      continue;
    }
    if (!focus.startsWith(app + '/')) return end('目标应用不在前台', true);
    const mismatch = pageError?.();
    if (mismatch) return end(mismatch, true);
    const guarded = !a.guard || select(nodes, a.guard).length > 0;
    if (nodes.length) {
      if (a.type === 'dismiss' && !guarded) return end();
      if (guarded && !dismissed) {
        if (a.type === 'back') {
          return runCmd(adbCmd(), ['-s', ctx.serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK']).ok ? end() : end('返回失败');
        }
        const hits = a.type === 'swipe' ? [] : select(nodes, a.target);
        if (a.type === 'wait') {
          if ((hits.length > 0) !== !!a.absent) return end();
        } else if (a.type === 'swipe' || a.type === 'scrollUntil') {
          if (hits.length) return end();
          if (a.type === 'scrollUntil' && (result.swipes ?? 0) >= a.maxSwipes) return end('达到滚动上限，请核对滚动方向、容器和目标标记');
          if (!swipe(ctx.serial, a.direction, screen)) return end('滑动失败或分辨率不可用', true);
          result.swipes = (result.swipes ?? 0) + 1;
          if (a.type === 'swipe') return end();
        } else {
          if (hits.length > 1) return end(`定位匹配多个控件（${hits.length} 个），请补充唯一 ID、控件类别或 index`, true);
          if (hits.length && hits[0].node.attrs.enabled !== 'false') {
            const [l,t,r,b] = hits[0].bounds;
            if (!tap(ctx.serial, Math.floor((l+r)/2), Math.floor((t+b)/2)).ok) return end('点击失败');
            if (a.type === 'tap') return end();
            dismissed = true;
          }
        }
      }
    }
    if (Date.now() >= deadline) {
      if (!nodes.length || !guarded) return end('页面标记未满足或层级不可用', true);
      if (a.type === 'tap') {
        const hits = select(nodes, { ...a.target, index: undefined });
        if (a.target.index !== undefined && hits.length <= a.target.index) {
          return end(`需要第 ${a.target.index + 1} 个匹配项，当前仅有 ${hits.length} 个。请核对测试数据和列表加载状态`, true);
        }
        if (hits.length && hits.every(h => h.node.attrs.enabled === 'false')) return end('目标仍不可用，请核对前置条件', true);
        return end(`未找到 ${describeAction(a)}，请核对控件 ID、文案及可见范围`);
      }
      return end(dismissed ? '弹窗仍未关闭' : '等待目标状态超时');
    }
    await sleep(Math.min(200, deadline - Date.now()));
  }
}
