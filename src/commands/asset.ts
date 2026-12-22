// asset 子命令：查看/登记/同步/绑定资产（流程 / 页面 / 元素锚点）。
//   import  单条用例 → 流程资产（首次登记）
//   sync    用用例重新生成流程（步骤级断言/输入绑定），保留观测、页面、已绑定锚点
//   bind    把按意图解析出的锚点固化到流程步骤上（之后回放不再依赖中文意图匹配）
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { EXIT } from '../exit.ts';
import {
  listFlows, listPages, loadFlow, loadPageMap, saveFlow,
  type FlowAsset, type FlowInput, type FlowStep,
} from '../assetlib.ts';
import { looksLikeInput, toAssertion } from '../preflight.ts';
import { actionsFor } from '../navigation.ts';
import { loadRoutes, findPath } from '../routes.ts';
import { bindFlow } from '../replay.ts';
import { validateCase } from '../validate.ts';
import type { CaseFile, Step } from '../types.ts';
import { getOpt } from './args.ts';

const CASES = join(process.cwd(), 'cases');

function readCase(path: string): { file: string; caseFile: CaseFile } | { file: string; error: string } {
  try {
    const raw = parse(readFileSync(path, 'utf8'));
    const vr = validateCase(raw);
    if (!vr.ok) return { file: path, error: vr.errors.map((e) => `[${e.path}] ${e.message}`).join('; ') };
    return { file: path, caseFile: raw as CaseFile };
  } catch (e) {
    return { file: path, error: (e as Error).message };
  }
}

/** 从意图 + 用例数据猜输入方式；猜不到就不绑，回放会 blocked 而不是假装输入过。 */
export function inferInput(intent: string, c: CaseFile): FlowInput | undefined {
  if (!looksLikeInput(intent)) return undefined;
  const keys = Object.keys(c.preconditions?.data ?? {});
  const pick = (re: RegExp) => keys.find((k) => re.test(k));
  if (/错误|无效/.test(intent)) return undefined; // 负向用例不能自动套用正常凭据
  if (/金额/.test(intent)) return { type: 'keypad', ref: pick(/amount/i), keyboard: 'amount' };
  if (/登录密码/.test(intent)) return { type: 'secure', ref: pick(/loginPwd/i), keyboard: 'login', before: 'tap' };
  if (/支付密码|账户密码/.test(intent)) {
    return {
      type: /账户密码/.test(intent) ? 'text' : 'secure',
      ref: pick(/payPwd|bankPwd|pwd/i),
      keyboard: 'pwd',
      before: /盲点/.test(intent) ? 'none' : 'tap',
    };
  }
  if (/姓名/.test(intent)) return { type: 'ime', ref: pick(/name/i) };
  if (/手机号/.test(intent)) return { type: 'text', ref: pick(/phone/i) };
  if (/银行卡号|卡号/.test(intent)) return { type: 'text', ref: pick(/card/i) };
  if (/钱包编号/.test(intent)) return { type: 'text', ref: pick(/wallet.*id/i) };
  if (/验证码|动态码/.test(intent)) return { type: 'text', ref: pick(/code|sms|captcha/i) };
  return undefined;
}

// 用例 → 流程资产：每个 ai 步骤带自己的断言与输入绑定
export function toFlowAsset(c: CaseFile, prev?: FlowAsset | null): FlowAsset {
  const intent_steps: FlowStep[] = [];

  for (const s of c.steps) {
    if ('ai' in s && s.toPage) {
      intent_steps.push({ stepId: s.id, intent: describeAction(s), toPage: s.toPage, waitAfter: s.waitAfter,
        assertions: (s.expect ?? []).map(toAssertion) });
      continue;
    }
    const actions = actionsFor(s);
    if (actions) {
      intent_steps.push({ stepId: s.id, intent: describeAction(s), actions, waitAfter: s.waitAfter,
        assertions: (s.expect ?? []).map(toAssertion) });
      continue;
    }
    if ('ai' in s) {
      const list = Array.isArray(s.ai) ? s.ai : [s.ai as string];
      const intent = list.join(' → ');
      const step: FlowStep = { stepId: s.id, waitAfter: s.waitAfter, unsupported: list.length > 1 ? '复合动作需拆分' : undefined, intent, assertions: (s.expect ?? []).map(toAssertion) };
      const input = s.expect?.some(a => a.type === 'manualCheck' || a.type === 'sitCheck') ? undefined : inferInput(intent, c);
      if (input) step.input = input;
      intent_steps.push(step);
      continue;
    }
    if (s.action === 'assert') {
      intent_steps.push({ stepId: s.id, intent: `断言 ${s.id}`, assertOnly: true, assertions: [toAssertion(s.assertion)] });
      continue;
    }
    // 保留源步骤位置。尚不能无损表示的动作必须显式阻塞，不能转换成一次普通点击。
    intent_steps.push({ stepId: s.id, intent: describeAction(s), assertions: (s.expect ?? []).map(toAssertion),
      unsupported: `尚不支持直接回放 ${s.action}，需探索` });
  }

  // 旧流程的锚点/页面/手势按意图合并回来，别把探索成果丢了
  if (prev) {
    for (const step of intent_steps) {
      if (step.assertOnly || step.unsupported || step.actions || step.toPage) continue;
      const matches = prev.intent_steps.filter(s => s.intent === step.intent && (!s.stepId || s.stepId === step.stepId));
      if (matches.length !== 1) continue;
      const old = matches[0];
      if (old.actions) {
        step.actions = old.actions;
        delete step.input;
      } else if (old.input) step.input = old.input;
      const inputOnly = step.input?.before === 'none';
      if (old.anchors?.length && !inputOnly) step.anchors = old.anchors;
      if (old.page && !inputOnly) step.page = old.page;
      if (old.action) step.action = old.action;
      if (old.timeoutMs) step.timeoutMs = old.timeoutMs;
    }
  }

  const flow: FlowAsset = {
    id: c.id,
    app: c.app,
    title: c.title,
    intent_steps,
    assertions: prev?.assertions ?? [],
    preconditions: { ...(prev?.preconditions ?? {}), ...(c.preconditions ?? {}) },
    observations: prev?.observations ?? [],
  };
  if (!c.preconditions?.requirements) delete flow.preconditions.requirements;
  if (prev?.pages?.length) flow.pages = prev.pages;
  let page = c.preconditions?.startPage;
  if (page) {
    const book = loadRoutes(c.app);
    if (!Object.hasOwn(book.pages, page)) throw new Error('起始页未登记');
    const visited = new Set([page]);
    for (const s of intent_steps) {
      if (!s.toPage) continue;
      for (const link of findPath(book, page, s.toPage)) visited.add(link.to);
      page = s.toPage;
    }
    flow.pages = [...visited];
  } else delete flow.preconditions.startPage;
  if (prev?.stepTimeoutMs) flow.stepTimeoutMs = prev.stepTimeoutMs;
  return flow;
}

function describeAction(s: Step): string {
  if ('ai' in s) return typeof s.ai === 'string' ? s.ai : s.ai.join(' → ');
  switch (s.action) {
    case 'tap': return `点击 ${s.target?.text ?? s.target?.id ?? s.target?.desc ?? '目标'}`;
    case 'fill': return `输入 ${s.id}`;
    case 'swipe': return `滑动 ${s.direction}`;
    case 'back': return '返回';
    case 'pressKey': return `按键 ${s.key}`;
    default: return '操作';
  }
}

function caseFiles(app?: string): { path: string; c: CaseFile }[] {
  if (!existsSync(CASES)) return [];
  const out: { path: string; c: CaseFile }[] = [];
  for (const f of readdirSync(CASES).filter((n) => n.endsWith('.case.yaml'))) {
    const path = join(CASES, f);
    const r = readCase(path);
    if ('error' in r) continue;
    if (app && r.caseFile.app !== app) continue;
    out.push({ path, c: r.caseFile });
  }
  return out;
}

function syncCase(c: CaseFile): { id: string; steps: number; anchored: number; routed: number; inputs: number } {
  const prev = loadFlow(c.app, c.id);
  const flow = toFlowAsset(c, prev);
  saveFlow(flow);
  return {
    id: flow.id,
    steps: flow.intent_steps.length,
    routed: flow.intent_steps.filter(s => s.toPage).length,
    anchored: flow.intent_steps.filter((s) => s.anchors?.length).length,
    inputs: flow.intent_steps.filter((s) => s.input).length,
  };
}

export function assetCmd(args: string[], json: boolean): number {
  const sub = args[1];
  const app = getOpt(args, '--app') ?? args[2];

  if (sub === 'list') {
    if (!app) { console.error('用法: mtest asset list --app <pkg>'); return EXIT.USAGE; }
    const flows = listFlows(app);
    const pages = listPages(app);
    if (json) console.log(JSON.stringify({ app, flows, pages }, null, 2));
    else {
      console.log(`app ${app}: ${flows.length} 流程, ${pages.length} 页面`);
      for (const f of flows) console.log(`  flow  ${f}`);
      for (const p of pages) console.log(`  page  ${p}`);
    }
    return EXIT.OK;
  }

  if (sub === 'show') {
    const flowId = getOpt(args, '--flow');
    const page = getOpt(args, '--page');
    if (!app || (!flowId && !page)) { console.error('用法: mtest asset show --app <pkg> --flow <id> | --page <p>'); return EXIT.USAGE; }
    if (flowId) {
      const f = loadFlow(app, flowId);
      if (!f) { console.error(`✗ 找不到流程 ${flowId}`); return EXIT.USAGE; }
      console.log(JSON.stringify(f, null, 2));
      return EXIT.OK;
    }
    console.log(JSON.stringify({ page, elements: loadPageMap(app, page!) }, null, 2));
    return EXIT.OK;
  }

  if (sub === 'import') {
    const casePath = getOpt(args, '--case') ?? args[2];
    if (!casePath) { console.error('用法: mtest asset import --case <case.yaml> [--force]'); return EXIT.USAGE; }
    const r = readCase(casePath);
    if ('error' in r) { console.error(`✗ 用例未通过校验: ${r.error}`); return EXIT.USAGE; }
    const existing = loadFlow(r.caseFile.app, r.caseFile.id);
    if (existing && !args.includes('--force')) {
      console.error(`✗ 流程 ${r.caseFile.id} 已存在；用 --force 覆盖，或 mtest asset sync --case ${casePath}（保留观测/页面/锚点）`);
      return EXIT.USAGE;
    }
    const flow = toFlowAsset(r.caseFile, existing);
    saveFlow(flow);
    if (json) console.log(JSON.stringify({ ok: true, app: flow.app, flow: flow.id, steps: flow.intent_steps.length }, null, 2));
    else console.log(`✓ 已登记流程资产: ${flow.app}/${flow.id}（${flow.intent_steps.length} 步，步骤级断言 ${flow.intent_steps.reduce((n, s) => n + (s.assertions?.length ?? 0), 0)} 条）`);
    return EXIT.OK;
  }

  if (sub === 'sync') {
    const casePath = getOpt(args, '--case');
    const one = casePath ? readCase(casePath) : null;
    if (one && 'error' in one) { console.error(`✗ 用例未通过校验: ${one.error}`); return EXIT.USAGE; }
    const targets = one && 'caseFile' in one ? [one.caseFile] : caseFiles(app).map((x) => x.c);
    if (!targets.length) { console.error('用法: mtest asset sync --case <case.yaml> | --app <pkg>'); return EXIT.USAGE; }
    const done = targets.map((c) => syncCase(c));
    if (json) console.log(JSON.stringify({ ok: true, synced: done }, null, 2));
    else {
      for (const d of done) console.log(`✓ ${d.id}: ${d.steps} 步，目标页面 ${d.routed} 步，已绑定锚点 ${d.anchored} 步，输入绑定 ${d.inputs} 步`);
      console.log(`共同步 ${done.length} 个流程`);
    }
    return EXIT.OK;
  }

  if (sub === 'bind') {
    const flowId = getOpt(args, '--flow');
    const ids = flowId ? [flowId] : app ? listFlows(app) : [];
    if (!app || !ids.length) { console.error('用法: mtest asset bind --app <pkg> [--flow <id>] [--force]'); return EXIT.USAGE; }
    let total = 0;
    const errors: string[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const r = bindFlow(app, id, { force: args.includes('--force') });
      if (!r.ok) { errors.push(`${id}: ${r.message}`); continue; }
      total += r.bound;
      for (const m of r.missing) missing.push(`${id}: ${m}`);
      if (!json) console.log(`✓ ${id}: 绑定 ${r.bound} 步${r.missing.length ? `，无锚点 ${r.missing.length} 步` : ''}`);
    }
    if (json) console.log(JSON.stringify({ ok: !errors.length, app, bound: total, missing, errors }, null, 2));
    else for (const error of errors) console.error(`✗ ${error}`);
    if (missing.length && !json) {
      console.log('\n以下步骤仍无锚点（需探索）:');
      for (const m of missing) console.log(`  - ${m}`);
    }
    return errors.length ? EXIT.FAIL : EXIT.OK;
  }

  console.error('用法: mtest asset <list|show|import|sync|bind> ...');
  return EXIT.USAGE;
}
