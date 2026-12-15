import { readOnce } from './readBatch.ts';
// 测试数据库：带标签的测试数据（账号/钱包/金额/键盘/设备等）。
//
// 设计原则：
//   1. 用例执行时按 tag / id 取，不要把整库载入上下文；
//   2. 一条真实实体只登记一次：人 = account，钱 = wallet，钱包归属用 wallet.ownerAccount
//      指向 account.phone，不重复登记同一身份；
//   3. 没在设备上核实过的字段标 verified: false，不许把待查事实写成确定值；
//   4. 用例里用 `@<id>.<field>` 引用，别再抄一份值（抄一份就多一个漂移点）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { kbList } from './kb.ts';

const ROOT = process.cwd();
const FILE = process.env.MTEST_DATA_FILE ?? join(ROOT, 'data', 'testdata.yaml');

export type DataKind = 'account' | 'wallet' | 'receiver' | 'amount' | 'keyboard' | 'device' | 'assertion' | 'other';

const KINDS: DataKind[] = ['account', 'wallet', 'receiver', 'amount', 'keyboard', 'device', 'assertion', 'other'];

/** 每种 kind 必须提供的字段（缺了就是登记不全，用例跑到一半才发现）。 */
const REQUIRED_FIELDS: Partial<Record<DataKind, string[]>> = {
  account: ['phone'],
  wallet: ['walletId', 'ownerAccount'],
  amount: ['amount'],
  keyboard: ['table'],
  device: ['serial'],
  receiver: ['walletId'],
};

export type EnvName = 'stable' | 'sit';
export const ENVS: EnvName[] = ['stable', 'sit'];
export const ENV_DESC: Record<EnvName, string> = {
  stable: '稳定环境：2026-12-10 之前使用的那套（旧机、含历史账号与流水）',
  sit: '测试环境（SIT）：2026-12-10 起使用，新机 vivo X70 上安装的包指向这套',
};

export interface DataItem {
  id: string;
  app: string;
  kind: DataKind;
  /** 数据所属环境。stable = 原来的稳定环境；sit = 测试环境。两套数据不混用。 */
  env?: EnvName;
  tags: string[];
  /** 是否已在真机上核实。false = 待确认，用例不应据此下结论。 */
  verified?: boolean;
  verifiedAt?: string;
  /** 本套数据不认领这条（如密码对不上＝疑似他人专用数据），不用于登录/断言。 */
  skip?: boolean;
  skipReason?: string;
  fields: Record<string, string>;
  note?: string;
}

export interface DataFile {
  version?: string;
  tagDefs?: Record<string, string>;
  /** 本套测试数据的统一口令等约定；各条数据必须与之一致。 */
  conventions?: Record<string, string>;
  items?: DataItem[];
}

/** 数据文件本身坏掉（YAML 语法错/根节点不是对象）。与「查不到数据」必须区分开。 */
export class DataFileError extends Error {}

export function dataFilePath(): string {
  return FILE;
}

function readDataFile(): DataFile {
  return readOnce('test-data', () => parseDataFile());
}

function parseDataFile(): DataFile {
  if (!existsSync(FILE)) return { version: '2.0', tagDefs: {}, items: [] };
  const text = readFileSync(FILE, 'utf8');
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (e) {
    throw new DataFileError(`data/testdata.yaml 解析失败：${(e as Error).message}`);
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new DataFileError('data/testdata.yaml 根节点必须是对象（含 items: [...]）');
  }
  const f = doc as DataFile;
  if (f.items !== undefined && !Array.isArray(f.items)) {
    throw new DataFileError('data/testdata.yaml 的 items 必须是数组');
  }
  return f;
}

export function loadData(): DataItem[] {
  // tags 可能缺失（手写 yaml 常见），统一兜底成 []，避免调用方逐处判空
  return (readDataFile().items ?? []).map((d) => ({ ...d, tags: Array.isArray(d.tags) ? d.tags : [] }));
}

export function loadTagDefs(): Record<string, string> {
  return readDataFile().tagDefs ?? {};
}

export function loadConventions(): Record<string, string> {
  return readDataFile().conventions ?? {};
}

export interface DataFilter {
  env?: EnvName;
  app?: string;
  tag?: string;
  kind?: string;
}

export function listData(filter: DataFilter = {}): DataItem[] {
  return loadData().filter((d) => {
    // app: "*" 表示跨 app 通用（如设备），任何 app 筛选都带上
    if (filter.app && d.app !== '*' && d.app !== filter.app) return false;
    if (filter.tag && !(d.tags ?? []).includes(filter.tag)) return false;
    if (filter.kind && d.kind !== filter.kind) return false;
    if (filter.env && d.env !== filter.env) return false;
    return true;
  });
}

export function getData(id: string): DataItem | null {
  return loadData().find((d) => d.id === id) ?? null;
}

export function listTags(): { tag: string; count: number; desc?: string }[] {
  const defs = loadTagDefs();
  const map = new Map<string, number>();
  for (const d of loadData()) {
    for (const t of d.tags ?? []) map.set(t, (map.get(t) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([tag, count]) => ({ tag, count, desc: defs[tag] }))
    .sort((a, b) => b.count - a.count);
}

/** 写回整库。tagDefs 必须显式传入，否则会被清空——这是老实现的坑。 */
export function saveData(items: DataItem[], tagDefs?: Record<string, string>): void {
  const defs = tagDefs ?? loadTagDefs();
  const conventions = loadConventions();
  const file: DataFile = { version: '2.0', tagDefs: defs, conventions, items };
  mkdirSync(dirname(FILE), { recursive: true });
  const header = [
    '# 测试数据库（唯一真相源）',
    '# 约定：',
    '#   1. 一条真实实体只登记一次；钱包归属写在 wallet.ownerAccount（= account.phone）；',
    '#   2. verified: true 才代表已在真机核实过，false 的字段不要当结论用；',
    '#   3. 用例里用 "@<id>.<field>" 引用，不要抄值。',
    '',
  ].join('\n');
  writeFileSync(FILE, header + stringify(file), 'utf8');
}

// ---- 用例引用解析 ----

const REF_RE = /^@([A-Za-z0-9._-]+)\.([A-Za-z0-9_]+)$/;

export function isDataRef(value: unknown): value is string {
  return typeof value === 'string' && REF_RE.test(value.trim());
}

export interface RefError {
  key: string;
  ref: string;
  message: string;
}

/**
 * 把 preconditions.data 里的 "@id.field" 展开成真实值。
 * 找不到条目/字段就报错，绝不静默留一个 "@xxx" 字符串给下游。
 */
export function resolveDataRefs(data: Record<string, unknown>, app?: string, env?: EnvName): {
  resolved: Record<string, string>;
  errors: RefError[];
} {
  const resolved: Record<string, string> = {};
  const errors: RefError[] = [];
  const envs = new Set<EnvName>();
  let items: Map<string, DataItem> | undefined;
  for (const [key, raw] of Object.entries(data)) {
    if (raw === null || raw === undefined) continue;
    const value = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const m = REF_RE.exec(value.trim());
    if (!m) {
      if (value.trim().startsWith('@')) {
        errors.push({ key, ref: 'invalid', message: '数据引用应为 @id.field' });
        continue;
      }
      resolved[key] = value;
      continue;
    }
    const [, id, field] = m;
    if (!items) {
      const entries = loadData();
      items = new Map(entries.map(d => [d.id, d]));
      if (entries.length !== items.size) errors.push({ key, ref: value, message: '数据库存在重复 ID，需先核对' });
    }
    const item = items.get(id);
    if (!item) {
      errors.push({ key, ref: value, message: `测试数据条目不存在: ${id}` });
      continue;
    }
    if (item.skip || (app && item.app !== '*' && item.app !== app) || (env && item.env && env !== item.env)) {
      errors.push({ key, ref: value, message: '条目已禁用，或应用、环境不匹配' });
      continue;
    }
    if (item.env) envs.add(item.env);
    const v = Object.hasOwn(item.fields, field) ? item.fields[field] : undefined;
    if (typeof v !== 'string' || !v.trim()) {
      errors.push({ key, ref: value, message: `条目 ${id} 没有字段 ${field}（现有: ${Object.keys(item.fields).join(', ') || '无'}）` });
      continue;
    }
    resolved[key] = v;
  }
  if (envs.size > 1) errors.push({ key: '*', ref: '*', message: '同一流程引用了多个环境的数据' });
  return { resolved, errors };
}

/** 一条数据里所有 "@a.b" 形式的引用（用于 lint 用例侧的悬空引用）。 */
export function findRefs(data: Record<string, unknown>): { key: string; ref: string }[] {
  const out: { key: string; ref: string }[] = [];
  for (const [key, raw] of Object.entries(data)) {
    if (isDataRef(raw)) out.push({ key, ref: raw.trim() });
  }
  return out;
}

// ---- 校验 ----

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CHECK = '10X98765432';

/** 身份证 18 位校验位（GB 11643）。抄错一位必被抓到。 */
export function idCardValid(s: string): boolean {
  if (!/^\d{17}[\dXx]$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(s[i]) * ID_WEIGHTS[i];
  return ID_CHECK[sum % 11] === s[17].toUpperCase();
}

/** 银行卡 Luhn 校验。国内借记卡未必全部满足，只做 warning。 */
export function luhnValid(s: string): boolean {
  if (!/^\d{12,19}$/.test(s)) return false;
  let sum = 0;
  let alt = false;
  for (let i = s.length - 1; i >= 0; i--) {
    let n = Number(s[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export interface DataIssue {
  severity: 'error' | 'warning';
  id?: string;
  message: string;
}

/**
 * 整库自检。返回的问题分两类：
 *  - error：库本身错了（重复 id、非法标签、悬空 ownerAccount…），必须修；
 *  - warning：还没在设备上核实、字段不全等，不阻塞但别当结论。
 */
export function validateData(): DataIssue[] {
  const issues: DataIssue[] = [];
  const err = (message: string, id?: string) => issues.push({ severity: 'error', id, message });
  const warn = (message: string, id?: string) => issues.push({ severity: 'warning', id, message });

  const items = loadData();
  const tagDefs = loadTagDefs();
  const tagNames = Object.keys(tagDefs);
  const conv = loadConventions();

  const byId = new Map<string, DataItem>();
  const phoneToAccounts = new Map<string, string[]>();

  for (const it of items) {
    if (!it || typeof it !== 'object') {
      err('条目不是对象');
      continue;
    }
    if (!it.id) {
      err('条目缺 id');
      continue;
    }
    if (byId.has(it.id)) err(`id 重复: ${it.id}`, it.id);
    byId.set(it.id, it);

    if (!it.app) err('缺 app（跨 app 通用写 "*"）', it.id);
    if (!KINDS.includes(it.kind)) err(`未知 kind: ${it.kind}（允许: ${KINDS.join('|')}）`, it.id);
    if (!it.fields || typeof it.fields !== 'object') {
      err('缺 fields', it.id);
      continue;
    }

    for (const t of it.tags ?? []) {
      if (!tagNames.includes(t)) err(`标签 "${t}" 未在 tagDefs 里定义`, it.id);
    }

    for (const f of REQUIRED_FIELDS[it.kind] ?? []) {
      if (!it.fields[f]) err(`kind=${it.kind} 必填字段缺失: ${f}`, it.id);
    }

    for (const [k, v] of Object.entries(it.fields)) {
      if (v === '' || v === null || v === undefined) err(`字段 ${k} 为空`, it.id);
      // 长数字最容易抄错，能在本地算的就本地算。
      if (/^(idCard|idNumber)$/i.test(k) && v && !idCardValid(v)) {
        err(`身份证校验位不通过（抄错了？）`, it.id);
      }
      if (/^(bankCard|bankCardNo|cardNo)$/i.test(k) && v && !luhnValid(v)) {
        warn(`银行卡没通过 Luhn（国内借记卡不一定满足，人工确认）`, it.id);
      }
    }

    // 环境：stable / sit，两套数据不许混
    if (it.env !== undefined && !ENVS.includes(it.env)) {
      err(`env="${it.env}" 不合法（只能是 ${ENVS.join(' / ')}）`, it.id);
    } else if (it.env === undefined) {
      warn('未标环境（env: stable / sit），换环境后容易拿错数据', it.id);
    }

    // 等级：tagDefs 是唯一词表，fields.walletLevel 不许自创
    const lvl = it.fields.walletLevel;
    if (lvl) {
      if (tagNames.length && !tagNames.includes(lvl)) {
        err(`walletLevel="${lvl}" 不在 tagDefs（${tagNames.join('/')}）里`, it.id);
      }
      if ((it.tags ?? []).length && !(it.tags ?? []).includes(lvl)) {
        err(`walletLevel="${lvl}" 与 tags=[${(it.tags ?? []).join(', ')}] 不一致`, it.id);
      }
    } else if ((it.tags ?? []).length === 0 && (it.kind === 'account' || it.kind === 'wallet')) {
      warn('未标钱包等级（tags 与 walletLevel 都空）', it.id);
    } else if ((it.tags ?? []).length && !lvl) {
      warn(`有等级标签 [${(it.tags ?? []).join(', ')}] 但没写 walletLevel`, it.id);
    }

    if (it.kind === 'account' || it.kind === 'receiver') {
      const phone = it.fields.phone;
      if (phone) phoneToAccounts.set(phone, [...(phoneToAccounts.get(phone) ?? []), it.id]);
      if (it.kind === 'account' && !it.fields.loginPwd) warn('账号未登记 loginPwd，登录类用例无法复用', it.id);
    }

    // 本套数据的口令约定：不一致的多半是别人专有的测试数据，别混进来。
    const convPwd = conv.loginPwd;
    if (convPwd && it.fields.loginPwd && it.fields.loginPwd !== convPwd) {
      if (it.skip === true) {
        warn(`登录密码与约定不一致，已标 skip`, it.id);
      } else {
        err(
          `登录密码与本套约定 不一致——疑似他人专用数据；确认后加 skip: true，或改成统一口令`,
          it.id,
        );
      }
    }
    if (it.skip === true && !it.skipReason) warn('标了 skip 但没写 skipReason，别人不知道为什么跳过它', it.id);

    if (it.verified !== true) {
      warn(`未在设备核实（verified=${it.verified ?? '未写'}），别把它的字段当结论`, it.id);
    }
  }

  // 同一手机号被登记成多条 = 重复身份，必须合并
  for (const [phone, ids] of phoneToAccounts) {
    if (ids.length > 1) err(`手机号 ${phone} 重复登记为 ${ids.join(' / ')}，应合并成一条 account`, ids[0]);
  }

  // 钱包必须能指回一个真实账号
  const accountPhones = new Set(
    items.filter((i) => i.kind === 'account' && i.fields?.phone).map((i) => i.fields.phone),
  );
  for (const it of items) {
    if (it.kind !== 'wallet') continue;
    const owner = it.fields?.ownerAccount;
    if (owner && !accountPhones.has(owner)) {
      err(`ownerAccount=${owner} 找不到对应 account`, it.id);
    }
  }

  // 同一钱包编号登记了两次
  const walletIds = new Map<string, string[]>();
  for (const it of items) {
    const w = it.fields?.walletId;
    if (w) walletIds.set(w, [...(walletIds.get(w) ?? []), it.id]);
  }
  for (const [w, ids] of walletIds) {
    if (ids.length > 1) err(`钱包编号 ${w} 重复登记为 ${ids.join(' / ')}`, ids[0]);
  }

  // 安全键盘表引用必须真实存在：FLAG_SECURE 页连看图兜底都没有，漏了只能现场卡死。
  const tables = kbList();
  for (const it of items) {
    if (it.kind !== 'keyboard') continue;
    const table = it.fields?.table;
    if (!table) continue;
    const [name, screen] = String(table).split('@');
    const exists = tables.some((t) => t.app === it.app && t.name === name && (!screen || t.screen === screen));
    if (!exists) {
      warn(`键盘表 ${table} 不存在（assets/kb/${it.app}/${table}.yaml）；对应密码类用例会在 standardize 被拦下`, it.id);
    }
  }

  return issues;
}
