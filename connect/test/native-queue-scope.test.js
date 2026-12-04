'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = filename => fs.readFileSync(path.join(__dirname,
  '../../android/app/src/main/java/com/mohafzatypro/app', filename), 'utf8');

test('native capture snapshots the binding before invoking the asynchronous parser', () => {
  for (const filename of ['SmsCaptureReceiver.java', 'WalletNotificationListener.java']) {
    assert.match(source(filename),
      /String binding = CaptureState\.binding\(.*\);\s*ParseBridge\.get\(\)\.parse[\s\S]*?CaptureSink\.handle\([^,]+, binding,/);
  }
  assert.match(source('ShareReceiverActivity.java'), /captureBinding = CaptureState\.binding\(this\);\s*web\.loadUrl/);
  assert.match(source('store/PendingStore.java'), /entry\.put\("binding", binding\)/);
});

test('native uploads reject unknown bindings before sign-in and use the fixed shop for retries', () => {
  const client = source('ConnectClient.java');
  const submit = client.slice(client.indexOf('public static synchronized int submit'), client.indexOf('private static boolean alreadyStored'));
  assert.match(submit, /if \(binding\.isEmpty\(\) \|\| !binding\.equals\(entry\.optString\("binding"\)\)\) \{\s*lastReason = "scope_unverified";\s*return -1;\s*\}\s*if \(!signIn/);
  assert.equal((submit.match(/CaptureState\.orgId\(c\)/g) || []).length, 1);
  assert.equal((submit.match(/send\(c, org, entry/g) || []).length, 2);
  assert.match(submit, /PendingStore\.remove\(c, entry\.optString\("id"\)\)/);
  assert.match(client, /if \("scope_unverified"\.equals\(failure\)\) \{[\s\S]*?continue;/);
});

test('native pairing rejects a different shop before issuing the pairing requests', () => {
  assert.match(source('ConnectClient.java'), /if \(currentOrg != null && \(!currentOrg\.equals\(orgId\) \|\| CaptureState\.walletQr\(c\) != walletQr\)\) return "wrong_shop";\s*SecureRandom/);
  assert.match(source('CaptureState.java'), /if \(orgId != null && existing != null && \(!existing\.equals\(orgId\) \|\| walletQr\(c\) != walletQr\)\) \{\s*throw new IllegalStateException\("wrong_shop"\)/);
});
