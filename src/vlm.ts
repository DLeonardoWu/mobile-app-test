// 本地视觉模型（Ollama / qwen2.5vl）语义定位：截图 → 指令 → 目标坐标。
// 用于 explore 的 ai 步骤（语义驱动），不需要云端 API Key。
// 可通过 MTEST_VLM_BASE_URL / MTEST_VLM_MODEL 覆盖。

export interface VlmLocate {
  x: number;
  y: number;
  text?: string;
}

// 3B 模型有时把坐标返回成数组 [min,max] 或字符串，这里统一归一化成单个整数（数组取中心）
function coerceCoord(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : null;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  if (Array.isArray(v) && v.length > 0) {
    const nums = v.map((x) => Number(x)).filter((n) => Number.isFinite(n));
    if (nums.length === 0) return null;
    return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
  }
  return null;
}

export type VlmResult = { ok: true; locate: VlmLocate } | { ok: false; message: string };

// 供 heal 用：定位元素并返回它的可见文本标签（text 必填），用于"旧选择器失效后找到新锚点"
export async function locateLabelWithVlm(png: Buffer, hint: string): Promise<VlmResult> {
  const baseUrl = (process.env.MTEST_VLM_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = process.env.MTEST_VLM_MODEL ?? 'qwen2.5vl:3b';
  const b64 = png.toString('base64');
  const prompt = `这是一张 Android 手机截图（1080x2400，原点左上）。
请找到与 "${hint}" 语义最接近的单个可点击元素，返回它中心点坐标和它显示的文本标签。
只输出一行 JSON：{"x": <整数>, "y": <整数>, "text": "<该元素的可见文本>"}`;
  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt, images: [b64] }],
        stream: false,
        options: { temperature: 0 },
      }),
    });
    if (!res.ok) return { ok: false, message: `VLM 请求失败: HTTP ${res.status}` };
    const j = (await res.json()) as { message?: { content?: string } };
    const content = j.message?.content ?? '';
    const m = content.match(/\{[^{}]*\}/);
    if (!m) return { ok: false, message: `VLM 未返回 JSON: ${content.slice(0, 200)}` };
    const parsed = JSON.parse(m[0]) as { x?: unknown; y?: unknown; text?: unknown };
    const x = coerceCoord(parsed.x);
    const y = coerceCoord(parsed.y);
    if (x === null || y === null) return { ok: false, message: `VLM 坐标无效: ${m[0]}` };
    return { ok: true, locate: { x, y, text: typeof parsed.text === 'string' ? parsed.text : hint } };
  } catch (e) {
    return { ok: false, message: `VLM 调用异常: ${(e as Error).message}` };
  }
}

export async function locateWithVlm(png: Buffer, instruction: string): Promise<VlmResult> {
  const baseUrl = (process.env.MTEST_VLM_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = process.env.MTEST_VLM_MODEL ?? 'qwen2.5vl:3b';
  const b64 = png.toString('base64');
  const prompt = `这是一张 Android 手机截图（分辨率 1080x2400，坐标原点在左上角，x 向右、y 向下）。
用户要执行的操作："${instruction}"
请判断当前屏幕应该点击的单个 UI 元素，返回它中心点的像素坐标。
只输出一行 JSON，不要解释：{"x": <整数>, "y": <整数>}
如果该操作需要在点击后才输入文字，额外加字段 "text": "<要输入的文字>"。`;

  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt, images: [b64] }],
        stream: false,
        options: { temperature: 0 },
      }),
    });
    if (!res.ok) return { ok: false, message: `VLM 请求失败: HTTP ${res.status}` };
    const j = (await res.json()) as { message?: { content?: string } };
    const content = j.message?.content ?? '';
    const m = content.match(/\{[^{}]*\}/);
    if (!m) return { ok: false, message: `VLM 未返回 JSON: ${content.slice(0, 200)}` };
    const parsed = JSON.parse(m[0]) as { x?: unknown; y?: unknown; text?: unknown };
    const x = coerceCoord(parsed.x);
    const y = coerceCoord(parsed.y);
    if (x === null || y === null) return { ok: false, message: `VLM 坐标无效: ${m[0]}` };
    return { ok: true, locate: { x, y, text: typeof parsed.text === 'string' ? parsed.text : undefined } };
  } catch (e) {
    return { ok: false, message: `VLM 调用异常: ${(e as Error).message}` };
  }
}
