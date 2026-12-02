// uiautomator dump 的极简 XML 解析器（无第三方依赖）。
// uiautomator 输出结构规整：属性恒为双引号、叶子节点自闭合，故用正则 tokenize 足够，
// 后续若遇到解析边界问题再换成 fast-xml-parser。
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

function unescape(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function parseXml(xml: string): XmlNode | null {
  try {
    const root: XmlNode = { name: '__root__', attrs: {}, children: [] };
    const stack: XmlNode[] = [root];
    const tagRe = /<(\/?)([A-Za-z][\w.:-]*)\b([^<>]*)>/g;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(xml))) {
      const closing = m[1] === '/';
      const name = m[2];
      let attrStr = m[3];
      if (closing) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const selfClose = attrStr.trimEnd().endsWith('/');
      if (selfClose) attrStr = attrStr.replace(/\/\s*$/, '');
      const attrs: Record<string, string> = {};
      const attrRe = /([\w-]+)="([^"]*)"/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrStr))) attrs[am[1]] = unescape(am[2]);
      const node: XmlNode = { name, attrs, children: [] };
      stack[stack.length - 1].children.push(node);
      if (!selfClose) stack.push(node);
    }
    return root;
  } catch {
    return null;
  }
}

export type Bounds = [number, number, number, number];

export function parseBounds(attrs: Record<string, string>): Bounds | null {
  const b = attrs.bounds ?? '';
  const m = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(b);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null;
}
