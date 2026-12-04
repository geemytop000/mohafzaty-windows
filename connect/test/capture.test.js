'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const { summaryKey } = require('../src/key');
const { parseMessage } = require('../src/parse');

const A = path.join(__dirname, '../../android/app/src/main/assets/connect');
const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete pack._note;
const RECV = 'تم استلام مبلغ 2400 جنيه من رقم 01000000001 المسجل بإسم Test User One على رقم محفظتك 01000000002 رصيدك الحالي: 6810.35 جنيه تاريخ العملية: 01-12-26 10:15 رقم العملية: 026000000003';

// The bundle the phone runs, executed here in a sandbox: one engine, tested off-device too.
function deviceEngine() {
  const code = fs.readFileSync(path.join(A, 'parse-bundle.js'), 'utf8');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.window.WalletParse;
}

test('capture: the idempotency key is stable, salted and ignores the receive time', () => {
  const s = { provider: 'vodafone_cash', kind: 'receive', direction: 'in', amountMinor: 240000,
    refHash: 'r'.repeat(32), counterpartyLast4: '0001', occurredAt: '2026-12-01T10:15:00+02:00' };
  const a = summaryKey(s, 'salt');
  assert.equal(a, summaryKey(s, 'salt'));
  assert.notEqual(a, summaryKey(s, 'other-salt'));
  assert.equal(a.length, 32);
  assert.equal(a, summaryKey(Object.assign({}, s, { receivedAt: '2026-12-02T00:00:00+02:00' }), 'salt'));
  for (const change of [{ amountMinor: 240001 }, { refHash: 'q'.repeat(32) }, { counterpartyLast4: '0002' },
    { occurredAt: '2026-12-01T10:16:00+02:00' }, { kind: 'send' }]) {
    assert.notEqual(a, summaryKey(Object.assign({}, s, change), 'salt'), JSON.stringify(change));
  }
  // Without a reference the balance hash stands in, so a duplicate still collides on purpose.
  assert.equal(summaryKey({ provider: 'p', kind: 'receive', direction: 'in', amountMinor: 1, balanceHash: 'b' }, 's'),
    summaryKey({ provider: 'p', kind: 'receive', direction: 'in', amountMinor: 1, balanceHash: 'b' }, 's'));
});

test('capture: the same message captured twice yields one key, so the second copy never queues', () => {
  const first = parseMessage(RECV, pack, { receivedAt: '2026-12-01T10:15:30+02:00', orgSalt: 'shop-salt' });
  const second = parseMessage(RECV, pack, { receivedAt: '2026-12-01T10:16:05+02:00', orgSalt: 'shop-salt' });
  assert.equal(first.status, 'parsed'); assert.equal(second.status, 'parsed');
  assert.equal(summaryKey(first.summary, 'shop-salt'), summaryKey(second.summary, 'shop-salt'));
  // A different shop never collides with another shop's key.
  assert.notEqual(summaryKey(first.summary, 'shop-salt'), summaryKey(first.summary, 'other-shop'));
});

test('capture: the on-device bundle parses, blocks codes and computes the same key as the server code', () => {
  const W = deviceEngine();
  assert.equal(typeof W.parse, 'function'); assert.equal(typeof W.key, 'function');
  const r = W.parse(RECV, { receivedAt: '2026-12-01T10:15:30+02:00', orgSalt: 'shop-salt' });
  assert.equal(r.status, 'parsed');
  assert.equal(r.summary.amountMinor, 240000);
  assert.equal(W.key(r.summary, 'shop-salt'), summaryKey(r.summary, 'shop-salt'));
  for (const t of ['كود التحقق 123456', 'Your OTP is 998877', 'الرقم السري 1234']) {
    assert.equal(W.parse(t, { orgSalt: 'shop-salt' }).status, 'blocked', t);
  }
  // The bundle keeps the tolerance cap, so a device read can never reach the auto-save band.
  const tolerant = W.parse('تم استلام مبلغ 640 جنيه من رقم 01011112222 رصيدك 1640 جنيه. أنا فودافون', { orgSalt: 's' });
  assert.equal(tolerant.status, 'parsed');
  assert.ok(tolerant.summary.confidence <= 89);
});

test('capture: the parse page and the setup page make no network request of their own', () => {
  const files = ['parse.html', 'parse-worker.js', 'notification-access.html', 'notification-access.js', 'notification-access.css'];
  for (const f of files) {
    const text = fs.readFileSync(path.join(A, f), 'utf8');
    assert.equal(/fetch\s*\(/.test(text), false, f + ' uses fetch');
    assert.equal(/XMLHttpRequest/.test(text), false, f + ' uses XMLHttpRequest');
    assert.equal(/<script[^>]+src\s*=\s*["']https?:/i.test(text), false, f + ' loads a remote script');
    assert.equal(/@import\s+url\(\s*["']?https?:/i.test(text), false, f + ' imports a remote stylesheet');
  }
  // The parse page loads the same bundled engine the tests cover, not a second parser.
  const html = fs.readFileSync(path.join(A, 'parse.html'), 'utf8');
  assert.ok(html.includes('parse-bundle.js') && html.includes('parse-worker.js'));
  const worker = fs.readFileSync(path.join(A, 'parse-worker.js'), 'utf8');
  assert.ok(worker.includes('__parseForCapture') && worker.includes('WalletParse.key'));
  // Only fields and the key leave the page: the worker never returns the text it was given.
  assert.equal(/return[^;]*text/.test(worker), false);
});

test('capture: the setup screen states what is read, what is never kept, and the limits', () => {
  const html = fs.readFileSync(path.join(A, 'notification-access.html'), 'utf8');
  assert.match(html, /ما بيحفظش نص الرسالة الكامل ولا بيبعته للدفتر/);
  assert.match(html, /أكواد التحقق وكلمات السر بتتستبعد قبل تحليل العملية/);
  assert.match(html, /الرسائل القديمة قبل التفعيل مش بتتجاب/);
  assert.match(html, /توقف إذن القراءة من إعدادات أندرويد/);
  const js = fs.readFileSync(path.join(A, 'notification-access.js'), 'utf8');
  assert.match(js, /MIUI/);
  assert.ok(js.includes('AndroidBridge') && js.includes('openSettings') && js.includes('syncNow'));
  // The screen shows counters and timestamps only; it has no field for a message body.
  assert.equal(/messageText|rawText|body/.test(js), false);
});

test('theme: the app and the web share one theme file, byte-identical', () => {
  const webTheme = fs.readFileSync(path.join(__dirname, '../ui/theme.css'), 'utf8');
  const appTheme = fs.readFileSync(path.join(A, 'theme.css'), 'utf8');
  assert.equal(appTheme, webTheme, 'android assets theme.css is not the web theme; run build-android-assets.js');
  // The web app imports the theme instead of redeclaring it.
  const webStyles = fs.readFileSync(path.join(__dirname, '../ui/styles.css'), 'utf8');
  assert.ok(webStyles.startsWith("@import url('theme.css')"), 'web styles.css must import theme.css first');
  // No page redeclares the tokens: one source, no drift.
  for (const f of ['share.css', 'notification-access.css']) {
    const css = fs.readFileSync(path.join(A, f), 'utf8');
    assert.equal(/--accent\s*:/.test(css), false, f + ' redeclares theme tokens');
  }
  for (const f of ['share.html', 'notification-access.html']) {
    const html = fs.readFileSync(path.join(A, f), 'utf8');
    const themeAt = html.indexOf('href="theme.css"');
    assert.ok(themeAt > -1, f + ' does not link theme.css');
    const pageCss = f.replace('.html', '.css');
    assert.ok(html.indexOf('href="' + pageCss + '"') > themeAt, f + ' must link theme.css before its page css');
  }
});

test('sms: the sender allowlist is grounded, mirrored to the app, and the receiver is declared', () => {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/trusted-senders.json'), 'utf8'));
  const flat = Object.values(list.senders).flat();
  // Grounded in verified real samples and the public Masareef sender directory; grow only from samples.
  for (const id of ['VODAFONECASH', 'VFCASH', 'VF-CASH', 'VODAFONE', 'ETISALATCASH', 'ECASH', 'ETISALAT',
    'ET MONEY', 'E&', 'ORANGECASH', 'ORANGE', 'WEPAY', 'WE', 'INSTAPAY', 'IPN']) {
    assert.ok(flat.includes(id), 'missing sender id ' + id);
  }
  // The app ships the same file, byte-identical: one allowlist, no drift.
  const appCopy = JSON.parse(fs.readFileSync(path.join(A, 'trusted-senders.json'), 'utf8'));
  assert.deepEqual(appCopy, list, 'android trusted-senders.json differs; run build-android-assets.js');
  // Normalization parity with WalletSenders.java: A-Z0-9 only, and short entries match raw instead.
  const norm = s => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const id of flat) {
    assert.ok(norm(id).length >= 2 || id === 'E&', id + ' would never match after normalization');
  }
  // The manifest declares the permissions and the receiver for the protected SMS broadcast.
  const manifest = fs.readFileSync(path.join(A, '../../AndroidManifest.xml'), 'utf8');
  assert.ok(manifest.includes('android.permission.RECEIVE_SMS'));
  assert.ok(manifest.includes('android.permission.READ_SMS'));
  assert.ok(manifest.includes('.SmsCaptureReceiver'));
  assert.ok(manifest.includes('android.provider.Telephony.SMS_RECEIVED'));
  // The receiver verifies the sender before parsing, from the bundled list.
  const receiver = fs.readFileSync(path.join(A, '../../java/com/mohafzatypro/app/SmsCaptureReceiver.java'), 'utf8');
  assert.ok(receiver.includes('isWalletSender'), 'receiver must verify the sender before parsing');
  const senders = fs.readFileSync(path.join(A, '../../java/com/mohafzatypro/app/WalletSenders.java'), 'utf8');
  assert.ok(senders.includes('trusted-senders.json'), 'allowlist must load the bundled file');
  // The screen explains the permission plainly and shows the active path.
  const html = fs.readFileSync(path.join(A, 'notification-access.html'), 'utf8');
  assert.match(html, /إذن اختياري للرسائل من جهات مدعومة/);
  assert.match(html, /بيتجاهل الرسائل الشخصية والمرسلين خارج القائمة/);
  assert.match(html, /id="smsgrant"[^>]*>إذن الرسائل القصيرة/);
  assert.match(html, /فودافون كاش، أورنج كاش، إي آند موني، وي باي وإنستاباي/);
  const js = fs.readFileSync(path.join(A, 'notification-access.js'), 'utf8');
  assert.ok(js.includes('requestSmsPermissions') && js.includes('الاستقبال من') && js.includes('smsGranted'));

});
