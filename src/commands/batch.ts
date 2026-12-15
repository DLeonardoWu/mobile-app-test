import { BatchError, listBatches, loadBatch, planBatch, requestStop, runBatch, validateSelection } from '../batch.ts';
import { EXIT } from '../exit.ts';
import { getOpt } from './args.ts';
import { pickSerial } from './serial.ts';

export async function batchCmd(args: string[], json: boolean): Promise<number> {
  const sub = args[1];
  const emit = (v: unknown) => console.log(JSON.stringify(v, null, 2));
  try {
    if (sub === 'list') {
      const rows = listBatches();
      if (json) emit({ ok: true, batches: rows });
      else for (const b of rows) console.log(`${b.batchId}  ${b.result}  通过 ${b.summary.pass}/${b.summary.total}`);
      return EXIT.OK;
    }
    if (sub === 'stop') {
      requestStop(args[2]);
      if (json) emit({ ok: true }); else console.log('已请求在当前用例结束后停止');
      return EXIT.OK;
    }
    let b;
    if (sub === 'show') {
      b = loadBatch(args[2]);
      if (!b) throw new BatchError('批次不存在');
    } else {
      if (!['plan','run'].includes(sub)) throw new BatchError('用法: mtest batch plan|run|list|show|stop');
      const app = getOpt(args, '--app') ?? '';
      const ids = (getOpt(args, '--cases') ?? '').split(',').map(s => s.trim());
      const retries = Number(getOpt(args, '--retries') ?? (args.includes('--retries') ? NaN : 1));
      const selection = { app, ids, retries };
      validateSelection(selection);
      if (sub === 'plan') {
        const items = planBatch(selection, getOpt(args, '--serial'));
        const ok = items.every(i => i.status === 'queued');
        if (json) emit({ ok, items });
        else for (const i of items) console.log(`${i.id}  ${i.reason ?? '静态预检通过'}`);
        return ok ? EXIT.OK : EXIT.POLICY;
      }
      const device = pickSerial(getOpt(args, '--serial'));
      if (!device.ok) {
        if (json) emit(device); else console.error(device.message);
        return device.code;
      }
      b = await runBatch(selection, device.serial, json ? undefined : batch => {
        const c = batch.items.find(i => i.status === 'running');
        if (c) console.log(`[${batch.summary.done}/${batch.items.length}] ${c.id} ${c.step}/${c.stepCount} ${c.intent ?? '检查前台'}`);
        else if (!batch.summary.done) console.log(batch.batchId);
      });
    }
    if (json) emit({ ok: b.result === 'pass', ...b });
    else {
      for (const i of b.items) console.log(`${i.id}  ${i.status}  ${i.reason || i.runId || ''}`);
      console.log(`${b.batchId} · ${b.result} · 通过 ${b.summary.pass}/${b.summary.total} · 重试 ${b.summary.retries} 次`);
    }
    return b.result === 'pass' ? EXIT.OK : b.result === 'fail' ? EXIT.FAIL : EXIT.ENV;
  } catch (e) {
    if (!(e instanceof BatchError)) throw e;
    if (json) emit({ ok: false, message: e.message }); else console.error(e.message);
    return EXIT.USAGE;
  }
}
