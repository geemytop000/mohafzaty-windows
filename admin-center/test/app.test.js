'use strict';
const test = require('node:test'); const assert = require('node:assert');
const http = require('http');
const { createApp } = require('../server/app'); const { TestVerifier } = require('../server/auth');
const { MockStore } = require('../server/store'); const { toCsv, cell } = require('../server/csv'); const { accountStats } = require('../server/stats');
const v = new TestVerifier('test-secret-not-real');
const nowS = () => Math.floor(Date.now() / 1000);
const tok = (o) => v.sign(Object.assign({ uid: 'o1', claims: { platformAdmin: true }, auth_time: nowS(), exp: nowS() + 600 }, o));
async function boot(opts = {}) {
  const store = new MockStore(); const srv = http.createServer(createApp(Object.assign({ verifier: v, store }, opts)));
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const call = (path, { method = 'GET', token, body } = {}) => new Promise((res, rej) => {
    const r = http.request({ port, path, method, agent: false, headers: Object.assign({}, token ? { Authorization: 'Bearer ' + token } : {}, body ? { 'Content-Type': 'application/json' } : {}) }, x => {
      let d = ''; x.on('data', c => d += c); x.on('end', () => res({ status: x.statusCode, headers: x.headers, text: d, json: () => JSON.parse(d) }));
    }); r.on('error', rej); if (body) r.write(JSON.stringify(body)); r.end();
  });
  return { call, store, close: () => { srv.closeAllConnections(); srv.close(); } };
}
test('no token, bad token, shop-owner token all get 404', async () => {
  const s = await boot();
  for (const t of [undefined, 'garbage', tok({ claims: { shopOwner: true } }), tok({ claims: { platformAdmin: 'true' } }), v.sign({ uid: 'x', claims: { platformAdmin: true }, exp: nowS() - 5 })])
    assert.equal((await s.call('/api/stats', { token: t })).status, 404);
  assert.equal((await s.call('/api/stats', { token: tok() + 'x' })).status, 404);
  s.close();
});
test('admin responses are no-store, noindex', async () => {
  const s = await boot(); const r = await s.call('/api/stats', { token: tok() });
  assert.equal(r.status, 200); assert.equal(r.headers['cache-control'], 'no-store'); assert.match(r.headers['x-robots-tag'], /noindex/); s.close();
});
test('stats: UID is the unit, providers overlap is explained, no fake subscription data', async () => {
  const s = await boot(); const j = (await s.call('/api/stats', { token: tok() })).json();
  assert.equal(j.accounts.totalAccounts, j.accounts.uniqueUids);
  const sum = Object.values(j.accounts.providers.byProvider).reduce((a, b) => a + b, 0);
  assert.ok(sum > j.accounts.totalAccounts); assert.equal(j.subscriptions.status, 'unavailable'); s.close();
});
test('owner cannot list, export, inspect or mutate customer records', async () => {
  const s = await boot();
  for (const path of ['/api/customers', '/api/customers.csv', '/api/customers/u1']) {
    assert.equal((await s.call(path, {token: tok()})).status, 404);
  }
  assert.equal((await s.call('/api/customers/u1/disable', {method: 'POST', token: tok(), body: {reason: 'x'}})).status, 404);
  await s.store.appendAudit({targetUid: 'test-id', reason: 'private', action: 'fixture'});
  const entry = (await s.call('/api/audit', {token: tok()})).json().entries[0];
  assert.equal(entry.action, 'fixture');
  assert.equal('targetUid' in entry, false);
  assert.equal('reason' in entry, false);
  s.close();
});
test('aggregate registration periods do not double count accounts or providers', () => {
  const now = Date.UTC(2026, 11, 1);
  const row = {uid: 'x', createdAt: now, providers: ['phone', 'phone', 'password']};
  const accounts = accountStats([row, row, {...row, uid: 'y', createdAt: now - 9 * 86400000}], now);
  assert.equal(accounts.totalAccounts, 2);
  assert.equal(accounts.providers.byProvider.phone, 2);
  assert.deepEqual(accounts.registrations[0], {days: 7, current: 1, previous: 1});
});
test('flags: unapproved features cannot be enabled; approved ones can; all default off; kill switch', async () => {
  const s = await boot(); const f0 = (await s.call('/api/flags', { token: tok() })).json().flags;
  assert.ok(Object.values(f0).every(f => f.enabled === false));
  for (const k of ['accountingPosting', 'notificationCapture', 'qrPairing'])
    assert.equal((await s.call('/api/flags/' + k, { method: 'POST', token: tok(), body: { enabled: true } })).status, 403);
  assert.equal((await s.call('/api/flags/accountingPosting', { method: 'POST', token: tok(), body: { rollout: 10 } })).status, 403);
  assert.equal((await s.call('/api/flags/manualSharing', { method: 'POST', token: tok(), body: { enabled: true, rollout: 150 } })).status, 400);
  assert.equal((await s.call('/api/flags/manualSharing', { method: 'POST', token: tok(), body: { enabled: true, rollout: 5, orgs: ['test-org-a'] } })).status, 200);
  assert.equal((await s.call('/api/kill-switch', { method: 'POST', token: tok() })).status, 200);
  assert.equal((await s.call('/api/flags', { token: tok() })).json().flags.manualSharing.enabled, false); s.close();
});
test('connect and health show unavailable, never fake numbers', async () => {
  const s = await boot(); assert.equal((await s.call('/api/connect', { token: tok() })).json().status, 'in_development');
  const h = (await s.call('/api/health', { token: tok() })).json(); assert.ok(Object.values(h).every(x => x.status === 'Unknown')); s.close();
});
test('rate limit and static path traversal', async () => {
  const s = await boot({ rateLimit: { max: 3, windowMs: 60000 } });
  const codes = []; for (let i = 0; i < 5; i++) codes.push((await s.call('/api/stats', { token: tok() })).status);
  assert.ok(codes.includes(429)); s.close();
  const s2 = await boot(); assert.equal((await s2.call('/..%2fserver%2fapp.js')).status, 404); const root = await s2.call('/'); assert.equal(root.status, 200); assert.match(root.text, /^<!doctype html>/i); assert.match(root.headers['content-type'], /text\/html/); assert.match((await s2.call('/admin.js')).text, /^'use strict'/); s2.close();
});
