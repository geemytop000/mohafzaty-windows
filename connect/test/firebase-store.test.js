'use strict';
// Firestore-backed store, tested against the Firestore emulator: the same business contract as the
// in-memory Inbox (idempotency, dedupe, auto-save gates, review flow, erase, retention purge).
// Run via: npm run test:firebase (needs the emulator, see package.json).
const test = require('node:test'); const assert = require('node:assert');

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  test('firestore store tests need the emulator (npm run test:firebase)', () => assert.ok(true));
  return;
}
const admin = require('firebase-admin');
const { makeStore, hash } = require('../firebase/functions/store');
const { Denied } = require('../src/inbox');
const { POLICY_VERSION } = require('../src/autoSave');
admin.initializeApp({ projectId: 'demo-mohafzaty' });
const db = admin.firestore();
const store = makeStore(db);

const ORG = 'demo';
const NOW = Date.now();
function summary(over = {}) {
  return Object.assign({ provider: 'vodafone_cash', kind: 'receive', direction: 'in', amountMinor: 240000,
    confidence: 95, confidenceBand: 'high', ruleId: 'vf-receive-synth', receivedAt: new Date(NOW).toISOString(),
    refHash: 'r'.repeat(32), counterpartyHash: 'c'.repeat(32), counterpartyLast4: '0001',
    occurredAt: '2026-12-01T10:15:00+02:00' }, over);
}
async function reset() {
  const docs = await db.collection('orgs/' + ORG + '/items').listDocuments();
  for (const d of docs) await d.delete();
  for (const c of ['idem', 'audit', 'knownNumbers', 'devices', 'settings', 'members']) {
    const ds = await db.collection('orgs/' + ORG + '/' + c).listDocuments();
    for (const d of ds) await d.delete();
  }
  await db.doc('orgs/' + ORG).set({ name: 'demo', flags: { connect: true, privateExport: false }, retentionDays: 30, createdAt: NOW });
}
async function denied(fn, code) { await assert.rejects(fn, e => e instanceof Denied && e.code === code); }

test('store: submit, idempotency, dedupe, gates, review, erase and purge against the emulator', async () => {
  await reset();

  // Submit + idempotent resubmit.
  const a = await store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: 'k1', summary: summary(), priv: { counterpartyName: 'Test User One' } });
  assert.equal(a.status, 'Pending Review');
  const again = await store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: 'k1', summary: summary(), priv: {} });
  assert.deepEqual(again, { id: a.id, duplicate: 'same_request' });

  // Same reference under a different request key = Conflict, never dropped.
  const b = await store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: 'k2', summary: summary(), priv: {} });
  assert.equal(b.status, 'Conflict');
  assert.equal(b.conflict.reason, 'same_reference');
  assert.equal(b.conflict.with, a.id);

  // Message text is refused before anything is written.
  await denied(() => store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: 'k3', summary: summary({ text: 'x' }) }), 'raw_text_not_allowed');
  await denied(() => store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: '', summary: summary() }), 'idempotency_key_required');

  // Auto-save OFF: nothing auto-commits.
  let doc = await db.doc(`orgs/${ORG}/items/${a.id}`).get();
  assert.equal(doc.data().autoCommitted, false);

  // Owner turns auto-save on with the exact policy version.
  const settings = await store.saveAutoSave({ uid: 'owner1', role: 'owner', orgId: ORG, accepted: true, policyVersion: POLICY_VERSION, patch: {} });
  assert.equal(settings.enabled, true);
  assert.equal(settings.amountCapMinor, 500000);
  // Wrong version / missing acceptance / non-owner are refused.
  await denied(() => store.saveAutoSave({ uid: 'owner1', role: 'owner', orgId: ORG, accepted: true, policyVersion: 'v0' }), 'policy_version_mismatch');
  await denied(() => store.saveAutoSave({ uid: 'owner1', role: 'owner', orgId: ORG, policyVersion: POLICY_VERSION }), 'acceptance_required');
  await denied(() => store.saveAutoSave({ uid: 'r1', role: 'reviewer', orgId: ORG, accepted: true, policyVersion: POLICY_VERSION }), 'role_cannot_configure');

  // A human reviews item a: its counterparty becomes known.
  const dec = await store.decide({ uid: 'owner1', role: 'owner', orgId: ORG, id: a.id, expectedVersion: 1, decision: 'review' });
  assert.equal(dec.status, 'Reviewed'); assert.equal(dec.version, 2);
  await denied(() => store.decide({ uid: 'owner1', role: 'owner', orgId: ORG, id: a.id, expectedVersion: 1, decision: 'review' }), 'version_conflict');
  await denied(() => store.decide({ uid: 's1', role: 'staff', orgId: ORG, id: a.id, expectedVersion: 2, decision: 'review' }), 'role_cannot_review');
  await denied(() => store.decide({ uid: 'owner1', role: 'owner', orgId: ORG, id: a.id, expectedVersion: 2, decision: 'match' }), 'matched_op_required');

  // Same counterparty, new reference, high confidence: auto-save commits it.
  const auto = await store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: 'k4',
    summary: summary({ refHash: 'q'.repeat(32) }), priv: {} });
  assert.equal(auto.status, 'Reviewed');
  doc = await db.doc(`orgs/${ORG}/items/${auto.id}`).get();
  assert.equal(doc.data().autoCommitted, true);
  assert.equal(doc.data().autoGate, 'allowed');

  // Unknown counterparty fails that gate and waits for review.
  const stranger = await store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: 'k5',
    summary: summary({ refHash: 'z'.repeat(32), counterpartyHash: 'd'.repeat(32) }), priv: {} });
  assert.equal(stranger.status, 'Pending Review');
  doc = await db.doc(`orgs/${ORG}/items/${stranger.id}`).get();
  assert.equal(doc.data().autoGate, 'unknown_counterparty');

  // Reversal of an auto-saved record needs a reason code and is audited as a reversal.
  const rev = await store.decide({ uid: 'owner1', role: 'owner', orgId: ORG, id: auto.id, expectedVersion: 1, decision: 'reject', reasonCode: 'not_a_transaction' });
  assert.equal(rev.status, 'Rejected');
  doc = await db.doc(`orgs/${ORG}/items/${auto.id}`).get();
  assert.ok(doc.data().autoReversedAt > 0);
  const audit = await db.collection(`orgs/${ORG}/audit`).where('action', '==', 'auto_reversal').get();
  assert.equal(audit.size, 1);

  // Erase: the private block goes, the summary stays.
  const erased = await store.erasePrivate({ uid: 'owner1', role: 'owner', orgId: ORG, id: a.id, reason: 'owner_request' });
  assert.equal(erased.erased, true);
  assert.equal((await db.doc(`orgs/${ORG}/items/${a.id}`).get()).data().hasPrivate, false);
  assert.equal((await db.doc(`orgs/${ORG}/items/${a.id}/private/block`).get()).exists, false);
  await denied(() => store.erasePrivate({ uid: 's1', role: 'staff', orgId: ORG, id: a.id }), 'role_cannot_erase');

  // Retention: an old record is purged with its idempotency entry, and the audit keeps ids only.
  const old = await store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: 'k6',
    summary: summary({ refHash: 'y'.repeat(32), receivedAt: new Date(NOW - 40 * 86400000).toISOString() }), priv: {} });
  const out = await store.purgeExpired({ at: NOW });
  assert.ok(out.total >= 1);
  assert.equal((await db.doc(`orgs/${ORG}/items/${old.id}`).get()).exists, false);
  const purgeAudit = await db.collection(`orgs/${ORG}/audit`).where('action', '==', 'purge_expired').get();
  assert.equal(purgeAudit.size, 1);

  // Flag off: everything refuses.
  await db.doc('orgs/' + ORG).update({ 'flags.connect': false });
  await denied(() => store.submit({ orgId: ORG, deviceId: 'dev1', idempotencyKey: 'k7', summary: summary({ refHash: 'w'.repeat(32) }) }), 'feature_disabled');
});
