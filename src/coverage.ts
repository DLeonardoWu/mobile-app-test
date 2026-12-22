import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {listData} from './data.ts';
import {walletInventory,dataDependency} from './dataDependency.ts';
import {receiptStatus} from './receiptStatus.ts';
import {sampleCheck} from './sampleCheck.ts';
import {merchantEvidence} from './merchantEvidence.ts';
import { assetsDir } from './assetlib.ts';
import { caseRows, type CaseRow } from './panel.ts';

export type CatalogItem = {
  number: number; line: number; title: string; module: string; feature: string;
  prerequisite?: string; entry?: string; steps?: string[]; expected?: string; caution?: string;
  grade: string; priority: string; batch: string;
};
export type Catalog = { sha256: string; items: CatalogItem[] };
type Verdict = '通过' | '失败' | '部分验证' | '阻塞' | '未执行' | '暂跳';
type Finding = { ids: string; status: Verdict; category: string; note: string };
type Review = {
  sha256: string; date: string; findings: Finding[]; conflicts?: Record<string, string>;
  added?: number[];
  replacements?: Record<string, string>;
  latest?: { round: number; checked: number[] };
};
const verdicts: Verdict[] = ['通过', '失败', '部分验证', '阻塞', '未执行', '暂跳'];

// 表格的可行性评级、工程预检、真机验收是三种独立信息。历史脚本的通过不改变验收结论。
export function buildCoverage(catalog: Catalog, review: Review, cases: CaseRow[], samples:ReturnType<typeof listData>=[]) {
  if (!catalog.sha256 || catalog.sha256 !== review.sha256) throw new Error('用例表已变化，请重新核对结论和编号');
  const ids = new Set(catalog.items.map(i => i.number));
  if (!ids.size || ids.size !== catalog.items.length ||
      catalog.items.some(i => !Number.isSafeInteger(i.number) || i.number < 1 || i.number > ids.size)) {
    throw new Error('原表序号缺失或重复');
  }
  for (const key of Object.keys(review.conflicts ?? {})) {
    if (!ids.has(Number(key)) || String(Number(key)) !== key) throw new Error('冲突序号无效 ' + key);
  }
  const findings = new Map<number, Finding>();
  for (const f of review.findings) {
    if (!verdicts.includes(f.status) || !f.category?.trim() || !f.note?.trim()) throw new Error('缺少核查结论');
    for (const part of String(f.ids).split(',')) {
      if (!/^\d+(-\d+)?$/.test(part)) throw new Error('序号格式无效');
      const [first, last = first] = part.split('-').map(Number);
      if (!ids.has(first) || !ids.has(last) || first > last || last-first >= ids.size) throw new Error('序号范围错误 ' + part);
      for (let i = first; i <= last; i++) {
        if (!ids.has(i) || findings.has(i)) throw new Error('未知或重复的核查编号 ' + i);
        findings.set(i, f);
      }
    }
  }
  const latest = review.latest;
  const checked = new Set(latest?.checked);
  if (latest && (!Number.isSafeInteger(latest.round) || latest.round < 1 ||
      !Array.isArray(latest.checked) || !checked.size || checked.size !== latest.checked.length ||
      latest.checked.some(id => !ids.has(id) || ['暂跳','未执行'].includes(findings.get(id)?.status ?? '未执行')))) {
    throw new Error('最近批次的编号重复、无对应结论或不在执行范围内');
  }
  const index = new Map<string, CaseRow>();
  const duplicates = new Set<string>();
  for (const row of cases) {
    if (index.has(row.id)) duplicates.add(row.id);
    index.set(row.id, row);
  }
  for (const [number, key] of Object.entries(review.replacements ?? {})) {
    const prefix = 'CASE-' + number.padStart(3,'0') + '-';
    if (!review.conflicts?.[number] || !key.startsWith(prefix) || !/^[A-Z0-9-]+$/.test(key) ||
        !index.has(key) || duplicates.has(key)) throw new Error('替代脚本编号无效 ' + number);
  }
  const added = new Set(review.added ?? []);
  if (review.added && (!Array.isArray(review.added) || added.size !== review.added.length || review.added.some(id => !ids.has(id)))) {
    throw new Error('本批新增用例编号重复或无效');
  }
  const inventory=walletInventory(samples);
  const rows = catalog.items.map(item => {
    const id = 'CASE-' + String(item.number).padStart(3,'0');
    const f = findings.get(item.number);
    if (!f) throw new Error('缺少核查结论 ' + id);
    const conflict = duplicates.has(id) ? '工程编号重复' : review.conflicts?.[item.number];
    const linked = review.replacements?.[item.number] ?? (conflict ? undefined : id);
    const file = linked ? index.get(linked) : undefined;
    if (added.has(item.number) && !file) throw new Error('本批新增用例没有对应工程脚本 ' + id);
    const ready = f.status !== '暂跳' && !!file && file.sedimented !== false && !file.replayErrors.length && !file.manualChecks;
    const stage = f.status === '暂跳' ? '暂跳' : !file ? (conflict ? '编号冲突' : '待编写')
      : file.fundGroup ? '资金往返' : ready ? '预检通过' : !file.sedimented ? '待建流程' : file.manualChecks ? '需人工核对' : '待完善回放';
    // 新环境可能先报数据缺失。摘要仍要展示预检实际返回的人工验收限制。
    const firstError = file?.replayErrors[0];
    const manualError = file?.manualChecks ? file.replayErrors.find(error => error.includes('人工核对')) : undefined;
    const reason = manualError && firstError !== manualError ? manualError + '；' + firstError : firstError;
    return { ...item, id, receiptCheck:file&&f.status!=='暂跳'?receiptStatus(file.id,samples):undefined, dependency:f.status==='暂跳'?undefined:dataDependency(item.number,inventory), sampleCheck:sampleCheck(item.number,samples), merchantCheck:merchantEvidence(item.number,samples), status:f.status, category:f.category, note:f.note, conflict, stage,
      runs:file?.runs ?? 0, lastResult:file?.lastResult ?? null, lastSource:file?.lastSource, lastReplay:file?.lastReplay, priorChecks:file?.priorChecks ?? [],
      exists:index.has(id), ready, script:file?.title, scriptId:file?.id, app:file?.app, sitEffect:file?.sitEffect, replayScope:file?.replayScope, fundGroup:file?.fundGroup, canRun:ready && !!file?.singleWeb, hasFlow:!!file?.sedimented,
      added:added.has(item.number), checked:checked.has(item.number),
      preflight: !file ? conflict ?? '尚未编写工程用例' : file.fundGroup?'仅限批量回归中的固定资金往返，额度和核账状态单独检查':reason ?? (ready ? '静态预检通过' : stage) };
  });
  const count = (set: typeof rows) => Object.fromEntries(verdicts.map(status => [status, set.filter(r => r.status === status).length]));
  const counts = count(rows);
  return { inventory, date:review.date, sha256:catalog.sha256, total:rows.length, inScope:rows.length - counts['暂跳'], counts, rows,
    latest:latest && { round:latest.round, total:checked.size, counts:count(rows.filter(r => r.checked)) },
    added:added.size, pending:rows.filter(r => r.stage === '待编写').length,
    unresolved:rows.filter(r => r.stage === '编号冲突').length,
    authored:rows.filter(r => r.scriptId).length, flows:rows.filter(r => r.hasFlow).length,
    scopedAuthored:rows.filter(r => r.scriptId && r.status !== '暂跳').length,
    numbered:rows.filter(r => r.exists).length, ready:rows.filter(r => r.ready).length,
    conflicts:rows.filter(r => r.conflict).length };
}

export function coverage() {
  const app = 'cn.gov.pbc.dcep';
  const dir = join(assetsDir(), 'apps', app);
  const file = join(dir, 'catalog.json');
  if (!existsSync(file)) return null;
  return buildCoverage(JSON.parse(readFileSync(file, 'utf8')),
    parse(readFileSync(join(dir, 'review.yaml'), 'utf8')), caseRows().filter(c => c.app === app),listData({app,env:'sit'}));
}
