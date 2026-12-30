import {ruleFor} from './knowledge.ts';
import {readBatch} from './readBatch.ts';
import {disposition} from './caseDisposition.ts';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {livePlan} from './b04Plan.ts';
import {businessAudit} from './businessAudit.ts';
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

// 用例清单和报告复用相同的脚本映射。仅凭旧编号相同不能关联到业务目标。
function linkTargets<T extends {id:string}>(catalog: Catalog, review: Review, cases: T[]) {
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
  const index = new Map<string, T>();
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
  const links = catalog.items.map(item => {
    const id = 'CASE-' + String(item.number).padStart(3,'0');
    const f = findings.get(item.number);
    if (!f) throw new Error('缺少核查结论 ' + id);
    const conflict = duplicates.has(id) ? '工程编号重复' : review.conflicts?.[item.number];
    const linked = review.replacements?.[item.number] ?? (conflict ? undefined : id);
    const file = linked ? index.get(linked) : undefined;
    if (added.has(item.number) && !file) throw new Error('本批新增用例没有对应工程脚本 ' + id);
    return {item,id,f,conflict,file};
  });
  return {links,index,added,latest,checked};
}

// 桌面九列表按 A 列核对。070 至 076 的 I 列错位，保留原文供与细化版对照。
const desktopTitles:Record<number,string>={
  70:'验证：开启成功',71:'验证：关闭成功',72:'验证：设置免密限额成功',73:'验证：《小额免密支付服务协议及风险提示》检查',
  74:'验证：通过原密码改密成功',75:'验证：匿名钱包重置支付密码成功',76:'验证：实名钱包重置支付密码成功'
};
// 只标出两版原表中互相矛盾或不足以判定标题的字段，不推测未确认的业务结论。
function sourceConflict(n:number){
  if(n===19)return '等额消费在标题中要求免密，在预期中要求验密。';
  if(n===23||n===62)return '标题要求通过升级提额，步骤沿用了普通调额支付。';
  if(n===35||n===36)return '原预期描述收款确认，当前核对的手机号收款开关控制能否转入。';
  if([42,49,50].includes(n))return '功能点为四类升三类，细化预期却是二类。';
  if(n===45)return '标题要求核对升级后默认限额，预期只要求显示二类。';
  if(n===57||n===59)return '标题要求移除境外卡，步骤和预期却是绑定新卡。';
  if(n===71)return '标题为协议检查，步骤和预期却是免密开关、额度和支付。';
  if(n===116)return '标题要求境外多笔充钱包后一次存银行，步骤和预期却是转钱。';
  if(n===118)return '标题要求拉起掌银兑出转钱，步骤却进入扫码或被扫收银台。';
  if(n===124)return '功能点写手机号，标题写钱包编号。与 126 同名，收付方向相反。';
  if(n===126)return '与 124 同名，此条功能点为他行付、本行收，不可互用。';
  if(n===152)return '标题要求转钱时人脸加验，步骤却从扫一扫进入商户支付。';
  if(n===182)return '标题为红包使用记录，步骤要求消费核销及多处金额对照。';
  if([196,197,198].includes(n))return '标题为党费快付签约、解绑或限额设置，预期只描述缴费及记录。';
  if(n===222||n===223)return '标题为协议或交易记录，预期为商户侧列表、限额及权限一致。';
  if(n===335)return '标题为状态变更通知，步骤和预期是提交申诉并查询进度。';
  if(n===339)return '标题为首次进入协议，步骤和预期是缴纳工会会费。';
  if(n===349)return '标题为主扫支付不加验，功能点、步骤和预期均为充钱包。';
  if(n===394)return '标题要求实名信息不一致时报错，预期却要求升级到二类。';
  if(n===395)return '标题要求错误生物验证支付失败，预期却是验证成功或回落密码。';
}
function criterion(n:number,rule:ReturnType<typeof ruleFor>){
  if(rule&&['small','upgrade-limit','phone','spend','transfer-limit'].includes(rule.id))return rule.expect+' '+rule.exclude;
  if(n===124)return '已确认按浙商向他行钱包编号转账核对。原功能点写手机号，标题写钱包编号，实名收款要求单列。';
}
function businessTarget(item:CatalogItem,id:string,f:Finding,scriptId?:string){
  const hold=disposition(id);
  const rule=ruleFor(targetApp,scriptId??id);
  return {...item,id,scriptId,ruleId:rule?.id,desktopTitle:desktopTitles[item.number],sourceConflict:sourceConflict(item.number),criterion:criterion(item.number,rule),
    status:f.status,category:f.category,queue:hold?.group,note:[hold?.reason,f.note].filter(Boolean).join(' '),
    audit:scriptId?businessAudit(scriptId,item.steps?.length??0):undefined};
}

// 表格的可行性评级、工程预检、真机验收是三种独立信息。历史脚本的通过不改变验收结论。
export function buildCoverage(catalog: Catalog, review: Review, cases: CaseRow[], samples:ReturnType<typeof listData>=[]) {
  const {links,index,added,latest,checked}=linkTargets(catalog,review,cases);
  const inventory=walletInventory(samples);
  const rows = readBatch(()=>links.map(({item,id,f,conflict,file}) => {
    const hold=disposition(id);
    const ready = !hold && f.status !== '暂跳' && !!file && file.sedimented !== false && !file.replayErrors.length && !file.manualChecks;
    const accounted=file&&livePlan(file.id)&&file.replayErrors[0]?.startsWith('本轮已核账');
    const stage = f.status === '暂跳' ? '暂跳' : !file ? (conflict ? '编号冲突' : '待编写')
      : hold?.group==='temp'?'temp':accounted ? '本轮已核账' : file.id==='CASE-093'&&file.replayErrors[0]?.startsWith('原订单已发起反馈')?'已发起反馈': file.fundGroup ? '资金往返' : ready ? '预检通过' : !file.sedimented ? '待建流程' : file.manualChecks ? '需人工核对' : '待完善回放';
    // 新环境可能先报数据缺失。摘要仍要展示预检实际返回的人工验收限制。
    const firstError = file?.replayErrors[0];
    const manualError = file?.manualChecks ? file.replayErrors.find(error => error.includes('人工核对')) : undefined;
    const reason = manualError && firstError !== manualError ? manualError + '；' + firstError : firstError;
    return { ...businessTarget(item,id,f,file?.id), ...(hold?.group==='temp'?{batch:'temp',originalBatch:item.batch}:{}), receiptCheck:file&&!livePlan(file.id)&&f.status!=='暂跳'?receiptStatus(file.id,samples):undefined, dependency:f.status==='暂跳'?undefined:dataDependency(item.number,inventory), sampleCheck:sampleCheck(item.number,samples), merchantCheck:merchantEvidence(item.number,samples), conflict, stage,
      runs:file?.runs ?? 0, lastResult:file?.lastResult ?? null, lastSource:file?.lastSource, lastReplay:file?.lastReplay, priorChecks:file?.priorChecks ?? [],
      exists:index.has(id), ready, script:file?.title, app:file?.app, sitEffect:file?.sitEffect, businessToken:file?.businessToken, replayScope:file?.replayScope, fundGroup:file?.fundGroup, canRun:ready && !!file?.singleWeb, hasFlow:!!file?.sedimented,
      added:added.has(item.number), checked:checked.has(item.number),
      preflight: hold ? hold.reason : !file ? conflict ?? '尚未编写工程用例' : file.fundGroup?'仅限批量回归中的固定资金往返，额度和核账状态单独检查':reason ?? (ready ? '静态预检通过' : stage) };
  }));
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

const targetApp='cn.gov.pbc.dcep';
function targetSource():{catalog:Catalog;review:Review}|null {
  const dir = join(assetsDir(), 'apps', targetApp);
  const file = join(dir, 'catalog.json');
  if (!existsSync(file)) return null;
  return {catalog:JSON.parse(readFileSync(file,'utf8')),review:parse(readFileSync(join(dir,'review.yaml'),'utf8'))};
}

// 脚本检索也走原表的正式映射，不展开样本、余额或设备预检。
export function referenceTargets(cases:{id:string}[]){
  const src=targetSource();
  if(!src)return [];
  return readBatch(()=>linkTargets(src.catalog,src.review,cases).links.map(({item,id,f,file})=>
    businessTarget(item,id,f,file?.id)));
}

export function coverage(rows?:CaseRow[]) {
  const src=targetSource();
  return src&&buildCoverage(src.catalog,src.review,(rows??caseRows()).filter(c=>c.app===targetApp),listData({app:targetApp,env:'sit'}));
}

// 报告只读原表与当前验收台账，不加载测试账号、流水或重新做回放预检。
export function reportTargets(refs:{caseId:string;app:string}[]){
  const src=targetSource();
  if(!src)return;
  const cases=refs.filter(r=>r.app===targetApp).map(r=>({id:r.caseId}));
  const {links}=linkTargets(src.catalog,src.review,cases);
  const targets=new Map<string,ReturnType<typeof businessTarget>>();
  readBatch(()=>{
    for(const {file,id,item,f} of links)if(file)targets.set(file.id,businessTarget(item,id,f,file.id));
  });
  return targets;
}
