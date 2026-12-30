// context 子命令：按流程组装"最小上下文包"——只加载该流程相关的
// 流程资产 + 页面锚点 + 键盘表 + 坑，避免把整本资产全塞进上下文。
import { knowledge, mismatch, ruleFor } from '../knowledge.ts';
import {lookup,printReferences} from '../references.ts';
import { EXIT } from '../exit.ts';
import { loadFlow, loadPageMap } from '../assetlib.ts';
import { kbList } from '../kb.ts';
import { DataFileError, resolveDataRefs } from '../data.ts';
import { getOpt } from './args.ts';

export function contextCmd(args: string[], json: boolean): number {
  const app = getOpt(args, '--app');
  const flowId = getOpt(args, '--flow');
  const pagesOpt = getOpt(args, '--pages');
  const text=getOpt(args,'--task');
  if (!app||!/^[-\w]+(?:\.[-\w]+)*$/.test(app)||flowId&&!/^[\w-]+$/.test(flowId)) {
    console.error('用法: mtest context --app <pkg> [--flow <id>] [--pages a,b,c] [--task 业务描述] [--json]');
    return EXIT.USAGE;
  }
  const flow = flowId ? loadFlow(app, flowId) : null;
  if (flowId && !flow && !ruleFor(app,flowId)) {
    console.error(`✗ 找不到流程 ${flowId}（app ${app}）`);
    return EXIT.USAGE;
  }

  let k;
  try{k=knowledge(app,{id:flowId,flow,text,pages:pagesOpt?.split(',').map(v=>v.trim()).filter(Boolean)});}
  catch(e){console.error((e as Error).message);return EXIT.USAGE;}
  const {pages,issues}=k;
  const problem=text&&mismatch(k,text);
  const pageData=pages.map(page=>({page,elements:loadPageMap(app,page)}));
  const kb=kbList().filter(v=>v.app===app&&(!flowId&&!text||k.keys.includes(v.name)));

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

  const pack = { ...k,...lookup(app,{id:flowId,text}), problem, app, flow: flow ?? null, pages: pageData, kb, data: resolvedData, dataErrors };

  if (json) {
    console.log(JSON.stringify(pack, null, 2));
    return problem||k.errors.length ? EXIT.USAGE : dataErrors.length ? EXIT.ENV : EXIT.OK;
  }

  console.log(`上下文包: ${app}${flow ? ' / ' + flow.id : ''}`);
  for(const r of k.rules)console.log([r.title+' · '+r.via+' · '+r.source,r.given,r.expect,r.exclude,r.restore,r.pending].filter(Boolean).join('\n'));
  for(const e of [...k.errors,problem].filter(Boolean))console.log('  ✗ '+e);
  printReferences(pack);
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
  for (const i of issues) console.log(`  [${i.category}] ${i.id}: ${i.symptom} → ${i.workaround}`);
  return problem||k.errors.length ? EXIT.USAGE : dataErrors.length ? EXIT.ENV : EXIT.OK;
}
