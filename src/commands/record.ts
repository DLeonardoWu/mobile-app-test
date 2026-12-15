// record 子命令：步骤级测试记录（start / step / finish）
import { EXIT } from '../exit.ts';
import { addStep, finishRun, resultLabel, startRun } from '../record.ts';
import { getOpt } from './args.ts';

export function recordCmd(args: string[], json: boolean): number {
  const sub = args[1];
  if (sub === 'start') {
    const name = getOpt(args, '--name') ?? 'run';
    const app = getOpt(args, '--app');
    const caseId = getOpt(args, '--case');
    const runId = startRun(name, app, caseId);
    if (json) console.log(JSON.stringify({ ok: true, runId, name, app, caseId }));
    else console.log(runId);
    return EXIT.OK;
  }
  if (sub === 'step') {
    const runId = getOpt(args, '--run');
    const name = getOpt(args, '--name');
    const status = (getOpt(args, '--status') ?? 'pass') as 'pass' | 'fail' | 'blocked';
    const shot = getOpt(args, '--shot');
    const note = getOpt(args, '--note');
    if (!runId || !name) {
      console.error('用法: mtest record step --run <runId> --name <步骤名> [--status pass|fail] [--shot <png>] [--note "..."]');
      return EXIT.USAGE;
    }
    try {
      const seq = addStep(runId, name, status, shot, note);
      if (json) console.log(JSON.stringify({ ok: true, runId, seq, name, status, shot: !!shot, note }));
      else console.log(`✓ 步骤 ${seq}: ${name} ${resultLabel[status]}${shot ? '（含截图）' : ''}`);
      return EXIT.OK;
    } catch (e) {
      console.error(`✗ ${(e as Error).message}`);
      return EXIT.USAGE;
    }
  }
  if (sub === 'finish') {
    const runId = getOpt(args, '--run');
    const result = (getOpt(args, '--result') ?? 'pass') as 'pass' | 'fail' | 'blocked';
    if (!runId) {
      console.error('用法: mtest record finish --run <runId> [--result pass|fail]');
      return EXIT.USAGE;
    }
    try {
      const actual = finishRun(runId, result);
      if (json) console.log(JSON.stringify({ ok: actual === 'pass', runId, result: actual }));
      else console.log(`${resultLabel[actual]} 报告已生成: reports/${runId}/report.md`);
      return actual === 'pass' ? EXIT.OK : actual === 'blocked' ? EXIT.ENV : EXIT.FAIL;
    } catch (e) {
      console.error(`✗ ${(e as Error).message}`);
      return EXIT.USAGE;
    }
  }
  console.error('用法: mtest record <start|step|finish> ...');
  return EXIT.USAGE;
}
