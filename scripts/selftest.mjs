// 自测：设备面解析 + XML + 用例校验（确定性脚本路径已删，不再测 trace-compile）
import assert from 'node:assert';
import { parseDevicesList, stripDumpBanner, parseProps } from '../src/device.ts';
import { parseXml, parseBounds } from '../src/xml.ts';
import { validateCase } from '../src/validate.ts';

// 1. parseDevicesList
const list = parseDevicesList(
  'List of devices attached\nemulator-5554\tdevice product:cezanne model:M2006J device:cezanne transport_id:3\n',
);
assert.equal(list.length, 1);
assert.equal(list[0].serial, 'emulator-5554');
assert.equal(list[0].model, 'M2006J');

// 2. stripDumpBanner
const xml = stripDumpBanner('UI hierchary dumped to: /dev/tty\n<?xml version="1.0"?>\n<hierarchy/>');
assert.ok(xml.startsWith('<?xml'));

// 3. parseProps
const props = parseProps('[ro.build.version.release]: [14]\n[ro.product.model]: [Pixel 8]\n');
assert.equal(props['ro.build.version.release'], '14');

// 4. parseXml + parseBounds
const tree = parseXml('<hierarchy><node text="保存" resource-id="x:id/save" bounds="[0,10][100,60]" /></hierarchy>');
assert.ok(tree);
assert.deepEqual(parseBounds(tree.children[0].children[0].attrs), [0, 10, 100, 60]);

// 5. validateCase：合法用例通过、违规用例被拦
const good = {
  schemaVersion: '1.0', id: 'GOOD-001', title: 't', app: 'com.example',
  preconditions: { app: { state: 'fresh' } },
  steps: [{ id: 's1', ai: '点击搜索框', expect: [{ type: 'textVisible', text: '结果' }] }],
};
assert.equal(validateCase(good).ok, true);

const bad = {
  schemaVersion: '1.0', id: 'BAD-001', title: 't', app: 'com.example',
  steps: [{ id: 's1', action: 'tap', target: { point: { x: 1, y: 2 } } }],
};
assert.equal(validateCase(bad).ok, false);

console.log('selftest OK：设备面解析 + XML + 用例校验 全部通过');
