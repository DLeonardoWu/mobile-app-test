// 自测：验证设备面/编译器里可脱离 adb 的纯函数（node scripts/selftest.mjs）
import assert from 'node:assert';
import { parseDevicesList, stripDumpBanner, parseProps } from '../src/device.ts';
import { parseXml, parseBounds } from '../src/xml.ts';
import { validateCase } from '../src/validate.ts';
import { compileTrace } from '../src/trace-compile.ts';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';

// 1. parseDevicesList
const list = parseDevicesList(
  'List of devices attached\nemulator-5554\tdevice product:cezanne model:M2006J device:cezanne transport_id:3\n',
);
assert.equal(list.length, 1);
assert.equal(list[0].serial, 'emulator-5554');
assert.equal(list[0].state, 'device');
assert.equal(list[0].model, 'M2006J');

// 2. stripDumpBanner
const xml = stripDumpBanner('UI hierchary dumped to: /dev/tty\n<?xml version="1.0" encoding="UTF-8"?>\n<hierarchy/>');
assert.ok(xml.startsWith('<?xml'));

// 3. parseProps
const props = parseProps('[ro.build.version.release]: [14]\n[ro.product.model]: [Pixel 8]\n');
assert.equal(props['ro.build.version.release'], '14');
assert.equal(props['ro.product.model'], 'Pixel 8');

// 4. parseXml + parseBounds
const tree = parseXml('<hierarchy><node text="保存" resource-id="x:id/save" bounds="[0,10][100,60]" /></hierarchy>');
assert.ok(tree);
const flat = tree.children[0].children; // hierarchy -> node
assert.equal(flat[0].attrs.text, '保存');
assert.deepEqual(parseBounds(flat[0].attrs), [0, 10, 100, 60]);

// 5. trace 编译器端到端（fixture）
const trace = parse(readFileSync('fixtures/trace-contacts-001.trace.yaml', 'utf8'));
const tr = compileTrace(trace);
assert.ok(tr.ok, tr.errors?.map((e) => e.message).join('; '));
assert.equal(tr.caseFile.steps.length, 3);
// save 步骤的断言应由层级 diff 自动反推为 textVisible 张三
const save = tr.caseFile.steps.find((s) => s.id === 'save');
assert.ok(save.expect.some((a) => a.type === 'textVisible' && a.text === '张三'));
// 定位器应是语义锚点（无坐标）
assert.ok(tr.caseFile.steps.every((s) => !s.target || !s.target.point));

// 6. 编译产物能通过校验（闭环）
const vr = validateCase(tr.caseFile);
assert.ok(vr.ok, vr.errors.map((e) => e.message).join('; '));

console.log('selftest OK：设备面解析 + XML + trace 编译 + 校验 全部通过');
