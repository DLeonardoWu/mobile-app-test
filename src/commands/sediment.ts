// sediment 子命令：把一次执行的事实写回资产库（观测 + 锚点命中/失效）
// agent 驱动探索时，每点对/没点对一个元素，就把事实沉淀下来，资产越用越准。
import { EXIT } from '../exit.ts';
import { loadFlow, type AnchorKind } from '../assetlib.ts';
import { sedimentFlow, sedimentStep } from '../replay.ts';
import { getOpt, hasFlag } from './args.ts';

export function sedimentCmd(args: string[], json: boolean): number {
  const sub = args[1];
  if (sub === 'observation') {
    const app = getOpt(args, '--app');
    const flowId = getOpt(args, '--flow');
    const result = getOpt(args, '--result') as 'pass' | 'fail' | undefined;
    const note = getOpt(args, '--note');
    if (!app || !flowId || (result !== 'pass' && result !== 'fail')) {
      console.error('用法: mtest sediment observation --app <pkg> --flow <id> --result pass|fail [--note "..."]');
      return EXIT.USAGE;
    }
    const flow = loadFlow(app, flowId);
    if (!flow) { console.error(`✗ 找不到流程 ${flowId}（app ${app}）`); return EXIT.USAGE; }
    sedimentFlow(flow, result, note);
    if (json) console.log(JSON.stringify({ ok: true, flow: flowId, result, observations: flow.observations.length }));
    else console.log(`✓ 已记观测: ${flowId} ${result}（累计 ${flow.observations.length} 条）`);
    return EXIT.OK;
  }
  if (sub === 'anchor') {
    const app = getOpt(args, '--app');
    const page = getOpt(args, '--page');
    const intent = getOpt(args, '--intent');
    const kind = getOpt(args, '--kind') as AnchorKind | undefined;
    const value = getOpt(args, '--value');
    const miss = hasFlag(args, '--miss');
    const validKinds = ['resource-id', 'text', 'desc', 'vision'];
    if (!app || !page || !intent || !kind || !value || !validKinds.includes(kind)) {
      console.error('用法: mtest sediment anchor --app <pkg> --page <p> --intent "<语义>" --kind resource-id|text|desc|vision --value "<值>" [--miss]');
      return EXIT.USAGE;
    }
    sedimentStep(app, page, intent, kind, value, !miss);
    if (json) console.log(JSON.stringify({ ok: true, app, page, intent, kind, value, hit: !miss }));
    else console.log(`✓ 已沉淀 ${miss ? '失效' : '命中'}: ${intent} ← ${kind}="${value}"`);
    return EXIT.OK;
  }
  console.error('用法: mtest sediment <observation|anchor> ...');
  return EXIT.USAGE;
}
