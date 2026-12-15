// 确定性执行器：把「选择器」落到设备上（dump 层级 → 匹配元素 → 算中心 → adb 注入）。
// explore 用它执行确定性步骤并记录轨迹；heal 也可复用。
import { adbCmd, deviceSnapshot } from './device.ts';
import { runCmd } from './util.ts';
import { parseXml, parseBounds, type XmlNode } from './xml.ts';

interface FlatNode {
  node: XmlNode;
  bounds: [number, number, number, number] | null;
}

function flatten(root: XmlNode): FlatNode[] {
  const out: FlatNode[] = [];
  const walk = (n: XmlNode): void => {
    out.push({ node: n, bounds: parseBounds(n.attrs) });
    for (const c of n.children) walk(c);
  };
  for (const c of root.children) walk(c);
  return out;
}

export interface SimpleSelector {
  id?: string;
  text?: string;
  desc?: string;
}

function matches(node: XmlNode, sel: SimpleSelector): boolean {
  const a = node.attrs;
  if (sel.id !== undefined && a['resource-id'] !== sel.id) return false;
  if (sel.text !== undefined && a.text !== sel.text) return false;
  if (sel.desc !== undefined && a['content-desc'] !== sel.desc) return false;
  return true;
}

export type FindResult =
  | { ok: true; x: number; y: number; hierarchy: string }
  | { ok: false; message: string };

export function findElement(serial: string, sel: SimpleSelector): FindResult {
  const snap = deviceSnapshot(serial);
  if (!snap.ok || !snap.hierarchy) return { ok: false, message: snap.message ?? '层级获取失败' };
  const root = parseXml(snap.hierarchy);
  if (!root) return { ok: false, message: '层级解析失败' };
  for (const f of flatten(root)) {
    if (f.bounds && matches(f.node, sel)) {
      const [l, t, r, b] = f.bounds;
      return { ok: true, x: Math.floor((l + r) / 2), y: Math.floor((t + b) / 2), hierarchy: snap.hierarchy };
    }
  }
  return { ok: false, message: `未找到目标元素: ${JSON.stringify(sel)}` };
}

export function tap(serial: string, x: number, y: number): { ok: boolean; message?: string } {
  const r = runCmd(adbCmd(), ['-s', serial, 'shell', 'input', 'tap', String(x), String(y)]);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  return { ok: r.ok, message: r.ok ? undefined : r.stderr };
}

export function typeText(serial: string, text: string): { ok: boolean; message?: string } {
  // adb input text 需要把空格转成 %s，且不能含特殊 shell 字符
  const escaped = text.replace(/ /g, '%s');
  const r = runCmd(adbCmd(), ['-s', serial, 'shell', 'input', 'text', escaped]);
  if (r.error) return { ok: false, message: `adb 不可用: ${r.error}` };
  return { ok: r.ok, message: r.ok ? undefined : r.stderr };
}

/**
 * 慢速逐字输入。known-issue `fast-input-drops`：一次性 input text 11 位手机号只进 4 位，
 * 必须 0.3~1s/字 并且输完回读校验。慢是特性，不是缺陷。
 */
export async function typeTextSlow(
  serial: string, text: string, delayMs = 350,
): Promise<{ ok: boolean; typed: number; message?: string }> {
  let typed = 0;
  for (const ch of text) {
    const r = typeText(serial, ch);
    if (!r.ok) return { ok: false, typed, message: r.message ?? `输入 "${ch}" 失败` };
    typed += 1;
    if (delayMs > 0) await sleep(delayMs);
  }
  return { ok: true, typed };
}

/** 异步等待。回放里所有轮询都用它，别再阻塞主线程。 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
