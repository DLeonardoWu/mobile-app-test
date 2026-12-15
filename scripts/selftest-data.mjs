// Synthetic data only, including when this file is run directly.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const root = mkdtempSync(join(tmpdir(), 'mtest-data-'));
process.env.MTEST_DATA_FILE = join(root, 'testdata.yaml');
process.env.MTEST_ASSETS_DIR = join(root, 'assets');
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const {
  getData, idCardValid, loadData, loadTagDefs, luhnValid, resolveDataRefs, saveData, validateData,
} = await import('../src/data.ts');
const { standardizeCase } = await import('../src/standardize.ts');
const { saveKb } = await import('../src/kb.ts');
const app = 'com.example';
const base = { app, tags: ['test'], verified: true, env: 'sit' };
saveData([
  { ...base, id: 'example-account', kind: 'account', fields: { phone: '00000000000' } },
  { ...base, id: 'example-amount', kind: 'amount', fields: { amount: '0.01' } },
  { ...base, id: 'example-masked', kind: 'other', fields: { walletId: '00****00' } },
  { ...base, id: 'ignored', kind: 'other', skip: true, fields: { value: 'ignored' } },
  { ...base, id: 'extra.one', env: 'stable', kind: 'other', fields: { value: 'test' } },
], { test: 'fixture' });
saveKb({ app, name: 'pwd', screen: '1260x2844', keys: {} });
assert.equal(resolveDataRefs({ x: ' @extra.one.value ' }).resolved.x, 'test');
assert.ok(resolveDataRefs({ x: '@ignored.value' }).errors.length);
assert.ok(resolveDataRefs({ x: '@extra.one.value' }, app, 'sit').errors.length);
assert.ok(resolveDataRefs({ x: '@extra.one.value' }, 'com.other').errors.length);
assert.ok(resolveDataRefs({ x: '@extra.one.value', y: '@example-amount.amount' }).errors.length);

// 1. 当前库必须无 error（warning 允许：未核实/未登记密码等是真实状态）
const issues = validateData();
const errors = issues.filter((i) => i.severity === 'error');
assert.deepEqual(errors, [], `数据自检有错误: ${JSON.stringify(errors, null, 2)}`);

// 2. 同一个人只登记一次：手机号不能重复
const phones = loadData().filter((d) => d.kind === 'account').map((d) => d.fields.phone);
assert.equal(new Set(phones).size, phones.length, '存在重复账号手机号');

// 3. 引用解析：正常值
const ok = resolveDataRefs({
  phone: '@example-account.phone',
  amount: '@example-amount.amount',
  literal: '0.01',
});
assert.deepEqual(ok.errors, []);
assert.equal(ok.resolved.phone, '00000000000');
assert.equal(ok.resolved.amount, '0.01');
assert.equal(ok.resolved.literal, '0.01', '普通值应原样保留');

// 4. 引用解析：悬空条目 / 缺字段，必须报错而不是留个 @xxx 给下游
const badItem = resolveDataRefs({ x: '@no-such-item.phone' });
assert.equal(badItem.errors.length, 1);
assert.match(badItem.errors[0].message, /条目不存在/);

const badField = resolveDataRefs({ x: '@example-account.noSuchField' });
assert.equal(badField.errors.length, 1);
assert.match(badField.errors[0].message, /没有字段/);

// 5. standardize 拦住掩码值（掩码只能看，不能输入）
const maskedCase = {
  schemaVersion: '1.0',
  id: 'MASKED-001',
  title: 't',
  app: 'com.example',
  preconditions: { data: { receiverWalletId: '@example-masked.walletId' } },
  steps: [{ id: 's1', ai: '输入钱包编号', expect: [{ type: 'textVisible', text: '确定' }] }],
};
const sr = standardizeCase(maskedCase);
assert.ok(
  sr.missing.some((m) => m.includes('掩码')),
  `standardize 未拦下掩码值: ${JSON.stringify(sr.missing)}`,
);

// 6. standardize 拦住不存在的安全键盘表（FLAG_SECURE 页没有看图兜底）
const kbCase = {
  ...maskedCase,
  id: 'KB-001',
  preconditions: { data: { keyboard: 'no-such-kb-table' } },
};
const kr = standardizeCase(kbCase);
assert.ok(
  kr.missing.some((m) => m.includes('键盘表不存在')),
  `standardize 未拦下缺失的键盘表: ${JSON.stringify(kr.missing)}`,
);
// 已校准的表不能误报
const kbOk = standardizeCase({ ...maskedCase, id: 'KB-002', preconditions: { data: { keyboard: 'pwd@1260x2844' } } });
assert.ok(
  !kbOk.missing.some((m) => m.includes('键盘表不存在')),
  '已存在的键盘表被误报',
);

// Synthetic checksum vectors.
assert.equal(idCardValid('000000000000000001'), true);
assert.equal(idCardValid('000000000000000002'), false);
assert.equal(idCardValid('0000'), false);
assert.equal(luhnValid('0000000000000000'), true);
assert.equal(luhnValid('0000000000000001'), false);
const items = loadData();
const defs = loadTagDefs();
saveData(items);
assert.deepEqual(loadTagDefs(), defs);
assert.deepEqual(loadData(), items);
assert.ok(getData('example-account'));
console.log('selftest-data OK：合成数据、引用、环境隔离、键盘表与写回');
