'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { createApp } = require('../server/app');
const { parseMessage } = require('../src/parse');

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete raw._note;
const parse = t => parseMessage(t, raw, { receivedAt: '2026-12-01T10:00:00+02:00', orgSalt: 'server-salt' });
const MSG = 'تم استلام مبلغ 1850 جنيه من رقم 01000000001 المسجل بإسم Test User One على رقم محفظتك 01000000002 رصيدك الحالي: 4410.35 جنيه تاريخ العملية: 28-11-26 09:42 رقم العملية: 026000000001';

const MEMBERS = { owner1: { orgId: 'A', role: 'owner' }, rev1: { orgId: 'A', role: 'reviewer' }, staff1: { orgId: 'A', role: 'staff' }, ownerB: { orgId: 'B', role: 'owner' } };
const TOKENS = new Map([['t-owner', 'owner1'], ['t-rev', 'rev1'], ['t-staff', 'staff1'], ['t-b', 'ownerB']]);

async function start({ orgs = ['A'], privateExportOrgs = [], logs = [] } = {}) {
  const app = createApp({ members: MEMBERS, tokens: TOKENS, orgs, privateExportOrgs, log: l => logs.push(l) });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (who, method, p, body) => {
    const res = await fetch(base + p, { method, headers: Object.assign({}, who ? { authorization: 'Bearer ' + who } : {}, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  };
  return { app, base, call, close: () => { app.server.closeAllConnections && app.server.closeAllConnections(); app.server.close(); } };
}

test('server: everything is refused while the org flag is off, and the UI is still served', async () => {
  const s = await start({ orgs: [] });
  const me = await s.call('t-owner', 'GET', '/api/me');
  assert.equal(me.status, 200); assert.equal(me.body.flags.connect, false);
  assert.equal((await s.call('t-owner', 'GET', '/api/items')).body.error, 'feature_disabled');
  assert.equal((await s.call('t-owner', 'GET', '/api/counts')).status, 403);
  assert.equal((await s.call(null, 'GET', '/api/items')).status, 401);
  const page = await s.call(null, 'GET', '/');
  assert.equal(page.status, 200); assert.ok(String(page.body).includes('صندوق الوارد'));
  s.close();
});

test('server: owner submits, staff sees no personal data, reviewer decides, stale version conflicts', async () => {
  const s = await start();
  const r = parse(MSG);
  const sub = await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'k1', summary: r.summary, private: r.private });
  assert.equal(sub.status, 200); assert.equal(sub.body.status, 'Pending Review');
  const ownerList = await s.call('t-owner', 'GET', '/api/items');
  assert.equal(ownerList.body.total, 1); assert.equal(ownerList.body.rows[0].private.counterpartyPhone, '01000000001');
  const staffList = await s.call('t-staff', 'GET', '/api/items');
  assert.equal(staffList.body.rows[0].private, undefined);
  const id = ownerList.body.rows[0].id, version = ownerList.body.rows[0].version;
  assert.equal((await s.call('t-staff', 'POST', '/api/items/' + id + '/decide', { decision: 'review', expectedVersion: version })).body.error, 'role_cannot_review');
  assert.equal((await s.call('t-owner', 'POST', '/api/items/' + id + '/decide', { decision: 'review', expectedVersion: version })).body.status, 'Reviewed');
  assert.equal((await s.call('t-rev', 'POST', '/api/items/' + id + '/decide', { decision: 'reject', expectedVersion: version })).body.error, 'version_conflict');
  assert.equal((await s.call('t-b', 'GET', '/api/items')).body.error, 'feature_disabled'); // the flag is per org
  s.close();
});

test('server: duplicate over HTTP closes the copy and keeps both records', async () => {
  const s = await start();
  const r = parse(MSG);
  const a = await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'a', summary: r.summary, private: r.private });
  const b = await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'b', summary: r.summary, private: r.private });
  assert.equal(b.body.status, 'Conflict'); assert.equal(b.body.conflict.reason, 'same_reference');
  const done = await s.call('t-owner', 'POST', '/api/items/' + b.body.id + '/decide', { decision: 'duplicate', duplicateOf: a.body.id, expectedVersion: 1 });
  assert.equal(done.body.status, 'Rejected');
  const rows = (await s.call('t-owner', 'GET', '/api/items')).body;
  assert.equal(rows.total, 2);
  s.close();
});

test('server: export is personal-data free by default, erase wipes the private block', async () => {
  const s = await start();
  const r = parse(MSG);
  const sub = await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'k', summary: r.summary, private: r.private });
  const csv = await s.call('t-owner', 'GET', '/api/export.csv');
  assert.equal(csv.status, 200); assert.ok(!csv.body.includes('01000000001')); assert.ok(!csv.body.includes('Test User One'));
  assert.equal((await s.call('t-owner', 'GET', '/api/export.csv?private=1')).body.error, 'private_export_not_allowed');
  const erased = await s.call('t-owner', 'POST', '/api/items/' + sub.body.id + '/erase', { reason: 'owner_request' });
  assert.equal(erased.body.erased, true);
  const rows = (await s.call('t-owner', 'GET', '/api/items')).body.rows;
  assert.equal(rows[0].private, null); assert.equal(rows[0].summary.amountMinor, 185000);
  s.close();
});

test('server: the request log records method, path and status only', async () => {
  const logs = []; const s = await start({ logs });
  const r = parse(MSG);
  await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'k', summary: r.summary, private: r.private });
  await s.call('t-owner', 'GET', '/api/items?q=01000000001');
  const blob = JSON.stringify(logs);
  assert.ok(logs.length >= 2);
  for (const secret of ['Test User One', '01000000001', '026000000001', '4410']) assert.ok(!blob.includes(secret), secret);
  assert.ok(!blob.includes('q='));
  s.close();
});

test('server: retention purges after 30 days and keeps the audit free of personal data', async () => {
  const s = await start();
  const old = parse(MSG).summary; old.receivedAt = '2026-10-01T10:00:00+02:00';
  await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'old', summary: old, private: { counterpartyPhone: '01000000001' } });
  const out = s.app.inbox.purgeExpired({ now: Date.parse('2026-12-01T10:00:00+02:00') });
  assert.equal(out.total, 1);
  assert.equal((await s.call('t-owner', 'GET', '/api/items')).body.total, 0);
  const audit = JSON.stringify(s.app.inbox.audit);
  assert.ok(!audit.includes('01000000001'));
  s.close();
});
