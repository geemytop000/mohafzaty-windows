'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../../site/app/index.html'), 'utf8');
const bot = app.slice(app.indexOf('function normBotText('), app.indexOf('function addBotFab('));

function fixture(options = {}) {
  const state = {loading: false, locked: false, connect: {source: null, feed: 'ready'}};
  Object.assign(state, options.state);
  const local = {
    state,
    getCurrentUser: () => ({id: 'person', role: options.role || 'admin'}),
    getWallets: () => options.wallets || [],
    walletAddedCount: wallets => wallets.filter(w => /^01\d{9}$/.test(w.phone)).length,
    inAppShell: () => Boolean(options.shell),
    cloudUser: options.cloud || null,
    syncSt: options.sync || {},
    getSyncCfg: () => options.cloud || null,
  };
  const context = vm.createContext(local);
  vm.runInContext(bot, context);
  return question => {
    context.question = question;
    return JSON.parse(JSON.stringify(vm.runInContext('processBotQuery(question)', context)));
  };
}

test('bot explains add/filter and routes only to management, not mutation', () => {
  const ask = fixture();
  const add = ask('أضيف خط إزاي؟');
  assert.deepEqual(add.actions, ['wallets']);
  assert.match(add.text, /إنستاباي اختار البنك/);
  const filter = ask('فلتر الخطوط');
  assert.deepEqual(filter.actions, ['wallets']);
  assert.match(filter.text, /الفلتر فوق الجدول/);
});

test('line count excludes placeholder and respects the named provider', () => {
  const ask = fixture({wallets: [
    {phone: 'الخط الرئيسي'},
    {phone: '01012345678', providerType: 'vodafone'},
    {phone: '01112345678', providerType: 'etisalat'}
  ]});
  assert.match(ask('كام خط مضاف عندي؟'), /إجمالي الخطوط والمحافظ: \*\*2\*\*/);
  assert.match(ask('كام خط فودافون؟'), /\*\*1\*\* فودافون/);
});

test('inbox status is independent of notification permission and has role-limited links', () => {
  const unlinked = fixture()('حالة الاستقبال التلقائي');
  assert.match(unlinked.text, /مش مربوط/);
  assert.deepEqual(unlinked.actions, ['reception']);
  assert.doesNotMatch(unlinked.text, /\*\*تفعيل الإشعارات وحالة الاستقبال\*\*/);
  const state = {connect: {source: {}, feed: 'ready'}};
  const ready = fixture({state, shell: true})('فعل الالتقاط');
  assert.match(ready.text, /صندوق الوارد متاح/);
  assert.match(ready.text, /مش معناها إن تليفون الاستقبال مربوط/);
  assert.match(ready.text, /\*\*تفعيل الإشعارات وحالة الاستقبال\*\*/);
  assert.deepEqual(ready.actions, ['reception', 'inbox']);
  for (const [feed, label] of [['offline', /مستني الاتصال/], ['denied', /مرفوضة/], ['loading', /بيحمّل/], ['unavailable', /تعذّر تحميل/]]) {
    assert.match(fixture({state: {connect: {source: {}, feed}}})('صندوق الوارد').text, label);
  }
  const cashier = fixture({state, role: 'cashier'})('حالة الاستقبال');
  assert.deepEqual(cashier.actions, []);
  assert.doesNotMatch(cashier.text, /صندوق الوارد متاح/);
});

test('sync distinguishes signed-out, pending, failed and successful states without exposing raw errors', () => {
  const q = 'حالة المزامنة';
  const cloud = {uid: 'private-uid'};
  assert.match(fixture()(q).text, /مش مفعّلة/);
  assert.match(fixture({cloud})(q).text, /لسه مافيش مزامنة ناجحة/);
  assert.match(fixture({cloud, sync: {busy: true}})(q).text, /شغالة دلوقتي/);
  const failed = fixture({cloud, sync: {err: 'private-uid'}})(q);
  assert.match(failed.text, /ما نجحتش/);
  assert.doesNotMatch(failed.text, /private-uid/);
  assert.match(fixture({cloud, sync: {ok: 1762010200000}})(q).text, /آخر مزامنة ناجحة/);
});
