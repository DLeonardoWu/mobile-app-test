// data 子命令：按标签查/取测试数据 + 整库自检（按需加载，不整库塞上下文）
import { EXIT } from '../exit.ts';
import {
  DataFileError,
  dataFilePath,
  getData,
  listData,
  listTags,
  loadData,
  validateData,
  type DataItem,
} from '../data.ts';
import { getOpt } from './args.ts';

function printItem(d: DataItem): void {
  const flag = d.verified === true ? '✓ 已核实' : '⚠ 未核实';
  console.log(`[${d.kind}] ${d.id}  ${flag}${d.verifiedAt ? ` ${d.verifiedAt}` : ''}`);
  if (d.env) console.log(`  env: ${d.env}`);
  if ((d.tags ?? []).length) console.log(`  tags: ${(d.tags ?? []).join(', ')}`);
  for (const [k, v] of Object.entries(d.fields)) console.log(`  ${k} = ${v}`);
  if (d.note) console.log(`  # ${d.note}`);
}

/** 把 DataFileError 转成「环境/数据错误」退出码，别让 YAML 语法错误伪装成「没数据」。 */
function guard(json: boolean, fn: () => number): number {
  try {
    return fn();
  } catch (e) {
    const msg = e instanceof DataFileError ? e.message : `测试数据库读取失败：${(e as Error).message}`;
    if (json) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`✗ ${msg}`);
    return EXIT.ENV;
  }
}

export function dataCmd(args: string[], json: boolean): number {
  const sub = args[1];

  if (sub === 'list') {
    return guard(json, () => {
      const env = getOpt(args, '--env');
      const items = listData({
        app: getOpt(args, '--app'),
        tag: getOpt(args, '--tag'),
        kind: getOpt(args, '--kind'),
        env: env === 'stable' || env === 'sit' ? env : undefined,
      });
      if (json) {
        console.log(JSON.stringify(items, null, 2));
        return EXIT.OK;
      }
      if (!items.length) {
        console.log('（无匹配数据）');
        return EXIT.OK;
      }
      for (const d of items) {
        printItem(d);
        console.log('');
      }
      return EXIT.OK;
    });
  }

  if (sub === 'get') {
    return guard(json, () => {
      const id = args[2];
      const d = id ? getData(id) : null;
      if (!d) {
        const msg = id ? `找不到数据 ${id}` : '用法: mtest data get <id>';
        if (json) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
        else console.error(`✗ ${msg}`);
        return EXIT.USAGE;
      }
      if (json) console.log(JSON.stringify(d, null, 2));
      else printItem(d);
      return EXIT.OK;
    });
  }

  if (sub === 'tags') {
    return guard(json, () => {
      const tags = listTags();
      if (json) {
        console.log(JSON.stringify(tags, null, 2));
        return EXIT.OK;
      }
      for (const t of tags) console.log(`${t.tag} (${t.count})${t.desc ? '  — ' + t.desc : ''}`);
      return EXIT.OK;
    });
  }

  if (sub === 'lint') {
    return guard(json, () => {
      const issues = validateData();
      const errors = issues.filter((i) => i.severity === 'error');
      const warnings = issues.filter((i) => i.severity === 'warning');
      const total = loadData().length;
      if (json) {
        console.log(JSON.stringify({ ok: errors.length === 0, file: dataFilePath(), total, errors, warnings }, null, 2));
        return errors.length ? EXIT.FAIL : EXIT.OK;
      }
      console.log(`数据文件: ${dataFilePath()}`);
      console.log(`条目数: ${total}   错误: ${errors.length}   警告: ${warnings.length}`);
      for (const i of errors) console.log(`  ✗ ${i.id ? `[${i.id}] ` : ''}${i.message}`);
      for (const i of warnings) console.log(`  ⚠ ${i.id ? `[${i.id}] ` : ''}${i.message}`);
      if (errors.length) {
        console.log('\n✗ 数据自检未通过');
        return EXIT.FAIL;
      }
      console.log('\n✓ 数据自检通过');
      return EXIT.OK;
    });
  }

  console.error('用法: mtest data <list|get|tags|lint> [--app X] [--tag Y] [--kind Z]');
  return EXIT.USAGE;
}
