// issue 子命令：记录/查看某个 app 踩过的坑（bad cases / known issues）
import { EXIT } from '../exit.ts';
import { loadIssues, upsertIssue, type KnownIssue } from '../assetlib.ts';
import { getOpt } from './args.ts';

interface CaseArgs {
  id: string;
  category: KnownIssue['category'];
  symptom: string;
  workaround: string;
  confidence: 'confirmed' | 'observed';
}

export function issueCmd(args: string[], json: boolean): number {
  const sub = args[1];
  const app = getOpt(args, '--app');
  if (sub === 'add') {
    const id = getOpt(args, '--id');
    const category = (getOpt(args, '--category') ?? 'other') as KnownIssue['category'];
    const symptom = getOpt(args, '--symptom');
    const workaround = getOpt(args, '--workaround');
    const confidence = (getOpt(args, '--confidence') ?? 'confirmed') as 'confirmed' | 'observed';
    const scopes = (getOpt(args, '--scope') ?? 'global').split(',').map((s) => s.trim()).filter(Boolean);
    if (!app || !id || !symptom || !workaround) {
      console.error('用法: mtest issue add --app <pkg> --id <slug> --category <...> --symptom "<现象>" --workaround "<解法>" [--scope rule:phone,page:home,flow:X,kb:pwd] [--confidence confirmed|observed]');
      return EXIT.USAGE;
    }
    const issue: KnownIssue = { id, category, symptom, workaround, confidence, date: new Date().toISOString().slice(0, 10), scopes };
    upsertIssue(app, issue);
    if (json) console.log(JSON.stringify({ ok: true, app, issue }));
    else console.log(`✓ 已记录坑: [${category}] ${id}`);
    return EXIT.OK;
  }
  if (sub === 'list') {
    if (!app) {
      console.error('用法: mtest issue list --app <pkg> [--scope rule:X|page:X|flow:Y|kb:Z|global]');
      return EXIT.USAGE;
    }
    const scope = getOpt(args, '--scope');
    let issues = loadIssues(app);
    if (scope) {
      // scope 命中规则：issue.scopes 含 scope，或含 global（全局坑总是相关）
      issues = issues.filter((i) => {
        const sc = i.scopes ?? ['global'];
        return sc.includes(scope) || sc.includes('global');
      });
    }
    if (json) {
      console.log(JSON.stringify(issues, null, 2));
      return EXIT.OK;
    }
    if (!issues.length) {
      console.log('（暂无记录）');
      return EXIT.OK;
    }
    for (const i of issues) {
      console.log(`[${i.category}] ${i.id}`);
      console.log(`  现象: ${i.symptom}`);
      console.log(`  解法: ${i.workaround}`);
      if (i.confidence) console.log(`  置信: ${i.confidence}${i.date ? '  (' + i.date + ')' : ''}`);
    }
    return EXIT.OK;
  }
  console.error('用法: mtest issue <add|list> ...');
  return EXIT.USAGE;
}
