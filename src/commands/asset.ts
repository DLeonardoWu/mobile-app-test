// asset 子命令：查看/登记资产（流程 / 页面 / 元素锚点）
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { EXIT } from '../exit.ts';
import { listFlows, listPages, loadFlow, loadPageMap, saveFlow, type FlowAsset, type FlowStep, type Assertion } from '../assetlib.ts';
import { validateCase } from '../validate.ts';
import type { CaseFile } from '../types.ts';
import { getOpt } from './args.ts';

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
    if (!casePath) { console.error('用法: mtest asset import --case <case.yaml>'); return EXIT.USAGE; }
    let raw: unknown;
    try { raw = parse(readFileSync(casePath, 'utf8')); } catch (e) { console.error(`✗ 读取失败: ${(e as Error).message}`); return EXIT.USAGE; }
    const vr = validateCase(raw);
    if (!vr.ok) { console.error(`✗ 用例未通过校验:\n${vr.errors.map((x) => `[${x.path}] ${x.message}`).join('\n')}`); return EXIT.USAGE; }
    const flow = toFlowAsset(raw as CaseFile);
    saveFlow(flow);
    if (json) console.log(JSON.stringify({ ok: true, app: flow.app, flow: flow.id, steps: flow.intent_steps.length }, null, 2));
    else console.log(`✓ 已登记流程资产: ${flow.app}/${flow.id}（${flow.intent_steps.length} 步，${flow.assertions.length} 断言）`);
    return EXIT.OK;
  }
  console.error('用法: mtest asset <list|show|import> ...');
  return EXIT.USAGE;
}

// 用例 → 流程资产：ai 步骤转 intent_steps，expect 汇总成 assertions
function toFlowAsset(c: CaseFile): FlowAsset {
  const intent_steps: FlowStep[] = [];
  const assertions: Assertion[] = [];
  for (const s of c.steps) {
    if ('ai' in s) {
      const list = Array.isArray(s.ai) ? s.ai : [s.ai as string];
      for (const it of list) intent_steps.push({ intent: it });
      for (const a of s.expect ?? []) assertions.push(toAssertion(a));
    } else if (s.action === 'assert') {
      assertions.push(toAssertion(s.assertion));
    } else if (s.expect) {
      for (const a of s.expect) assertions.push(toAssertion(a));
    }
  }
  return {
    id: c.id,
    app: c.app,
    title: c.title,
    intent_steps,
    assertions,
    preconditions: (c.preconditions ?? {}) as Record<string, unknown>,
    observations: [],
  };
}

function toAssertion(a: { type: string; text?: string; value?: string; id?: string; activity?: string }): Assertion {
  if (a.type === 'textVisible') return { fact: 'text_visible', value: a.text };
  if (a.type === 'textAbsent') return { fact: 'text_absent', value: a.text };
  if (a.type === 'valueEquals') return { fact: 'value_equals', value: a.value };
  if (a.type === 'elementPresent') return { fact: 'element_present', id: a.id, value: a.text };
  if (a.type === 'activityEquals') return { fact: 'activity_equals', value: a.activity };
  return { fact: 'text_visible', value: a.text };
}
