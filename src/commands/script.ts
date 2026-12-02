// script 子命令与 run 命令的 CLI 处理层（打印 + 退出码）。
import { EXIT } from '../exit.ts';
import {
  listAssets,
  loadAsset,
  lintAsset,
  promote,
  runScript,
  verify,
} from '../script.ts';

export function scriptList(json: boolean): number {
  const items = listAssets();
  if (json) {
    console.log(JSON.stringify({ ok: true, assets: items }, null, 2));
  } else {
    if (!items.length) {
      console.log('（无资产）');
      return EXIT.OK;
    }
    console.log('state          ratio    location                    id');
    for (const it of items) {
      console.log(`${it.state.padEnd(15)}${it.ratio.toFixed(2).padEnd(9)}${it.location.padEnd(28)}${it.id}`);
    }
  }
  return EXIT.OK;
}

export function scriptShow(id: string, json: boolean): number {
  const a = loadAsset(id);
  if (!a.ok) {
    if (json) console.log(JSON.stringify({ ok: false, error: a.error }, null, 2));
    else console.error(`✗ ${a.error}`);
    return EXIT.USAGE;
  }
  if (json) console.log(JSON.stringify({ ok: true, asset: a.asset, dir: a.dir }, null, 2));
  else console.log(JSON.stringify(a.asset, null, 2));
  return EXIT.OK;
}

export function scriptLint(id: string, json: boolean): number {
  const r = lintAsset(id);
  if (json) console.log(JSON.stringify({ ok: r.ok, id, errors: r.errors, warnings: r.warnings }, null, 2));
  else {
    if (r.ok) console.log(`✓ ${id} 通过 script lint`);
    else console.error(`✗ ${id}:\n${r.errors.join('\n')}`);
    for (const w of r.warnings) console.error(`⚠ ${w}`);
  }
  return r.ok ? EXIT.OK : EXIT.POLICY;
}

export function scriptVerify(id: string, repeat: number, json: boolean): number {
  const r = verify(id, repeat);
  if (json) console.log(JSON.stringify({ ok: r.ok, id, repeat, message: r.message, results: r.results }, null, 2));
  else {
    if (r.ok) console.log(`✓ verify 完成: ${r.results!.filter((x) => x.result === 'pass').length}/${r.results!.length} 通过`);
    else console.error(`✗ ${r.message}`);
  }
  return r.exit;
}

export function scriptPromote(id: string, reviewedBy: string, json: boolean): number {
  const r = promote(id, reviewedBy);
  if (json) console.log(JSON.stringify({ ok: r.ok, id, message: r.message, asset: r.asset }, null, 2));
  else {
    if (r.ok) console.log(`✓ ${id} 晋级 verified（reviewed-by ${reviewedBy}）`);
    else console.error(`✗ ${r.message}`);
  }
  return r.exit;
}

export function runOne(id: string, json: boolean): number {
  const r = runScript(id);
  if (json) console.log(JSON.stringify({ ok: r.ok, id, message: r.message, stdout: r.stdout, stderr: r.stderr, runId: r.runId, reportDir: r.reportDir }, null, 2));
  else {
    if (r.ok) console.log(r.stdout || '✓ run 通过');
    else console.error(`✗ ${r.message ?? r.stderr ?? 'run 失败'}`);
    if (r.runId) console.log(`  报告 → ${r.reportDir}`);
  }
  return r.exit;
}
