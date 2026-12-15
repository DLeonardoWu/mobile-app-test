// secure-input：安全键盘坐标盲点输入（绕过 FLAG_SECURE / 防注入的密码框）。
// 先恢复原生输入法（防不可见 IME 让键盘不弹），再按键盘表逐字符盲点。
import { EXIT } from '../exit.ts';
import { blindTap, deviceScreen, ensureNativeIme, loadKb } from '../kb.ts';
import { getOpt } from './args.ts';
import { pickSerial } from './serial.ts';

export async function secureInputCmd(args: string[], json: boolean): Promise<number> {
  const app = getOpt(args, '--app');
  const keyboard = getOpt(args, '--keyboard') ?? 'pwd';
  const text = getOpt(args, '--text');
  const picked = pickSerial(getOpt(args, '--serial'));
  const delay = Number(getOpt(args, '--delay') ?? '0.2');
  if (!app || !text || !picked.ok) {
    console.error('用法: mtest secure-input --serial <S> --app <pkg> --keyboard <name> --text <密码> [--delay 0.2] [--screen WxH]');
    return EXIT.USAGE;
  }
  const serial = picked.serial;
  const screen = getOpt(args, '--screen') ?? deviceScreen(serial);
  const map = loadKb(app, keyboard, screen);
  if (!map) {
    console.error(`✗ 找不到键盘表 ${app}/${keyboard}@${screen}；先用 mtest kb set 校准`);
    return EXIT.USAGE;
  }
  const ime = await ensureNativeIme(serial);
  const r = await blindTap(serial, map, text, delay);
  if (json) console.log(JSON.stringify({ ok: r.ok, app, keyboard, screen, tapped: r.tapped, ime, message: r.message }, null, 2));
  else if (r.ok) console.log(`✓ 盲点输入完成: ${app}/${keyboard}@${screen}（${r.tapped} 键，IME: ${ime}）`);
  else console.error(`✗ ${r.message}`);
  return r.ok ? EXIT.OK : EXIT.USAGE;
}
