// report：证据包。一次 run 结束后，把截图 / 层级 / logcat / maestro 输出归档到 reports/<runId>/，
// 并生成 report.md（给人看）+ meta.json（给机器/面板读）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deviceScreenshot, deviceSnapshot, deviceLogcat } from './device.ts';

export interface ReportMeta {
  runId: string;
  assetId: string;
  result: 'pass' | 'fail';
  startedAt: string;
  endedAt: string;
  evidence: string[];
}

function renderMarkdown(meta: ReportMeta): string {
  const lines = [
    `# 测试报告 — ${meta.runId}`,
    '',
    `- 资产：\`${meta.assetId}\``,
    `- 结果：${meta.result === 'pass' ? '✅ 通过' : '❌ 失败'}`,
    `- 开始：${meta.startedAt}`,
    '',
    '## 证据',
    '',
    ...meta.evidence.map((e) => `- [${e}](${e})`),
    '',
  ];
  return lines.join('\n');
}

export interface GenerateReportOpts {
  serial: string;
  assetId: string;
  result: 'pass' | 'fail';
  maestroOutput?: string;
  video?: Buffer;
}

export function generateReport(opts: GenerateReportOpts): { runId: string; dir: string; meta: ReportMeta } {
  const runId = `${opts.assetId}-${Date.now()}`;
  const dir = join('reports', runId);
  mkdirSync(dir, { recursive: true });
  const evidence: string[] = [];

  const shot = deviceScreenshot(opts.serial);
  if (shot.ok && shot.png && shot.png.length > 0) {
    writeFileSync(join(dir, 'screen.png'), shot.png);
    evidence.push('screen.png');
  }
  const snap = deviceSnapshot(opts.serial);
  if (snap.ok && snap.hierarchy) {
    writeFileSync(join(dir, 'hierarchy.xml'), snap.hierarchy, 'utf8');
    evidence.push('hierarchy.xml');
  }
  const logs = deviceLogcat(opts.serial);
  if (logs.ok && logs.log) {
    writeFileSync(join(dir, 'logcat.log'), logs.log, 'utf8');
    evidence.push('logcat.log');
  }
  if (opts.maestroOutput) {
    writeFileSync(join(dir, 'maestro.log'), opts.maestroOutput, 'utf8');
    evidence.push('maestro.log');
  }
  if (opts.video && opts.video.length > 0) {
    writeFileSync(join(dir, 'video.mp4'), opts.video);
    evidence.push('video.mp4');
  }

  const meta: ReportMeta = {
    runId,
    assetId: opts.assetId,
    result: opts.result,
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    evidence,
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  writeFileSync(join(dir, 'report.md'), renderMarkdown(meta), 'utf8');
  return { runId, dir, meta };
}
