'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm'); const fs = require('fs'); const path = require('path');
const D = path.join(__dirname, '../../android/app/src/main/assets/connect/');
function page(bundle) {
  const w = {}; w.window = w; vm.createContext(w);
  vm.runInContext(bundle === undefined ? fs.readFileSync(D + 'parse-bundle.js', 'utf8') : bundle, w);
  vm.runInContext(fs.readFileSync(D + 'parse-worker.js', 'utf8'), w);
  return w;
}
test('self test passes on the shipped bundle', () => {
  const r = JSON.parse(page().__selfTest());
  assert.strictEqual(r.ok, true, r.reason);
  assert.match(r.reason, /^rule vf-receive-sms-1-timefirst$/);
});
test('capture path returns a status for a normal, unknown and sensitive message', () => {
  const w = page();
  assert.strictEqual(JSON.parse(w.__parseForCapture('hello', '2026-12-01T07:00:00Z', '', 'Messages')).status, 'unknown');
  assert.strictEqual(JSON.parse(w.__parseForCapture('كود التحقق 1234', '2026-12-01T07:00:00Z', '', 'VF-Cash')).status, 'blocked');
  assert.strictEqual(JSON.parse(w.__parseForCapture('', '2026-12-01T07:00:00Z', '', '')).reason, 'empty');
});
test('a broken engine never throws: it answers with an error status and a reason code', () => {
  const w = page('window.WalletParse={parse:function(){throw new TypeError("boom")},key:function(){return "k"}};');
  const r = JSON.parse(w.__parseForCapture('x', '2026-12-01T07:00:00Z', '', ''));
  assert.strictEqual(r.status, 'error');
  assert.match(r.reason, /^js:TypeError: boom/);
  const st = JSON.parse(w.__selfTest());
  assert.strictEqual(st.ok, false);
  const none = page('window.x=1;');
  assert.strictEqual(JSON.parse(none.__parseForCapture('x', '', '', '')).reason, 'js:WalletParse missing');
});
test('the error reason carries no message text', () => {
  const w = page('window.WalletParse={parse:function(t){throw new Error("bad")}};');
  const r = JSON.parse(w.__parseForCapture('SECRETWORD 123', '', '', ''));
  assert.ok(!JSON.stringify(r).includes('SECRETWORD'));
});
