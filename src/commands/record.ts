// record 子命令：步骤级测试记录（start / step / finish）
import { EXIT } from '../exit.ts';
import { captureManualStep } from '../replayRun.ts';
import { pickSerial } from './serial.ts';
import { addStep, finishRun, loadRun, resultLabel, startRun } from '../record.ts';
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
      console.error('用法: mtest record step --run <runId> --name <步骤名> [--status pass|fail] [--shot <png> | --capture] [--note "..."]');
      return EXIT.USAGE;
    }
    try {
      if (shot && args.includes('--capture')) throw Error('--shot 和 --capture 只能选一个');
      const run = loadRun(runId);
      if (!run || run.meta.result !== 'running') throw Error('记录不存在或已结束');
      let image: { png?: Buffer; reason?: string } = {};
      if (args.includes('--capture')) {
        if (!run.meta.app) throw Error('现场截图需在 record start 时指定 --app');
        const device = pickSerial(getOpt(args,'--serial'));
        if (!device.ok) throw Error(device.message);
        image = captureManualStep(device.serial, run.meta.app);
      }
      const seq = addStep(runId, name, status, shot ?? image.png, note, {shotReason:image.reason});
      const step = loadRun(runId)?.steps.at(-1);
      if (json) console.log(JSON.stringify({ ok: true, runId, seq, name, status, shot: !!step?.shot, shotReason: step?.shotReason, note }));
      else console.log(`✓ 步骤 ${seq}: ${name} ${resultLabel[status]}${step?.shot ? '（含截图）' : step?.shotReason ?? ''}`);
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
