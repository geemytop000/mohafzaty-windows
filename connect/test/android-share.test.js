'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const { execFileSync } = require('child_process');
const { parseMessage } = require('../src/parse');
const { positives, negatives } = require('./corpus/synthetic-corpus');

const ROOT = path.join(__dirname, '..', '..');
const ANDROID = path.join(ROOT, 'android', 'app', 'src', 'main');
const ACTIVITY = fs.readFileSync(path.join(ANDROID, 'java/com/mohafzatypro/app/ShareReceiverActivity.java'), 'utf8');
const STORE = fs.readFileSync(path.join(ANDROID, 'java/com/mohafzatypro/app/store/PendingStore.java'), 'utf8');
const SHARE_JS = fs.readFileSync(path.join(ANDROID, 'assets/connect/share.js'), 'utf8');
const SHARE_HTML = fs.readFileSync(path.join(ANDROID, 'assets/connect/share.html'), 'utf8');
const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete pack._note;

// The Android share screen must parse with the same engine the tests cover, not a second copy.
test('android bundle: rebuilt from the tested sources and identical on the whole corpus', () => {
  execFileSync(process.execPath, [path.join(__dirname, '../build-android-assets.js')], { stdio: 'pipe' });
  const code = fs.readFileSync(path.join(ANDROID, 'assets/connect/parse-bundle.js'), 'utf8');
  const sandbox = { window: {} }; vm.createContext(sandbox); vm.runInContext(code, sandbox);
  const W = sandbox.window.WalletParse;
  assert.equal(typeof W.parse, 'function');
  for (const p of positives) {
    const opts = { receivedAt: '2026-12-01T10:00:00+02:00', orgSalt: 'device-salt' };
    const device = W.parse(p.text, opts).summary;
    const engine = parseMessage(p.text, pack, opts).summary;
    assert.deepEqual(device, engine, p.id); // same fields, same confidence, same salted hashes
  }
  for (const n of negatives) assert.equal(W.parse(n.text, { receivedAt: 'x', orgSalt: 's' }).status, n.status, n.id);
});

// The defect was the raw message text travelling in a URL. These checks fail if any route back appears.
test('android share receiver: the message never leaves the activity except as parsed fields', () => {
  assert.ok(!/Uri\.parse/.test(ACTIVITY), 'no URI may be built from shared content');
  assert.ok(!/Base64/.test(ACTIVITY), 'no base64 of the message');
  assert.ok(!/#incoming|incoming=/.test(ACTIVITY), 'the old fragment handoff must not come back');
  assert.ok(!/Log\.|System\.out|printStackTrace/.test(ACTIVITY), 'the message must never be logged');
  assert.ok(!/putExtra/.test(ACTIVITY), 'nothing may be forwarded in an Intent');
  assert.ok(!/https?:\/\//.test(ACTIVITY), 'the activity opens no network URL');
  assert.ok(!/BuildConfig\.WEB_BASE_URL/.test(ACTIVITY), 'the web handoff is gone');
  assert.ok(/removeExtra\(Intent\.EXTRA_TEXT\)/.test(ACTIVITY), 'the share Intent keeps no copy');
  assert.ok(/FLAG_SECURE/.test(ACTIVITY), 'screenshots and the recents thumbnail are blocked');
  assert.ok(/setBlockNetworkLoads\(true\)/.test(ACTIVITY), 'the local page cannot reach the network');
  assert.ok(/loadUrl\("file:\/\/\/android_asset\/connect\/share\.html"\)/.test(ACTIVITY), 'only the bundled local page is loaded');
  assert.ok(/removeJavascriptInterface|about:blank/.test(ACTIVITY), 'the page is torn down on exit');
});

test('android share page: no network, no storage, no clipboard, no text to the bridge', () => {
  for (const bad of [/fetch\(/, /XMLHttpRequest/, /localStorage/, /sessionStorage/, /document\.cookie/, /pushState/, /navigator\.clipboard/, /<form/i, /https?:\/\//])
    assert.ok(!bad.test(SHARE_JS) && !bad.test(SHARE_HTML), 'forbidden in the share page: ' + bad);
  assert.ok(!/\.save\(\s*(text|message|raw)/.test(SHARE_JS), 'only parsed fields go to the bridge');
  assert.ok(/b\.save\(JSON\.stringify\(s\), JSON\.stringify\(p\), key\)/.test(SHARE_JS), 'the bridge receives the parsed summary, the private block and the idempotency key only');
  assert.ok(/WalletParse\.key/.test(SHARE_JS), 'the key comes from the same engine, computed from the financial fields');
  assert.ok(/<script src="parse-bundle\.js">/.test(SHARE_HTML) && /<script src="share\.js">/.test(SHARE_HTML), 'only bundled scripts are loaded');
});

test('android pending queue: a message body cannot be written to disk', () => {
  assert.ok(/rawText/.test(STORE) && /text/.test(STORE) && /body/.test(STORE), 'the forbidden keys are listed');
  assert.ok(/throw new IllegalArgumentException\("raw_text_not_allowed"\)/.test(STORE), 'and refused');
  assert.ok(/SecretBox\.seal/.test(STORE), 'entries are encrypted with the Keystore key before they touch storage');
  assert.ok(!/EXTRA_TEXT|intent/i.test(STORE), 'the store never sees the share Intent');
});

test('SIM hint uses the receiving subscription and preserves the review gate and masked schema', () => {
  const java = path.join(ANDROID, 'java/com/mohafzatypro/app');
  const sim = fs.readFileSync(path.join(java, 'SmsLineHint.java'), 'utf8');
  const receiver = fs.readFileSync(path.join(java, 'SmsCaptureReceiver.java'), 'utf8');
  const sink = fs.readFileSync(path.join(java, 'CaptureSink.java'), 'utf8');
  assert.match(sim, /checkSelfPermission\(permission\(\)\)/);
  assert.match(sim, /SDK_INT >= Build\.VERSION_CODES\.N/);
  assert.match(sim, /createForSubscriptionId\(subscription\)\.getLine1Number\(\)/);
  assert.match(sim, /READ_PHONE_NUMBERS : Manifest\.permission\.READ_PHONE_STATE/);
  const manifest = fs.readFileSync(path.join(ANDROID, 'AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /READ_PHONE_STATE" android:maxSdkVersion="25"/);
  assert.match(sim, /getPhoneNumber\(subscription\)/);
  assert.doesNotMatch(sim, /getDefaultSubscriptionId|getDefaultSmsSubscriptionId/);
  assert.match(receiver, /SmsLineHint\.lastFour\(context, intent\)/);
  assert.match(sink, /put\("walletLast4", parsedLine\.isEmpty\(\) \|\| "null"\.equals\(parsedLine\) \? smsLine : JSONObject\.NULL\)/);
  assert.match(sink, /put\("confidenceBand", "review"\)/);
});
