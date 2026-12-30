// 报告归集：以「用例」为单位汇总执行记录。
// 面板按这个结构展示——每个用例一条，点进去看它的历史 run；
// 没跑过的用例也要出现（空着），新加的用例文件自动进入列表。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { inferCaseId, reportsDir } from './record.ts';
import { sectionApp } from './sections.ts';

const ROOT = process.cwd();

export interface CaseRef {
  caseId: string;
  title: string;
  app: string;
  file: string; // cases/ 下的文件名
  steps: number;
}

export type RunSource = 'manual' | 'replay' | 'unknown';

// 只归类最近一次自动阻塞的实际原因。原始设备返回、账号标识及凭证不进入列表接口。
export function blockerGroup(reason:unknown){
  const text=typeof reason==='string'?reason:'';
  if(/钱包事件凭证/.test(text))return '钱包事件凭证';
  if(/收支凭证/.test(text))return '钱包收支凭证';
  if(/数字身份尚未开通/.test(text))return '数字身份';
  if(/系统通知摘要/.test(text))return '风险通知';
  if(/工会会费入口/.test(text))return '工会会费';
  if(/快付凭证/.test(text))return '快付回执';
  if(/已核实消费订单|收银台分支|原消费和关联退款/.test(text))return '历史消费凭证';
  if(/口径冲突|需先澄清/.test(text))return '原表口径';
  if(/缺本行受控商户|缺同额历史商户凭证|缺少.*消费订单/.test(text))return '支付订单';
  if(/没有转钱收款检查|缺少可恢复的关闭样本|缺少相应开关状态/.test(text))return '开关或授权';
  if(/缺少已挂失实名|未登记唯一可核实的浙商银行境外钱包/.test(text))return '钱包样本';
  if(/无发出记录/.test(text))return '红包记录';
  if(/已开通列表为暂无|缺少签约商户/.test(text))return '快付签约';
  if(/元管家列表为空/.test(text))return '元管家卡片';
  if(/仍在同一(?:开立)?短信页/.test(text))return '验证码提示';
  if(/未在前台|不在前台|未载入|未加载|服务入口不稳定|等待预期页面超时|控件缺失|设备|网络异常/.test(text))return '设备或页面';
  return '其他待核实';
}
// 只显示已知的失败断言类别。正文可读性与入口缺失分开，原因中可能含有设备数据。
export function failureGroup(reason:unknown){
  const text=typeof reason==='string'?reason:'';
  if(text.includes('text_visible=钱包快付服务协议'))return '快付协议入口未找到';
  if(text.includes('正文却为《浙商银行浙银普惠用户隐私政策》'))return '快付协议正文错配';
  if(text.includes('快付协议正文检查失败'))return '快付协议正文未通过';
  if(text.includes('未读到指定标题，正文候选 0 字')||text.includes('协议正文检查未通过'))return '协议正文未读到';
  return '其他待核实';
}
export interface RunRef {
  blocker?:string;
  failure?:string;
  source: RunSource;
  batchId?: string;
  runId: string;
  name: string;
  caseId: string | null;
  app: string;
  result: 'running' | 'pass' | 'fail' | 'blocked' | string;
  steps: number;
  time: string;
  finishedAt?: string;
}

export interface CaseReport extends CaseRef {
  runs: RunRef[]; // 新→旧
  lastResult: string | null;
  lastTime: string | null;
  passCount: number;
  failCount: number;
  blockedCount: number;
}

export function listCaseRefs(): CaseRef[] {
  const dir = join(ROOT, 'cases');
  if (!existsSync(dir)) return [];
  const out: CaseRef[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.case.yaml'))) {
    try {
      const raw = parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>;
      out.push({
        caseId: String(raw.id ?? f.replace(/\.case\.yaml$/, '')),
        title: String(raw.title ?? ''),
        app: String(raw.app ?? ''),
        file: f,
        steps: Array.isArray(raw.steps) ? raw.steps.length : 0,
      });
    } catch {
      out.push({ caseId: f.replace(/\.case\.yaml$/, ''), title: '（解析失败）', app: '', file: f, steps: 0 });
    }
  }
  return out.sort((a, b) => a.caseId.localeCompare(b.caseId));
}

export function listRuns(): RunRef[] {
  const dir = reportsDir();
  if (!existsSync(dir)) return [];
  const out: RunRef[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n, 'meta.json');
    if (!existsSync(p)) continue;
    try {
      const m = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
      const name = String(m.name ?? m.assetId ?? n);
      out.push({
        runId: String(m.runId ?? n),
        source: m.source === 'replay' || m.source === 'manual' ? m.source : 'unknown',
        batchId: typeof m.batchId === 'string' ? m.batchId : undefined,
        name,
        // 老记录没有 caseId：读的时候按名字推，避免历史数据全掉进「未关联」
        caseId: (m.caseId as string | undefined) ?? inferCaseId(name) ?? null,
        app: String(m.app ?? ''),
        result: String(m.result ?? '?'),
        ...(m.result==='blocked'&&m.source==='replay'?{blocker:blockerGroup(m.reason)}:{}),
        ...(m.result==='fail'&&m.source==='replay'?{failure:failureGroup(m.reason)}:{}),
        steps: Number(m.steps ?? 0),
        time: String(m.startedAt ?? ''),
        finishedAt: m.finishedAt ? String(m.finishedAt) : undefined,
      });
    } catch {
      /* 坏 meta 跳过 */
    }
  }
  return out.sort((a, b) => (a.time < b.time ? 1 : -1));
}

// 按单次记录统计，分母包含阻塞，不包含尚未完成的 run。
export function sourceStats(runs: RunRef[]) {
  return (['manual', 'replay', 'unknown'] as const).map(source => {
    const subset = runs.filter(r => r.source === source);
    const count = (result: string) => subset.filter(r => r.result === result).length;
    const pass = count('pass'), fail = count('fail'), blocked = count('blocked');
    const total = pass + fail + blocked;
    return { source, total, pass, fail, blocked, running: count('running'), rate: total ? Math.round(100 * pass / total) : null };
  });
}

export interface CaseReportBundle {
  bySource: ReturnType<typeof sourceStats>;
  cases: CaseReport[];
  /** 找不到对应用例文件的 run（比如名字没带 id） */
  unlinked: RunRef[];
  summary: { cases: number; run: number; passed: number; failed: number; blocked: number; running: number; notRun: number };
}

export function buildCaseReports(): CaseReportBundle {
  const cases = listCaseRefs();
  const runs = listRuns().filter(r => r.app !== sectionApp || !/^(CHECK-|AI-)/.test(r.caseId||''));
  const byCase = new Map<string, RunRef[]>();
  for (const r of runs) {
    if (!r.caseId) continue;
    byCase.set(r.caseId, [...(byCase.get(r.caseId) ?? []), r]);
  }
  const known = new Set(cases.map((c) => c.caseId));
  const reports: CaseReport[] = cases.map((c) => {
    const list = byCase.get(c.caseId) ?? [];
    return {
      ...c,
      runs: list,
      lastResult: list[0]?.result ?? null,
      lastTime: list[0]?.time ?? null,
      passCount: list.filter((r) => r.result === 'pass').length,
      failCount: list.filter((r) => r.result === 'fail').length,
      blockedCount: list.filter((r) => r.result === 'blocked').length,
    };
  });
  const unlinked = runs.filter((r) => !r.caseId || !known.has(r.caseId));
  return {
    bySource: sourceStats(runs),
    cases: reports,
    unlinked,
    summary: {
      cases: reports.length,
      run: runs.length,
      running: runs.filter(r => r.result === 'running').length,
      passed: runs.filter((r) => r.result === 'pass').length,
      failed: runs.filter((r) => r.result === 'fail').length,
      blocked: runs.filter((r) => r.result === 'blocked').length,
      notRun: reports.filter((r) => r.runs.length === 0).length,
    },
  };
}
