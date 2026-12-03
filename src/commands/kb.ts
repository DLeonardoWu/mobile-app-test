// kb 子命令：管理安全键盘坐标表（list / show / set）
import { EXIT } from '../exit.ts';
import { deviceScreen, ensureKb, kbList, loadKb, saveKb, setKey } from '../kb.ts';
import { getOpt } from './args.ts';

export function kbCmd(args: string[], json: boolean): number {
  const sub = args[1];
  if (sub === 'list') {
    const list = kbList();
    if (json) console.log(JSON.stringify(list, null, 2));
    else if (!list.length) console.log('（暂无键盘坐标表）');
    else for (const k of list) console.log(`${k.app.padEnd(18)} ${k.name.padEnd(10)} ${k.screen.padEnd(10)} ${k.keys} 键`);
    return EXIT.OK;
  }
  if (sub === 'show') {
    const app = getOpt(args, '--app');
    const name = getOpt(args, '--keyboard');
    const screen = getOpt(args, '--screen') ?? (getOpt(args, '--serial') ? deviceScreen(getOpt(args, '--serial')!) : '');
    if (!app || !name || !screen) { console.error('用法: mtest kb show --app <pkg> --keyboard <name> [--screen WxH|--serial S]'); return EXIT.USAGE; }
    const map = loadKb(app, name, screen);
    if (!map) { console.error(`✗ 找不到键盘表 ${app}/${name}@${screen}`); return EXIT.USAGE; }
    if (json) console.log(JSON.stringify(map, null, 2));
    else {
      console.log(`${app}/${name} @ ${screen}`);
      for (const [ch, [x, y]] of Object.entries(map.keys)) console.log(`  ${ch.padEnd(3)} (${x}, ${y})`);
    }
    return EXIT.OK;
  }
  if (sub === 'set') {
    const app = getOpt(args, '--app');
    const name = getOpt(args, '--keyboard');
    const screen = getOpt(args, '--screen') ?? (getOpt(args, '--serial') ? deviceScreen(getOpt(args, '--serial')!) : '');
    const ch = getOpt(args, '--char');
    const x = Number(getOpt(args, '--x'));
    const y = Number(getOpt(args, '--y'));
    if (!app || !name || !screen || !ch || !Number.isFinite(x) || !Number.isFinite(y)) {
      console.error('用法: mtest kb set --app <pkg> --keyboard <name> --char <c> --x <n> --y <n> [--screen WxH|--serial S]');
      return EXIT.USAGE;
    }
    const map = ensureKb(app, name, screen);
    setKey(map, ch, x, y);
    saveKb(map);
    if (json) console.log(JSON.stringify({ ok: true, app, keyboard: name, screen, char: ch, x, y, keys: Object.keys(map.keys).length }));
    else console.log(`✓ ${app}/${name}@${screen} 设 ${ch} = (${x}, ${y})（共 ${Object.keys(map.keys).length} 键）`);
    return EXIT.OK;
  }
  console.error('用法: mtest kb <list|show|set> ...');
  return EXIT.USAGE;
}
