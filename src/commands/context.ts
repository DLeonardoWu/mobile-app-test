// context 子命令：按流程组装"最小上下文包"——只加载该流程相关的
// 流程资产 + 页面锚点 + 键盘表 + 坑，避免把整本资产全塞进上下文。
import { EXIT } from '../exit.ts';
import { listPages, loadFlow, loadIssues, loadPageMap, type KnownIssue } from '../assetlib.ts';
import { kbList } from '../kb.ts';
import { DataFileError, resolveDataRefs } from '../data.ts';
import { getOpt } from './args.ts';

export function contextCmd(args: string[], json: boolean): number {
  const app = getOpt(args, '--app');
  const flowId = getOpt(args, '--flow');
  const pagesOpt = getOpt(args, '--pages');
  if (!app) {
    console.error('用法: mtest context --app <pkg> [--flow <id>] [--pages a,b,c] [--json]');
    return EXIT.USAGE;
  }
  const flow = flowId ? loadFlow(app, flowId) : null;
  if (flowId && !flow) {
    console.error(`✗ 找不到流程 ${flowId}（app ${app}）`);
    return EXIT.USAGE;
  }

  const pages = pagesOpt
    ? pagesOpt.split(',').map((s) => s.trim()).filter(Boolean)
    : (flow?.pages ?? listPages(app));

  const pageData = pages.map((p) => ({ page: p, elements: loadPageMap(app, p) }));

  const kb = kbList().filter((k) => k.app === app);

  const issues = loadIssues(app).filter((i: KnownIssue) => {
    const sc = i.scopes ?? ['global'];
    if (sc.includes('global')) return true;
    if (flowId && sc.includes(`flow:${flowId}`)) return true;
    // 页面级：流程经过的页面
    if (sc.some((s) => s.startsWith('page:') && pages.includes(s.slice(5)))) return true;
    // 键盘级：该 app 用到的键盘
    return sc.some((s) => s.startsWith('kb:'));
  });

  // 流程前置里的测试数据引用就地展开：执行方拿到的就是真实值，不用再翻库。
  let resolvedData: Record<string, string> = {};
  let dataErrors: { key: string; ref: string; message: string }[] = [];
  const rawData = (flow?.preconditions as { data?: Record<string, unknown> } | undefined)?.data;
  if (rawData) {
    try {
      const r = resolveDataRefs(rawData, app);
      resolvedData = r.resolved;
      dataErrors = r.errors;
    } catch (e) {
      const msg = e instanceof DataFileError ? e.message : (e as Error).message;
      dataErrors = [{ key: '*', ref: '*', message: msg }];
    }
  }

  const pack = { app, flow: flow ?? null, pages: pageData, kb, issues, data: resolvedData, dataErrors };

  if (json) {
    console.log(JSON.stringify(pack, null, 2));
    return dataErrors.length ? EXIT.ENV : EXIT.OK;
  }

  console.log(`上下文包: ${app}${flow ? ' / ' + flow.id : ''}`);
  if (flow) {
    console.log(`\n流程 ${flow.id}: ${flow.title ?? ''}`);
    flow.intent_steps.forEach((s, i) => console.log(`  ${i + 1}. ${s.intent}`));
    if (flow.assertions.length) console.log(`  断言: ${flow.assertions.map((a) => a.fact + (a.value ? '=' + a.value : '')).join(' · ')}`);
  }
  if (Object.keys(resolvedData).length) {
    console.log(`\n测试数据（已从库解析）:`);
    for (const [k, v] of Object.entries(resolvedData)) console.log(`  ${k} = ${v}`);
  }
  for (const e of dataErrors) console.log(`  ✗ 数据引用失效: ${e.key} = "${e.ref}" —— ${e.message}`);
  console.log(`\n页面 ${pageData.length} 个:`);
  for (const p of pageData) console.log(`  ${p.page}: ${p.elements.length} 个元素`);
  console.log(`\n键盘表 ${kb.length} 张:`);
  for (const k of kb) console.log(`  ${k.name}@${k.screen} (${k.keys} 键)`);
  console.log(`\n相关坑 ${issues.length} 个:`);
  for (const i of issues) console.log(`  [${i.category}] ${i.id}: ${i.symptom}`);
  return dataErrors.length ? EXIT.ENV : EXIT.OK;
}
