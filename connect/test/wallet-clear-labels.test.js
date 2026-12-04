'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(require.resolve('../../' + file), 'utf8');
const app = read('site/app/index.html');

test('reception instructions use the same action names across the app and public guide', () => {
  const guide = read('site/connect.html');
  for (const label of ['إعداد الاستقبال على الموبايل', 'صندوق الوارد', 'مزامنة الدفتر الآن']) {
    assert.ok(guide.includes(label));
    assert.ok(app.includes(label));
  }
  assert.match(guide, /لو وقفت معاك خطوة/);
  assert.match(guide, /أكّد الربط/);
  assert.match(guide, /مش بديل عن إرسال العملية من الموبايل/);
  assert.match(read('site/install-guide.html'), /href="\/connect">دليل الاستقبال التلقائي/);
  assert.match(read('site/android-notification-help.html'), /<h1>السماح بقراءة إشعارات التحويلات/);
  assert.match(app, /القيد التلقائي: تسجيل من غير مراجعة/);
});

test('plain debt labels keep the original action values and wallet balances are labeled ledger balances', () => {
  assert.match(app, /data-act="lflow" data-v="دائن">فلوس ليك/);
  assert.match(app, /data-act="lflow" data-v="مدين">فلوس عليك/);
  assert.match(app, /data-label="الرصيد حسب الدفتر"/);
  assert.match(app, /data-act="setActiveWallet"[^\n]*استخدمه للعمليات/);
  assert.match(app, /<th>فرق رصيد المحافظ<\/th>/);
  assert.match(app, /settingsGroup\('audit', 'سجل التغييرات'/);
});

test('account error fallback gives a next step and does not echo unknown raw provider errors', () => {
  const code = app.slice(app.indexOf('var AUTH_ERR'), app.indexOf('function lsGet'));
  const c = vm.createContext({});
  vm.runInContext(code, c);
  assert.match(c.authMsg({code:'auth/network-request-failed'}), /اتأكد من النت/);
  assert.equal(c.authMsg({code:'__proto__',message:'private provider detail'}), 'الطلب ما تمّش. جرّب تاني.');
  assert.equal(c.authMsg({code:'unknown',message:'private provider detail'}), 'الطلب ما تمّش. جرّب تاني.');
});
