// heal 子命令：heal <id> [--step x] 产出 patch 提案；heal apply <id> --yes 应用
import { EXIT } from '../exit.ts';
import { healAsset, healApply } from '../heal.ts';

export async function healCmd(args: string[], json: boolean): Promise<number> {
  const id = args[1];
  if (!id) {
    console.error('用法: mtest heal <id> [--step <stepId>]  或  mtest heal apply <id> --yes');
    return EXIT.USAGE;
  }
  if (id === 'apply') {
    const target = args[2];
    if (!target) {
      console.error('用法: mtest heal apply <id> --yes');
      return EXIT.USAGE;
    }
    if (!args.includes('--yes')) {
      console.error('自愈会改动资产，必须加 --yes 确认（人工 review 后）');
      return EXIT.POLICY;
    }
    const r = healApply(target);
    if (json) console.log(JSON.stringify({ ok: r.ok, message: r.message }, null, 2));
    else console.log(r.ok ? `✓ ${r.message}` : `✗ ${r.message}`);
    return r.exit;
  }
  const sIdx = args.indexOf('--step');
  const stepId = sIdx >= 0 ? args[sIdx + 1] : undefined;
  const r = await healAsset(id, stepId);
  if (json) console.log(JSON.stringify({ ok: r.ok, message: r.message, proposal: r.proposal }, null, 2));
  else if (r.ok) {
    console.log(`✓ 已生成 heal 提案（共 ${r.proposal!.patches.length} 个 patch）：`);
    for (const p of r.proposal!.patches) {
      if (p.ok) {
        console.log(`  [${p.stepId}] ${JSON.stringify(p.oldSelector)} → ${JSON.stringify(p.newSelector)}  (${p.x},${p.y})`);
      } else {
        console.log(`  [${p.stepId}] ✗ ${p.error}`);
      }
    }
    console.log(`\n确认无误后运行: mtest heal apply ${id} --yes`);
  } else {
    console.error(`✗ ${r.message}`);
  }
  return r.exit;
}
