// 自测：测试数据库（data/testdata.yaml）——自检规则、引用解析、写回不丢 tagDefs
import assert from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  dataFilePath,
  getData,
  idCardValid,
  loadData,
  loadTagDefs,
  luhnValid,
  resolveDataRefs,
  saveData,
  validateData,
} from '../src/data.ts';
import { standardizeCase } from '../src/standardize.ts';

// 1. 当前库必须无 error（warning 允许：未核实/未登记密码等是真实状态）
const issues = validateData();
const errors = issues.filter((i) => i.severity === 'error');
assert.deepEqual(errors, [], `数据自检有错误: ${JSON.stringify(errors, null, 2)}`);

// 2. 同一个人只登记一次：手机号不能重复
const phones = loadData().filter((d) => d.kind === 'account').map((d) => d.fields.phone);
assert.equal(new Set(phones).size, phones.length, '存在重复账号手机号');

// 3. 引用解析：正常值
const ok = resolveDataRefs({
  phone: '@dcep-primary-account.phone',
  amount: '@dcep-amount-small.amount',
  literal: '0.01',
});
assert.deepEqual(ok.errors, []);
assert.equal(ok.resolved.phone, '15129227815');
assert.equal(ok.resolved.amount, '0.01');
assert.equal(ok.resolved.literal, '0.01', '普通值应原样保留');

// 4. 引用解析：悬空条目 / 缺字段，必须报错而不是留个 @xxx 给下游
const badItem = resolveDataRefs({ x: '@no-such-item.phone' });
assert.equal(badItem.errors.length, 1);
assert.match(badItem.errors[0].message, /条目不存在/);

const badField = resolveDataRefs({ x: '@dcep-primary-account.noSuchField' });
assert.equal(badField.errors.length, 1);
assert.match(badField.errors[0].message, /没有字段/);

// 5. standardize 拦住掩码值（掩码只能看，不能输入）
const maskedCase = {
  schemaVersion: '1.0',
  id: 'MASKED-001',
  title: 't',
  app: 'cn.gov.pbc.dcep',
  preconditions: { data: { receiverWalletId: '@dcep-accidental-account.walletId' } },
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

// 7. 长数字本地校验：身份证校验位 + 银行卡 Luhn
assert.equal(idCardValid('371726199102254018'), true, '李瑜身份证应通过');
assert.equal(idCardValid('140226197711267068'), true, '唐鹏身份证应通过');
assert.equal(idCardValid('350201199411273635'), true, '蒋兰身份证应通过');
assert.equal(idCardValid('371726199102254019'), false, '改掉校验位应被抓到');
assert.equal(idCardValid('37172619910225401'), false, '长度不足应被拒');
assert.equal(luhnValid('6223093310080148441'), true, '浙商卡应通过 Luhn');
assert.equal(luhnValid('6223093310080148442'), false, '改一位应被抓到');

// 8. saveData 必须保住 tagDefs（老实现会把整块 tagDefs 写没）
const backup = readFileSync(dataFilePath(), 'utf8');
try {
  const items = loadData();
  const defs = loadTagDefs();
  const defCount = Object.keys(defs).length;
  assert.ok(defCount > 0, '前置条件：当前库应有 tagDefs');
  saveData(items); // 不显式传 tagDefs，应自动沿用现有定义
  assert.equal(Object.keys(loadTagDefs()).length, defCount, 'saveData 丢了 tagDefs');
  assert.equal(loadData().length, items.length, 'saveData 丢了条目');
  // 数据本身也要保持可读
  assert.ok(getData('dcep-primary-account'), 'saveData 后条目丢失');
} finally {
  writeFileSync(dataFilePath(), backup, 'utf8');
}
assert.equal(readFileSync(dataFilePath(), 'utf8'), backup, '自测未能还原数据文件');

console.log(`selftest-data OK：自检 ${issues.length} 条提示（0 错误）+ 引用解析 + 掩码拦截 + 写回不丢 tagDefs`);
