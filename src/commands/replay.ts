// replay 子命令：从资产库生成重放计划；真回放时按锚点定位 + 步骤级断言 + 失败留证。
import { EXIT } from '../exit.ts';
import { withDevice } from '../batch.ts';
import { describeAction } from '../navigation.ts';
import { checkReplay } from '../preflight.ts';
import { planReplay } from '../replay.ts';
import { inspectPage, runReplay } from '../replayRun.ts';
import { getOpt } from './args.ts';
import { pickSerial } from './serial.ts';

function timeout(args: string[], name: string): number | undefined {
  if (!args.some(a => a === name || a.startsWith(name + '='))) return undefined;
  return Number(getOpt(args, name));
}

export async function replayCmd(args: string[], json: boolean): Promise<number> {
  const sub = args[1];
  if (sub === 'inspect') {
    const app = getOpt(args, '--app');
    if (!app) return EXIT.USAGE;
    const device = pickSerial(getOpt(args, '--serial'));
    if (!device.ok) { console.error(device.message); return device.code; }
    const state = inspectPage(app, device.serial);
    const candidates = state.candidates.filter(c => c.matched > 0);
    if (json) console.log(JSON.stringify({ ok: !!state.page && !state.blocker, ...state, candidates }, null, 2));
    else {
      console.log(state.page ? `当前页面：${state.page}` : state.problem);
      if (state.blocker) console.log(state.blocker);
      if (!state.page) for (const c of candidates) console.log(`  ${c.page} 缺少：${c.missing.join('、')}`);
    }
    return state.page && !state.blocker ? EXIT.OK : EXIT.ENV;
  }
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
    const { errors } = checkReplay(plan);
    if (json) {
      console.log(JSON.stringify({ ...plan, replayReady: !errors.length, replayErrors: errors }, null, 2));
    } else {
      console.log(`重放计划: ${app}/${flowId}`);
      for (const s of plan.steps) {
        const cand = (Array.isArray(s.actions) && s.actions.map(a => a && describeAction(a)).join(' → ')) || s.anchors.map((a) => `${a.kind}="${a.value}"`).join(' > ') || (s.assertOnly ? '仅断言' : s.action?.type ?? (s.input?.before === 'none' ? '直接输入' : '（无锚点，需看图探索）'));
        const flags = [s.path ? [s.path[0].from,...s.path.map(l=>l.to)].join(' → ') : s.source, s.visionOnly ? 'vision-only' : '', s.input ? `input:${s.input.type}` : ''].filter(Boolean).join(',');
        console.log(`  [${s.needsExploration ? '探索' : '命中'}] ${s.intent}   → ${cand}${flags ? `  (${flags})` : ''}`);
      }
      for (const e of errors) console.log(`  ⛔ ${e}`);
      if (plan.needsExploration.length) console.log(`\n需探索: ${plan.needsExploration.join('; ')}`);
    }
    return EXIT.OK;
  }

  if (sub === 'run') {
    const app = getOpt(args, '--app');
    const flowId = getOpt(args, '--flow');
    if (!app || !flowId) {
      console.error('用法: mtest replay run --app <pkg> --flow <id> [--serial S] [--timeout ms] [--assert-timeout ms] [--skip-unanchored] [--no-sediment] [--no-evidence] [--no-capture] [--logcat] [--no-input]');
      return EXIT.USAGE;
    }
    const picked = pickSerial(getOpt(args, '--serial'));
    if (!picked.ok) {
      if (json) console.log(JSON.stringify({ ok: false, blocked: true, flowId, message: picked.message }));
      else console.error(`✗ ${picked.message}`);
      return picked.code;
    }
    const r = await withDevice(picked.serial, () => runReplay(app, flowId, picked.serial, {
      stepTimeoutMs: timeout(args, '--timeout'),
      assertionTimeoutMs: timeout(args, '--assert-timeout'),
      skipUnanchored: args.includes('--skip-unanchored'),
      sediment: !args.includes('--no-sediment'),
      evidence: !args.includes('--no-evidence'),
      noInput: args.includes('--no-input'),
      capture: !args.includes('--no-capture'),
      logcat: args.includes('--logcat'),
    }));
    if (json) {
      console.log(JSON.stringify(r, null, 2));
    } else {
      console.log(`回放 ${app}/${flowId} · 设备 ${picked.serial}（${picked.source}）`);
      for (const s of r.steps) {
        const mark = s.ok ? '✓' : s.blocked ? '⛔' : '✗';
        console.log(`  ${mark} ${s.intent}  ${s.action}  ${s.ms}ms${s.message ? '  ' + s.message : ''}`);
        for (const op of s.operations ?? []) console.log(`      ${op.ok ? '✓' : '✗'} ${op.route ? op.route + ' · ' : ''}${op.target}  ${op.ms}ms`);
        for (const a of s.assertions ?? []) console.log(`      ${a.ok ? '✓' : '✗'} 断言 ${a.fact}=${a.value}`);
      }
      for (const a of r.assertions) console.log(`  ${a.ok ? '✓' : '✗'} 末态断言 ${a.fact}=${a.value}`);
      if (r.sediment) console.log(`  沉淀: 命中 ${r.sediment.hits} / 失效 ${r.sediment.misses}`);
      if (r.runId) console.log(`  证据: reports/${r.runId}/`);
      if (r.healProposal) console.log(`  自愈建议: ${r.healProposal}`);
      console.log(`\n总耗时 ${(r.totalMs / 1000).toFixed(2)}s · ${r.blocked ? '阻塞' : r.ok ? '通过' : '未通过'}${r.message ? ' · ' + r.message : ''}`);
    }
    return r.blocked ? EXIT.ENV : r.ok ? EXIT.OK : EXIT.FAIL;
  }

  console.error('用法: mtest replay <inspect|plan|run> ...');
  return EXIT.USAGE;
}
