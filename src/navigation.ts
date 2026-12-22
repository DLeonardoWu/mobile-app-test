import { listData } from './data.ts';
// 只执行显式导航动作。对话框与滚动不会在未知页面自动触发。
import type { Selector, Step, WaitAfter } from './types.ts';
import { adbCmd } from './device.ts';
import {primaryCalibration,sitProfile} from './deviceProfile.ts';
import {readSitIdentity} from './deviceIdentity.ts';
import { sleep, tap } from './executor.ts';
import { deviceScreen } from './kb.ts';
import {controlCenter,scrollGesture,viewport,visibleBox,type Viewport} from './screenLayout.ts';
import { runCmd } from './util.ts';

type Direction = 'up' | 'down' | 'left' | 'right';
export type NavigationAction = { guard?: Selector; timeoutMs?: number } & (
  | { type: 'tap'; target: Selector }
  | { type: 'calendarDay'; guard: Selector; target: Selector }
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
  frames?: number;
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
      tap: ['target'], calendarDay:['target'], wait: ['target','absent'], swipe: ['direction'], back: [],
      scrollUntil: ['target','direction','maxSwipes'], dismiss: ['target'],
    };
    const error = `子动作 ${i + 1} 格式无效`;
    if (!a || typeof a.type !== 'string' || !Object.hasOwn(fields, a.type)) return error;
    const allowed = ['type','guard','timeoutMs', ...fields[a.type]];
    if (Object.keys(a).some(k => !allowed.includes(k))) return error;
    if (a.timeoutMs !== undefined && (!Number.isSafeInteger(a.timeoutMs) || a.timeoutMs <= 0)) return error;
    if ((a.guard !== undefined || a.type === 'dismiss' || a.type === 'scrollUntil') && !validSelector(a.guard)) return error;
    if (a.type !== 'back' && a.type !== 'swipe' && !validSelector(a.target)) return error;
    if(a.type==='calendarDay'&&(a.guard?.text!=='交易时间'||!calendarValue(a.target.text||'')))return error;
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

// 只拦截实际选项，银行卡管理、转银行卡等功能入口仍可用。
export function bankChoiceError(app: string, attrs: Record<string,string>, indexed = false): string | undefined {
  if (app !== 'cn.gov.pbc.dcep') return;
  const labels = [attrs.text, attrs['content-desc']].filter(Boolean).map(x => x.replace(/\s+/g,''));
  for (const label of labels) {
    const imported = /^从(.+银行)手机银行导入/.exec(label);
    if (imported && imported[1] !== '浙商银行') return '只允许从浙商银行手机银行导入';
    if (/[,，](储蓄卡|借记卡|信用卡)[,，]/.test(label) && !label.startsWith('浙商银行')) {
      return '银行卡发卡行无法确认为浙商银行';
    }
    const option = /^(?:[\u4e00-\u9fa5A-Za-z]{1,20}银行(?:$|[,，(（\d*]|储蓄卡|借记卡|信用卡|数字人民币|绑定银行卡|钱包)|虚拟运营机构|(?:储蓄卡|信用卡|借记卡)(?:$|[,，(（\d*]))/.test(label);
    if (!option) continue;
    if (!/^浙商银行(?:$|[,，(（\d*]|储蓄卡|借记卡|信用卡|数字人民币|绑定银行卡|钱包)/.test(label)
      || /已添加|已开通/.test(label) || indexed) return '只允许唯一匹配的浙商银行及其银行卡，不按列表顺序选取';
    if (/^浙商银行(?:[,，]?(储蓄卡|借记卡|信用卡)|[(（*]|\d)/.test(label)) {
      const digits = label.replace(/\D/g,'');
      if (digits.length < 4 || !listData({app,kind:'account'}).some(d => d.verified && !d.skip && d.env === 'sit'
        && d.fields.bank === '浙商银行' && d.fields.cardNo?.endsWith(digits.slice(-4)))) {
        return '无法核对浙商银行卡与已验证 SIT 卡尾号';
      }
    }
  }
}

function swipe(serial:string, direction:Direction, view:Viewport, nodes:NodeBounds[]): boolean {
  const areas=nodes.filter(n=>n.node.attrs.scrollable==='true'&&n.node.attrs.enabled!=='false').map(n=>n.bounds);
  const pixels=scrollGesture(view,direction,areas).map(String);
  return runCmd(adbCmd(), ['-s',serial,'shell','input','swipe',...pixels,'350']).ok;
}

function calendarValue(raw:string){
  const m=raw.replace(/\s/g,'').match(/^(开始时间|结束时间)(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if(!m)return;
  const d=new Date(Date.UTC(+m[2],+m[3]-1,+m[4]));
  if(d.getUTCFullYear()!==+m[2]||d.getUTCMonth()!==+m[3]-1||d.getUTCDate()!==+m[4])return;
  return {key:m[1],year:+m[2],month:+m[3],day:+m[4]};
}
// 交易时间日期轮会暴露视窗外的数字，不能用全局第 N 个数字作为点击目标。
// 只允许在已校准的右侧日期列点击相邻可见日。每步从起止字段回读，禁止来回盲点。
export function calendarChoice(nodes:NodeBounds[],target:string,last?:number,layout=primaryCalibration.calendar){
  if(!layout)return;
  const [left,top,right,bottom]=layout.column;
  const want=calendarValue(target);
  const fields=nodes.map(n=>calendarValue(n.node.attrs.text||'')).filter(d=>d&&d.key===want?.key);
  const read=fields[0];
  if(!want||fields.length!==1||!read||read.year!==want.year||read.month!==want.month)return;
  if(read.day===want.day)return {day:read.day};
  const distance=want.day-read.day;
  if(last!==undefined&&Math.abs(distance)>=Math.abs(want.day-last))return;
  const days=nodes.filter(({node:{attrs},bounds:[x,y,r,b]})=>attrs.class==='android.widget.Button'&&
    attrs.enabled!=='false'&&/^[0-9]{1,2}$/.test(attrs.text)&&x>=left&&x<r&&r<=right&&y>=top&&y<b&&b<=bottom);
  const current=days.filter(n=>Number(n.node.attrs.text)===read.day);
  if(current.length!==1)return;
  const cy=(current[0].bounds[1]+current[0].bounds[3])/2;
  for(let i=Math.min(2,Math.abs(distance));i>0;i--){
    const hits=days.filter(n=>Number(n.node.attrs.text)===read.day+Math.sign(distance)*i);
    if(hits.length!==1)continue;
    const [l,t,r,b]=hits[0].bounds,y=Math.floor((t+b)/2);
    if((y-cy)*Math.sign(distance)>0&&Math.abs(y-cy)<=layout.maxJump)return {day:read.day,x:Math.floor((l+r)/2),y};
  }
}
export async function navigate(ctx: Screen, app: string, a: NavigationAction, timeout: number, pageError?: () => string | {pending:string} | undefined, reuseFrame = false): Promise<ActionResult> {
  const start = Date.now();
  const deadline = start + (a.timeoutMs ?? timeout);
  const result: ActionResult = { type: a.type, target: describeAction(a), ms: 0, ok: false };
  const end = (message?: string, blocked?: boolean) => ({ ...result, ok: !message, message, blocked, ms: Date.now() - start });
  let lastDay:number|undefined;
  const screen = a.type === 'scrollUntil' || a.type === 'swipe' ? deviceScreen(ctx.serial) : '';
  const device=a.type==='calendarDay'&&app===sitProfile.app?readSitIdentity(ctx.serial):undefined;
  const wheel=device?.registered&&device.profile===primaryCalibration?device.profile.calendar:undefined;
  if(a.type==='calendarDay'&&!wheel)return end('设备未通过日期轮校准检查',true);
  const view=viewport(screen);
  let absentIn='';
  let dismissed = false;
  for (;;) {
    if (!reuseFrame) ctx.invalidate();
    else if(ctx.activity()!==ctx.activity(true))ctx.invalidate();
    reuseFrame = false;
    result.frames=(result.frames??0)+1;
    const focus = ctx.activity();
    if (!focus) {
      absentIn='';
      // H5 弹层切换时系统可能暂时没有焦点。丢弃旧帧并重新核对，不重放上一动作。
      if (Date.now() >= deadline) return end('无法读取前台窗口', true);
      await sleep(Math.min(200, deadline - Date.now()));
      continue;
    }
    if (!focus.startsWith(app + '/')) return end('目标应用不在前台', true);
    const nodes = ctx.nodes().filter(({ node: {attrs}, bounds: [l,t,r,b] }) =>
      (!attrs.package || attrs.package === app) && r > l && b > t && attrs['visible-to-user'] !== 'false');
    const mismatch = pageError?.();
    if(typeof mismatch==='string'&&mismatch)return end(mismatch,true);
    if(mismatch&&typeof mismatch!=='string'){
      absentIn='';
      if(Date.now()>=deadline)return end(mismatch.pending,true);
      await sleep(Math.min(250,deadline-Date.now()));
      continue;
    }
    const guarded = !a.guard || select(nodes, a.guard).length > 0;
    if(!guarded||!nodes.length)absentIn='';
    const fresh=()=>ctx.activity(true)===focus;
    if (nodes.length) {
      if (a.type === 'dismiss' && !guarded) return end();
      if (guarded && !dismissed) {
        if(a.type==='calendarDay'){
          if(!wheel||!focus.endsWith('H5Activity')||
            !select(nodes,{text:'选择年月'}).length||!select(nodes,{text:'自定义'}).length)return end('未识别已校准的交易日期面板',true);
          const choice=calendarChoice(nodes,a.target.text||'',lastDay,wheel);
          if(!choice)return end('日历未按预期滚动或日期列不可见，请核对年月和起止日',true);
          if(choice.x===undefined||choice.y===undefined)return end();
          if(Date.now()>=deadline||ctx.activity(true)!==focus)return end('日期轮超时或前台变化',true);
          if(!tap(ctx.serial,choice.x,choice.y).ok)return end('日期轮点击失败');
          lastDay=choice.day;
          await sleep(550);
          continue;
        }
        if (a.type === 'back') {
          if(!fresh())return end('返回前窗口已变化，未发送操作',true);
          return runCmd(adbCmd(), ['-s', ctx.serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK']).ok ? end() : end('返回失败');
        }
        const hits = a.type === 'swipe' ? [] : select(nodes, a.target);
        if (a.type === 'wait') {
          if(!a.absent&&hits.length)return end();
          // 新页的首帧可能只有容器。消失条件必须在同一窗口连续两帧成立。
          if(a.absent&&!hits.length){
            if(absentIn===focus)return end();
            absentIn=focus;
          }else absentIn='';
        } else if (a.type === 'swipe' || a.type === 'scrollUntil') {
          if(!view)return end('无法确认滑动分辨率',true);
          if (hits.some(h=>visibleBox(view,h.bounds))) return end();
          if (a.type === 'scrollUntil' && (result.swipes ?? 0) >= a.maxSwipes) return end('达到滚动上限，请核对滚动方向、容器和目标标记');
          if(!fresh())return end('滑动前窗口已变化，未发送操作',true);
          if (!swipe(ctx.serial, a.direction, view, nodes)) return end('滑动失败或分辨率不可用', true);
          result.swipes = (result.swipes ?? 0) + 1;
          if (a.type === 'swipe') return end();
        } else {
          if (hits.length > 1) return end(`定位匹配多个控件（${hits.length} 个），请补充唯一 ID、控件类别或 index`, true);
          if (hits.length && hits[0].node.attrs.enabled !== 'false') {
            const excluded = bankChoiceError(app, hits[0].node.attrs, a.target.index !== undefined);
            if (excluded) return end(excluded, true);
            const size=viewport(deviceScreen(ctx.serial));
            const point=size&&controlCenter(size,hits[0].bounds);
            if(!point)return end('目标未完整显示或无法确认屏幕尺寸，未点击',true);
            if(!fresh())return end('点击前窗口已变化，未发送操作',true);
            if (!tap(ctx.serial,point.x,point.y).ok) return end('点击失败');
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
