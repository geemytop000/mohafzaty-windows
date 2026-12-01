'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { parseMessage } = require('../src/parse');
const { Inbox } = require('../src/inbox');
const { Flags } = require('../src/flags');
const { SyncQueue } = require('../src/syncQueue');

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete raw._note;
const parse = (t, extra) => parseMessage(t, raw, Object.assign({ receivedAt: '2026-12-01T10:00:00+02:00', orgSalt: 'hardening-salt' }, extra));

const MEMBERS = { A: { owner1: 'owner', rev1: 'reviewer', staff1: 'staff' }, B: { ownerB: 'owner' } };
const mkInbox = () => new Inbox({ membership: (u, o) => (MEMBERS[o] || {})[u] || null, flags: new Flags({ orgs: ['A', 'B'] }) });
const sum = (o = {}) => Object.assign({ provider: 'vodafone_cash', kind: 'receive', direction: 'in', amountMinor: 5000, currency: 'EGP',
  walletLast4: '1111', counterpartyLast4: '2222', occurredAt: null, receivedAt: '2026-12-01T10:00:00+02:00',
  confidence: 95, ruleVersion: 1, refHash: null, balanceHash: null }, o);

test('tolerant parse: changed wording still yields fields, capped to review, no text kept', () => {
  const text = 'تم استلام مبلغ 640 جنيه من رقم 01011112222 رصيدك 1640 جنيه';
  const r = parse(text);
  assert.equal(r.status, 'parsed'); assert.equal(r.summary.ruleId, 'tolerant');
  assert.equal(r.summary.kind, 'receive'); assert.equal(r.summary.direction, 'in'); assert.equal(r.summary.amountMinor, 64000);
  assert.ok(r.summary.confidence < 90 && r.summary.confidenceBand === 'review');
  assert.equal(r.summary.provider, 'unknown'); // no provider signal: reported honestly, not guessed
  assert.equal(r.private.counterpartyPhone, '01011112222');
  const blob = JSON.stringify(r.summary); for (const w of ['استلام', 'رصيدك', '01011112222']) assert.ok(!blob.includes(w), w);
});

test('inbox: a conflict explains itself, strongly or weakly', async () => {
  const ib = mkInbox();
  const a = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '1', summary: sum({ refHash: 'REF1' }) });
  const b = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '2', summary: sum({ refHash: 'REF1' }) });
  assert.equal(b.conflict.strength, 'strong'); assert.deepEqual(b.conflict.evidence.fields, ['refHash', 'kind']); assert.equal(b.conflict.with, a.id);
  const c = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '3', summary: sum({ receivedAt: '2026-12-01T10:04:00+02:00' }) });
  assert.equal(c.conflict.strength, 'weak'); assert.equal(c.conflict.evidence.windowMs, 10 * 60 * 1000);
  assert.ok(c.conflict.evidence.fields.includes('counterpartyLast4'));
});

test('inbox: duplicate decision closes the copy, keeps both records and links them', async () => {
  const ib = mkInbox();
  const a = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '1', summary: sum({ refHash: 'R' }), private: { counterpartyPhone: '01011112222', counterpartyName: 'Test Name', reference: '999888' } });
  const b = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '2', summary: sum({ refHash: 'R' }), private: { counterpartyPhone: '01011112222', counterpartyName: 'Test Name', reference: '999888' } });
  await assert.rejects(ib.decide({ uid: 'owner1', orgId: 'A', id: b.id, expectedVersion: 1, decision: 'duplicate' }), { code: 'duplicate_of_required' });
  await assert.rejects(ib.decide({ uid: 'owner1', orgId: 'A', id: b.id, expectedVersion: 1, decision: 'duplicate', duplicateOf: b.id }), { code: 'not_found' });
  const done = await ib.decide({ uid: 'owner1', orgId: 'A', id: b.id, expectedVersion: 1, decision: 'duplicate', duplicateOf: a.id });
  assert.equal(done.status, 'Rejected');
  const rows = ib.list({ uid: 'owner1', orgId: 'A' });
  assert.equal(rows.total, 2); // nothing deleted
  const copy = rows.rows.find(r => r.id === b.id), canon = rows.rows.find(r => r.id === a.id);
  assert.equal(copy.duplicateOf, a.id); assert.deepEqual(canon.duplicates, [b.id]); assert.equal(canon.status, 'Pending Review');
  const log = JSON.stringify(ib.audit);
  for (const secret of ['Test Name', '01011112222', '999888']) assert.ok(!log.includes(secret), secret);
});

test('inbox: same counterparty and amount outside the window stays independent', async () => {
  const ib = mkInbox();
  await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '1', summary: sum({ receivedAt: '2026-12-01T10:00:00+02:00' }) });
  const far = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '2', summary: sum({ receivedAt: '2026-12-01T13:00:00+02:00' }) });
  assert.equal(far.status, 'Pending Review');
  const other = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '3', summary: sum({ counterpartyLast4: '3333', receivedAt: '2026-12-01T10:01:00+02:00' }) });
  assert.equal(other.status, 'Pending Review'); // a different customer is never a duplicate
});

test('sync queue: quarantine instead of endless retry, health, requeue, crash-safe snapshot', async () => {
  let t = 0; const drops = [];
  const q = new SyncQueue({ now: () => t, random: () => 0.5, maxTries: 3, send: async () => { throw new Error('offline'); }, onDrop: (k, why) => drops.push([k, why]) });
  q.enqueue('k1', sum());
  for (let i = 0; i < 3; i++) { t += 400000; await q.flush(); }
  assert.equal(q.health().pending, 0); assert.equal(q.health().quarantined, 1); assert.deepEqual(drops, [['k1', 'quarantined']]);
  assert.equal(q.health().dropped, 0); // quarantined is not the same as expired
  assert.ok(q.requeue('k1')); assert.equal(q.health().pending, 1); assert.equal(q.health().quarantined, 0);
  assert.equal(q.health().lastSuccessAt, null);

  const snap = q.snapshot();
  const q2 = new SyncQueue({ send: async () => {} });
  const restored = q2.restore(snap);
  assert.equal(restored.restored, 1);
  assert.equal(q2.restore({ version: 1, items: [{ key: 'x', summary: { rawText: 'secret' }, tries: 0, at: 0 }] }).rejected, 1);
  assert.equal(q2.restore({ version: 1, items: [{ key: 'y', summary: {}, text: 'secret', tries: 0, at: 0 }] }).rejected, 1);
  assert.equal(q2.restore({ version: 1, items: [{ key: 'z', summary: {}, tries: 0, at: 0 }] }).restored, 1);
  assert.equal(q2.health().pending, 1);
  assert.equal(q2.restore(null).restored, 0);

  let ok = true; const q3 = new SyncQueue({ now: () => t, send: async () => { if (!ok) throw new Error('x'); } });
  q3.enqueue('s1', sum()); await q3.flush(); assert.equal(q3.health().lastSuccessAt, t);
});

test('retention: records older than one month are deleted, newer kept, audit keeps ids only', async () => {
  const { DEFAULT_RETENTION_DAYS } = require('../src/inbox');
  assert.equal(DEFAULT_RETENTION_DAYS, 30);
  const ib = mkInbox();
  const old = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: 'old', summary: sum({ receivedAt: '2026-10-01T10:00:00+02:00' }), private: { counterpartyPhone: '01011112222', counterpartyName: 'Old Name', reference: '123456' } });
  const fresh = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: 'new', summary: sum({ receivedAt: '2026-11-30T10:00:00+02:00' }), private: { counterpartyPhone: '01033334444' } });
  const out = ib.purgeExpired({ now: Date.parse('2026-12-01T10:00:00+02:00') });
  assert.equal(out.total, 1); assert.deepEqual(out.ids, [old.id]);
  const rows = ib.list({ uid: 'owner1', orgId: 'A' });
  assert.equal(rows.total, 1); assert.equal(rows.rows[0].id, fresh.id);
  const blob = JSON.stringify(ib.items) + JSON.stringify(ib.audit);
  for (const secret of ['Old Name', '01011112222', '123456']) assert.ok(!blob.includes(secret), secret);
  assert.equal(ib.audit[ib.audit.length - 1].action, 'purge_expired');
  assert.equal(ib.purgeExpired({ now: Date.parse('2026-12-01T10:00:00+02:00') }).total, 0);
});

test('retention: delete on request erases the personal block and keeps the summary', async () => {
  const ib = mkInbox();
  const a = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '1', summary: sum(), private: { counterpartyName: 'Test Name', counterpartyPhone: '01011112222', reference: '999888' } });
  await assert.rejects(async () => ib.erasePrivate({ uid: 'staff1', orgId: 'A', id: a.id }), { code: 'role_cannot_erase' });
  await assert.rejects(async () => ib.erasePrivate({ uid: 'ownerB', orgId: 'A', id: a.id }), { code: 'not_a_member' });
  await assert.rejects(async () => ib.erasePrivate({ uid: 'owner1', orgId: 'A', id: a.id, reason: 'because Test Name asked' }), { code: 'bad_reason' });
  const out = ib.erasePrivate({ uid: 'owner1', orgId: 'A', id: a.id, reason: 'owner_request' });
  assert.equal(out.erased, true);
  const row = ib.list({ uid: 'owner1', orgId: 'A' }).rows[0];
  assert.equal(row.private, null); assert.equal(row.summary.amountMinor, 5000); assert.ok(row.privateErasedAt);
  const blob = JSON.stringify(ib.audit); for (const secret of ['Test Name', '01011112222', '999888']) assert.ok(!blob.includes(secret), secret);
});
