// replay 子命令：从资产库生成重放计划（agent 拿计划去设备上按锚点重放，失效才看图重定位）
import { EXIT } from '../exit.ts';
import { planReplay } from '../replay.ts';
import { getOpt } from './args.ts';

export function replayCmd(args: string[], json: boolean): number {
  const sub = args[1];
  if (sub === 'plan') {
    const app = getOpt(args, '--app');
    const flowId = getOpt(args, '--flow');
    if (!app || !flowId) {
      console.error('用法: mtest replay plan --app <pkg> --flow <id>');
      return EXIT.USAGE;
    }
    const plan = planReplay(app, flowId);
    if (!plan.ok) {
      if (json) console.log(JSON.stringify(plan, null, 2));
      else console.error(`✗ ${plan.message}`);
      return EXIT.USAGE;
    }
    if (json) {
      console.log(JSON.stringify(plan, null, 2));
    } else {
      console.log(`重放计划: ${app}/${flowId}`);
      for (const s of plan.steps) {
        const cand = s.anchors.map((a) => `${a.kind}="${a.value}"`).join(' > ') || '（无锚点，需看图探索）';
        console.log(`  [${s.matched ? '命中' : '探索'}] ${s.intent}  → ${cand}`);
      }
      if (plan.needsExploration.length) console.log(`\n需探索: ${plan.needsExploration.join('; ')}`);
    }
    return EXIT.OK;
  }
  console.error('用法: mtest replay <plan> ...');
  return EXIT.USAGE;
}
