// 参数解析：--key value 与 --key=value 两种写法都支持。
export function getOpt(args: string[], name: string): string | undefined {
  const prefix = `${name}=`;
  const inline = args.find((a) => a.startsWith(prefix));
  if (inline !== undefined) return inline.slice(prefix.length);
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  // 别把下一个 flag 当成值（--note --result pass 的老坑）
  if (v === undefined || v.startsWith('--')) return undefined;
  return v;
}

export function hasFlag(args: string[], name: string): boolean {
  return args.includes(name) || args.some((a) => a.startsWith(`${name}=`));
}
