'use strict';
// Spark design: no Cloud Functions, so the security rules ARE the server. These tests run the real rules
// file in the Firestore emulator, with the exact write sets the clients build (ui/connectWrites.mjs).
// Run via: npm run test:firebase.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  test('rules tests need the emulator (npm run test:firebase)', () => assert.ok(true));
  return;
}
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, getDocs, collection, writeBatch, serverTimestamp, Timestamp, deleteDoc, updateDoc } = require('firebase/firestore');
const RULES = fs.readFileSync(path.join(__dirname, '../firebase/firestore.rules'), 'utf8');
const ORG = 'demo';
let env, W;
const hex = n => String(n).padStart(64, '0').replace(/[^0-9a-f]/g, 'a').slice(-64);
const sum = (o = {}) => Object.assign({ provider: 'vodafone_cash', kind: 'receive', direction: 'in', amountMinor: 240000, currency: 'EGP',
  confidence: 95, confidenceBand: 'high', ruleId: 'vf-receive', receivedAt: new Date().toISOString(), refHash: 'r1'.padEnd(32, '0'),
  counterpartyHash: 'c1'.padEnd(32, '0'), counterpartyLast4: '0001', scamFlags: [] }, o);
const as = uid => env.authenticatedContext(uid).firestore();
const mapVal = v => (v && v.__serverTime) ? serverTimestamp() : (v && v.__ts !== undefined) ? Timestamp.fromMillis(v.__ts)
  : Array.isArray(v) ? v.map(mapVal) : (v && typeof v === 'object' && !(v instanceof Timestamp)) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapVal(x)])) : v;
async function commit(db, docs) {
  const b = writeBatch(db);
  for (const d of docs) b.set(doc(db, d.path), mapVal(d.data));
  return b.commit();
}
const SETTINGS_ON = { enabled: true, acceptedBy: 'u-owner', acceptedAt: new Date(), policyVersion: 'autosave-v1', amountCapMinor: 500000,
  directions: ['in'], knownNumbersOnly: true, dailyCountCap: 2, dailyAmountCapMinor: 600000 };
async function submit(uid, key, over = {}, summary = sum()) {
  const db = as(uid);
  const rd = async p => { try { return await getDoc(doc(db, p)); } catch (e) { return { exists: () => false, data: () => null }; } };
  const st = await rd(`orgs/${ORG}/settings/autosave`);
  const settings = st.exists() ? st.data() : null;
  const day = W.utcDayId(Date.now());
  const us = await rd(`orgs/${ORG}/usage/${day}`);
  const known = summary.counterpartyHash ? (await rd(`orgs/${ORG}/knownNumbers/${summary.counterpartyHash}`)).exists() : false;
  let refTaken = null;
  if (summary.refHash) { const r = await rd(`orgs/${ORG}/refs/${summary.refHash}_${summary.kind}`); if (r.exists()) refTaken = r.data().itemId; }
  const built = W.buildSubmit(Object.assign({ orgId: ORG, uid, key, summary, priv: { counterpartyName: 'Test User', counterpartyPhone: '01000000001', walletPhone: null, reference: '123' },
    nowMs: Date.now(), settings, known, usage: us.exists() ? us.data() : null, refTaken }, over));
  return { built, run: () => commit(db, built.docs) };
}
test.before(async () => {
  W = await import('../ui/connectWrites.mjs');
  env = await initializeTestEnvironment({ projectId: 'demo-mohafzaty', firestore: { rules: RULES } });
});
test.after(() => env && env.cleanup());
async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, `orgs/${ORG}`), { name: 'demo', flags: { connect: true }, retentionDays: 30 });
    for (const [u, r] of [['u-owner', 'owner'], ['u-rev', 'reviewer'], ['u-staff', 'staff'], ['u-dev', 'device'], ['u-dev2', 'device']]) await setDoc(doc(db, `orgs/${ORG}/members/${u}`), { role: r });
    await setDoc(doc(db, 'orgs/other/members/u-other'), { role: 'owner' });
    await setDoc(doc(db, `orgs/${ORG}/settings/autosave`), { enabled: false });
  });
}

test('device submit: one atomic batch lands; same key twice is refused; a device reads only its own record', async () => {
  await seed();
  const k = hex(1);
  const s = await submit('u-dev', k);
  assert.equal(s.built.status, 'Pending Review');
  await assertSucceeds(s.run());
  await assertFails((await submit('u-dev', k, { refTaken: null })).run()); // create-only: idempotent
  // the phone's confirm has to read the current version of its own record, and nothing else
  await assertSucceeds(getDoc(doc(as('u-dev'), `orgs/${ORG}/items/${k}`)));
  const other = hex(5);
  await assertSucceeds((await submit('u-dev2', other, {}, sum({ refHash: 'r5'.padEnd(32, '0'), counterpartyHash: 'c5'.padEnd(32, '0') }))).run());
  await assertFails(getDoc(doc(as('u-dev'), `orgs/${ORG}/items/${other}`)));
  await assertSucceeds(getDoc(doc(as('u-owner'), `orgs/${ORG}/items/${k}`)));
  await assertSucceeds(getDoc(doc(as('u-owner'), `orgs/${ORG}/items/${k}/private/block`)));
  await assertFails(getDoc(doc(as('u-staff'), `orgs/${ORG}/items/${k}/private/block`)));
  await assertFails(getDoc(doc(as('u-dev'), `orgs/${ORG}/items/${k}/private/block`)));
});

test('submit: strangers, wrong shape, raw text, long retention and missing companions are refused', async () => {
  await seed();
  await assertFails((await submit('u-outsider', hex(2))).run());
  await assertFails(commit(env.unauthenticatedContext().firestore(), (await submit('u-dev', hex(2))).built.docs));
  const good = (await submit('u-dev', hex(3))).built.docs;
  const bad = fn => commit(as('u-dev'), fn(JSON.parse(JSON.stringify(good))));
  await assertFails(bad(d => d.filter(x => !x.path.includes('/audit/'))));
  await assertFails(bad(d => d.filter(x => !x.path.includes('/expiry/'))));
  await assertFails(bad(d => d.filter(x => !x.path.includes('/private/'))));
  await assertFails(bad(d => { d[0].data.summary.rawText = 'hello'; return d; }));
  await assertFails(bad(d => { d[0].data.summary.bogus = 1; return d; }));
  await assertFails(bad(d => { d[0].data.expiresAt = { __ts: Date.now() + 40 * 86400000 }; return d; }));
  await assertFails(bad(d => { d[0].data.status = 'Reviewed'; return d; }));
  await assertFails(bad(d => { d[0].data.deviceUid = 'someone-else'; return d; }));
  await assertFails(bad(d => { d[0].path = d[0].path.replace(/.$/, 'g'); return d; }));
  await assertSucceeds(bad(d => d));
});

test('strong duplicate is kept as a Conflict, never silently dropped or auto-saved', async () => {
  await seed();
  await assertSucceeds((await submit('u-dev', hex(4))).run());
  const s2 = await submit('u-dev', hex(5));
  assert.equal(s2.built.status, 'Conflict');
  await assertSucceeds(s2.run());
  // a Pending claim over a taken ref must fail
  const forged = (await submit('u-dev', hex(6), { refTaken: null })).built.docs;
  await assertFails(commit(as('u-dev'), forged));
});

test('auto-save: gates hold, and the daily cap holds even when two phones race', async () => {
  await seed();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, `orgs/${ORG}/settings/autosave`), SETTINGS_ON);
    await setDoc(doc(db, `orgs/${ORG}/knownNumbers/${'c1'.padEnd(32, '0')}`), { addedAt: new Date(), by: 'u-owner', itemId: 'x' });
  });
  const a = await submit('u-dev', hex(10), {}, sum({ refHash: 'ra'.padEnd(32, '0') }));
  assert.equal(a.built.status, 'Reviewed');
  await assertSucceeds(a.run());
  // a forged auto-save with the counter not moved is refused
  const f = (await submit('u-dev', hex(11), {}, sum({ refHash: 'rb'.padEnd(32, '0') }))).built.docs.filter(x => !x.path.includes('/usage/'));
  await assertFails(commit(as('u-dev'), f));
  // two phones that both read count=1 and both try to take slot 2: exactly one wins
  const b1 = await submit('u-dev', hex(12), {}, sum({ refHash: 'rc'.padEnd(32, '0'), amountMinor: 100000 }));
  const b2 = await submit('u-staff', hex(13), {}, sum({ refHash: 'rd'.padEnd(32, '0'), amountMinor: 100000 }));
  assert.equal(b1.built.status, 'Reviewed'); assert.equal(b2.built.status, 'Reviewed');
  const r = await Promise.allSettled([b1.run(), b2.run()]);
  assert.equal(r.filter(x => x.status === 'fulfilled').length, 1);
  // third auto-save today: count cap (2) reached, so the client sends it to review and that is accepted
  const c = await submit('u-dev', hex(14), {}, sum({ refHash: 're'.padEnd(32, '0') }));
  assert.equal(c.built.status, 'Pending Review'); assert.equal(c.built.autoGate, 'daily_count_cap');
  await assertSucceeds(c.run());
  // above the amount cap: review
  const d = await submit('u-dev', hex(15), {}, sum({ refHash: 'rf'.padEnd(32, '0'), amountMinor: 900000 }));
  assert.equal(d.built.status, 'Pending Review');
  // forged auto-save above the amount cap is refused by the rules
  const forge = JSON.parse(JSON.stringify(d.built.docs)); forge[0].data.status = 'Reviewed'; forge[0].data.autoCommitted = true; forge[0].data.autoPolicyVersion = 'autosave-v1';
  forge[0].data.decisions = [{ by: 'auto-save', from: 'Pending Review', to: 'Reviewed', at: Date.now(), note: '', reasonCode: null }];
  await assertFails(commit(as('u-dev'), forge));
});

test('review: version +1 with own uid and audit entry; stale or forged decisions fail', async () => {
  await seed();
  const k = hex(20);
  await assertSucceeds((await submit('u-dev', k)).run());
  const dec = (uid, over = {}) => {
    const db = as(uid); const b = writeBatch(db);
    const rec = Object.assign({ status: 'Reviewed', version: 2, decisions: [{ by: uid, from: 'Pending Review', to: 'Reviewed', at: Date.now(), note: 'ok', reasonCode: null }] }, over);
    b.update(doc(db, `orgs/${ORG}/items/${k}`), rec);
    b.set(doc(db, `orgs/${ORG}/audit/${k}_${rec.version}`), { uid, at: serverTimestamp(), orgId: ORG, action: 'decide', id: k, status: rec.status });
    return b.commit();
  };
  await assertFails(dec('u-staff'));
  await assertFails(dec('u-rev', { version: 3 }));
  await assertFails(dec('u-rev', { decisions: [{ by: 'u-owner', from: 'Pending Review', to: 'Reviewed', at: 1, note: '', reasonCode: null }] }));
  await assertSucceeds(dec('u-rev'));
  await assertFails(dec('u-owner')); // stale: version already 2
});

test('phone confirm: a device approves only its own Pending Review record, nothing else', async () => {
  await seed();
  const k = hex(50), k2 = hex(51);
  await assertSucceeds((await submit('u-dev', k)).run());
  await assertSucceeds((await submit('u-dev2', k2, {}, sum({ refHash: 'r6'.padEnd(32, '0'), counterpartyHash: 'c6'.padEnd(32, '0') }))).run());
  // exactly what ConnectClient.confirmOnServer writes: status Reviewed, version + 1, one decision, one audit line
  const confirm = (uid, key, over = {}, version = 2) => {
    const db = as(uid); const b = writeBatch(db);
    const rec = Object.assign({ status: 'Reviewed', version,
      decisions: [{ by: uid, from: 'Pending Review', to: 'Reviewed', at: Date.now(), note: 'phone-confirm', reasonCode: null }] }, over);
    b.update(doc(db, `orgs/${ORG}/items/${key}`), rec);
    b.set(doc(db, `orgs/${ORG}/audit/${key}_${version}`), { uid, at: serverTimestamp(), orgId: ORG, action: 'decide', id: key, status: 'Reviewed', to: 'Reviewed' });
    return b.commit();
  };
  await assertFails(confirm('u-dev', k2));                                    // never another device's record
  await assertFails(confirm('u-dev', k, { status: 'Rejected' }));             // no reject from the phone
  await assertFails(confirm('u-dev', k, { version: 3 }));                     // stale or forged version
  await assertFails(confirm('u-dev', k, { decisions: [{ by: 'u-owner', from: 'Pending Review', to: 'Reviewed', at: 1, note: '', reasonCode: null }] }));
  await assertFails(confirm('u-staff', k));                                   // staff is not a device
  await assertSucceeds(confirm('u-dev', k));                                  // its own record, approved
  await assertFails(confirm('u-dev', k, {}, 3));                              // no second confirm: version already 2
});

test('erase private block, audit, and settings on/off by role', async () => {
  await seed();
  const k = hex(30);
  await assertSucceeds((await submit('u-dev', k)).run());
  const db = as('u-owner'); const b = writeBatch(db);
  b.update(doc(db, `orgs/${ORG}/items/${k}`), { hasPrivate: false, privateErasedAt: serverTimestamp(), version: 2 });
  b.delete(doc(db, `orgs/${ORG}/items/${k}/private/block`));
  b.set(doc(db, `orgs/${ORG}/audit/${k}_2`), { uid: 'u-owner', at: serverTimestamp(), orgId: ORG, action: 'erase_private', id: k });
  await assertSucceeds(b.commit());
  const s = { enabled: true, acceptedBy: 'u-owner', acceptedAt: serverTimestamp(), policyVersion: 'autosave-v1', amountCapMinor: 500000, directions: ['in'], knownNumbersOnly: true, dailyCountCap: 20, dailyAmountCapMinor: 2000000, rev: 1 };
  const on = (uid, data) => { const d = as(uid); const bb = writeBatch(d); bb.set(doc(d, `orgs/${ORG}/settings/autosave`), data);
    bb.set(doc(d, `orgs/${ORG}/audit/as_${data.rev}`), { uid, at: serverTimestamp(), orgId: ORG, action: data.enabled ? 'autosave_enable' : 'autosave_disable' }); return bb.commit(); };
  await assertFails(on('u-rev', s)); await assertFails(on('u-staff', s));
  await assertSucceeds(on('u-owner', s));
});

test('retention: expired records are invisible to everyone and only an expired record can be purged', async () => {
  await seed();
  const k = hex(40), old = hex(41);
  await assertSucceeds((await submit('u-dev', k)).run());
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const past = Timestamp.fromMillis(Date.now() - 1000);
    await setDoc(doc(db, `orgs/${ORG}/items/${old}`), { status: 'Pending Review', summary: {}, hasPrivate: true, expiresAt: past, decisions: [], version: 1 });
    await setDoc(doc(db, `orgs/${ORG}/items/${old}/private/block`), { counterpartyName: 'X' });
    await setDoc(doc(db, `orgs/${ORG}/expiry/${old}`), { expiresAt: past, hasPrivate: true, refKey: null });
  });
  for (const u of ['u-owner', 'u-rev', 'u-staff']) {
    await assertFails(getDoc(doc(as(u), `orgs/${ORG}/items/${old}`)));
    await assertFails(getDoc(doc(as(u), `orgs/${ORG}/items/${old}/private/block`)));
  }
  await assertSucceeds(getDoc(doc(as('u-owner'), `orgs/${ORG}/items/${k}`)));
  await assertFails(deleteDoc(doc(as('u-dev'), `orgs/${ORG}/items/${k}`))); // alive: nobody deletes
  await assertFails(deleteDoc(doc(as('u-owner'), `orgs/${ORG}/items/${k}`)));
  const db = as('u-staff'); const b = writeBatch(db);
  b.delete(doc(db, `orgs/${ORG}/items/${old}/private/block`));
  b.delete(doc(db, `orgs/${ORG}/items/${old}`));
  b.delete(doc(db, `orgs/${ORG}/expiry/${old}`));
  await assertSucceeds(b.commit());
});

test('isolation: another org, devices, and non-members see and write nothing', async () => {
  await seed();
  await assertFails(getDoc(doc(as('u-other'), `orgs/${ORG}/settings/autosave`)));
  await assertFails(getDoc(doc(as('u-owner'), 'orgs/other')));
  await assertFails(setDoc(doc(as('u-owner'), `orgs/${ORG}/members/u-staff`), { role: 'owner' }));
  await assertFails(setDoc(doc(as('u-owner'), `orgs/${ORG}`), { flags: { connect: true } }));
  await assertFails(getDocs(collection(as('u-dev'), `orgs/${ORG}/items`)));
  await assertFails(setDoc(doc(as('u-dev'), `orgs/${ORG}/audit/zzz`), { uid: 'u-dev', action: 'decide' }));
});

test('isolation: one owner can access two shops through explicit membership; each reviewer stays in their shop', async () => {
  await seed();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'orgs/other'), { name: 'second fixture shop', flags: { connect: true }, retentionDays: 30 });
    await setDoc(doc(db, 'orgs/other/members/u-owner'), { role: 'owner' });
    await setDoc(doc(db, 'orgs/other/members/u-other-reviewer'), { role: 'reviewer' });
  });

  for (const shop of [ORG, 'other']) {
    assert.equal((await assertSucceeds(getDoc(doc(as('u-owner'), `orgs/${shop}`)))).exists(), true);
  }
  assert.equal((await assertSucceeds(getDoc(doc(as('u-other'), 'orgs/other')))).exists(), true);
  await assertFails(getDoc(doc(as('u-other'), `orgs/${ORG}`)));
  await assertFails(getDoc(doc(as('u-rev'), 'orgs/other')));
  await assertFails(getDoc(doc(as('u-other-reviewer'), `orgs/${ORG}`)));
});

test('pairing: reviewer makes a short-lived single-use code; a new phone redeems it once; owner can revoke', async () => {
  await seed();
  const pid = hex(70), pid2 = hex(71);
  const mk = (uid, id, ms = 5 * 60000) => setDoc(doc(as(uid), `orgs/${ORG}/pairings/${id}`), { createdBy: uid, createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + ms), usedBy: null });
  await assertFails(mk('u-staff', pid)); await assertFails(mk('u-dev', pid)); await assertFails(mk('u-rev', pid, 20 * 60000));
  await assertSucceeds(mk('u-rev', pid));
  const redeem = (uid, id, over = {}) => { const d = as(uid); const b = writeBatch(d);
    b.update(doc(d, `orgs/${ORG}/pairings/${id}`), { usedBy: uid });
    b.set(doc(d, `orgs/${ORG}/members/${uid}`), Object.assign({ role: 'device', pairingId: id, joinedAt: serverTimestamp(), label: 'phone' }, over)); return b.commit(); };
  await assertFails(redeem('u-new1', pid, { role: 'owner' }));
  await assertFails(redeem('u-new1', hex(99)));
  await assertSucceeds(redeem('u-new1', pid));
  await assertFails(redeem('u-new2', pid));               // single use
  await assertSucceeds(mk('u-owner', pid2));
  const contenders = await Promise.allSettled([
    redeem('u-race-a', pid2),
    redeem('u-race-b', pid2)
  ]);
  assert.strictEqual(contenders.filter(result => result.status === 'fulfilled').length, 1);
  const loser = contenders.find(result => result.status === 'rejected');
  assert.strictEqual(loser.reason.code, 'permission-denied');
  const receipt = await assertSucceeds(getDoc(doc(as('u-owner'), `orgs/${ORG}/pairings/${pid2}`)));
  const winner = contenders[0].status === 'fulfilled' ? 'u-race-a' : 'u-race-b';
  assert.strictEqual(receipt.data().usedBy, winner);
  const losingUid = winner === 'u-race-a' ? 'u-race-b' : 'u-race-a';
  const losingMembership = await assertSucceeds(getDoc(doc(as(losingUid), `orgs/${ORG}/members/${losingUid}`)));
  assert.strictEqual(losingMembership.exists(), false);

  await assertSucceeds(setDoc(doc(as('u-rev'), `orgs/${ORG}/pairings/${hex(72)}`), { createdBy: 'u-rev', createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 60000), usedBy: null }));
  // the new device can submit; after revoke it cannot
  await assertSucceeds((await submit('u-new1', hex(73))).run());
  await assertFails(updateDoc(doc(as('u-rev'), `orgs/${ORG}/members/u-new1`), { revoked: true }));
  await assertSucceeds(updateDoc(doc(as('u-owner'), `orgs/${ORG}/members/u-new1`), { revoked: true }));
  await assertFails((await submit('u-new1', hex(74), {}, sum({ refHash: 'zz'.padEnd(32, '0') }))).run());
  // an expired code cannot be redeemed
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), `orgs/${ORG}/pairings/${hex(75)}`), { createdBy: 'u-rev', createdAt: new Date(), expiresAt: Timestamp.fromMillis(Date.now() - 1000), usedBy: null }));
  await assertFails(redeem('u-new3', hex(75)));
});

test('list: the app lists with expiresAt > now and gets only live records; a single fetch of an expired record is refused', async () => {
  await seed();
  const { query, where, orderBy, limit } = require('firebase/firestore');
  await assertSucceeds((await submit('u-dev', hex(80))).run());
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), `orgs/${ORG}/items/${hex(81)}`), { status: 'Pending Review', summary: {}, hasPrivate: false, expiresAt: Timestamp.fromMillis(Date.now() - 1000), decisions: [], version: 1, receivedAtMs: 1 }));
  const items = collection(as('u-rev'), `orgs/${ORG}/items`);
  const snap = await assertSucceeds(getDocs(query(items, where('expiresAt', '>', Timestamp.now()), orderBy('expiresAt', 'desc'), limit(50))));
  assert.equal(snap.size, 1);
  await assertSucceeds(getDocs(query(items, where('status', '==', 'Pending Review'), where('expiresAt', '>', Timestamp.now()), orderBy('expiresAt', 'desc'), limit(50))));
  await assertFails(getDoc(doc(as('u-rev'), `orgs/${ORG}/items/${hex(81)}`)));
  await assertFails(getDocs(query(collection(as('u-dev'), `orgs/${ORG}/items`), where('expiresAt', '>', Timestamp.now()))));
});

test('minimal summary (no reference or counterparty hash) and a partial private block are accepted', async () => {
  await seed();
  const s = { provider: 'vodafone_cash', kind: 'receive', direction: 'in', amountMinor: 100, currency: 'EGP', confidence: 95, confidenceBand: 'high', receivedAt: new Date().toISOString(), scamFlags: [] };
  await assertSucceeds((await submit('u-dev', hex(90), { priv: { counterpartyName: 'x' } }, s)).run());
});

// ---- The phone (ConnectClient.java) talks to Firestore over REST, not the web SDK. This test builds the same
// REST commit bodies the Java code builds (same value encoding, same updateTransforms, same preconditions) and
// sends them to the emulator with a device identity, so the rules judge exactly what the phone sends.
const crypto = require('crypto');
const { summaryKey } = require('../src/key');
const restVal = v => {
  if (v === null) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(restVal) } };
  return { mapValue: { fields: restFields(v) } };
};
const restFields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, restVal(v)]));
const NAME = p => `projects/demo-mohafzaty/databases/(default)/documents/${p}`;
const restWrite = (p, data, exists, ...serverTime) => {
  const w = { update: { name: NAME(p), fields: restFields(data) }, currentDocument: { exists } };
  if (serverTime.length) w.updateTransforms = serverTime.map(f => ({ fieldPath: f, setToServerValue: 'REQUEST_TIME' }));
  return w;
};
const jwt = uid => { const b = o => Buffer.from(JSON.stringify(o)).toString('base64url'); return `${b({ alg: 'none', typ: 'JWT' })}.${b({ user_id: uid, sub: uid, aud: 'demo-mohafzaty', iss: 'https://securetoken.google.com/demo-mohafzaty', firebase: { sign_in_provider: 'password' } })}.`; };
async function restCommit(uid, writes) {
  const r = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/demo-mohafzaty/databases/(default)/documents:commit`,
    { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + jwt(uid) }, body: JSON.stringify({ writes }) });
  return r.status;
}
async function restGet(uid, p) {
  const r = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/${NAME(p)}`, { headers: { authorization: 'Bearer ' + jwt(uid) } });
  return r.status;
}
// mirrors ConnectClient.send for a record with no ref conflict and auto-save off
function javaSend(uid, docKey, summary, priv, now = Date.now(), retentionBase = now) {
  const base = `orgs/${ORG}`, exp = new Date(retentionBase + 30 * 86400000 - 10 * 60000);
  const hasPrivate = Object.values(priv).some(v => v != null && v !== '');
  const ref = summary.refHash ? summary.refHash + '_' + summary.kind : null;
  const item = { orgId: ORG, deviceUid: uid, version: 1, status: 'Pending Review', conflict: null, matchedOpId: null, duplicateOf: null, duplicates: [],
    decisions: [], autoCommitted: false, autoGate: 'review', autoPolicyVersion: null, idemKey: docKey, summary, hasPrivate,
    privateErasedAt: null, receivedAtMs: now, expiresAt: exp };
  const w = [restWrite(`${base}/items/${docKey}`, item, false, 'createdAt')];
  if (hasPrivate) w.push(restWrite(`${base}/items/${docKey}/private/block`,
    { counterpartyName: priv.counterpartyName ?? null, counterpartyPhone: priv.counterpartyPhone ?? null, walletPhone: priv.walletPhone ?? null, reference: priv.reference ?? null }, false));
  w.push(restWrite(`${base}/expiry/${docKey}`, { expiresAt: exp, hasPrivate, refKey: ref }, false));
  w.push(restWrite(`${base}/audit/${docKey}_1`, { uid, orgId: ORG, action: 'submit', id: docKey, status: 'Pending Review', gate: 'review', ruleId: summary.ruleId ?? null, policyVersion: null }, false, 'at'));
  if (ref) w.push(restWrite(`${base}/refs/${ref}`, { itemId: docKey, expiresAt: exp }, false));
  return w;
}
const docIdOf = key => /^[0-9a-f]{64}$/.test(key) ? key : crypto.createHash('sha256').update(key).digest('hex');

test('phone REST submit: the real 32-character capture key is stored under its SHA-256 id and accepted; the raw key is refused', async () => {
  await seed();
  const s = sum({ refHash: 'rr'.padEnd(32, '0') });
  const key32 = summaryKey(s, 'device-salt');
  assert.equal(key32.length, 32);                                  // the engine's key is 32 hex: not a valid document id
  const priv = { counterpartyName: 'Test User', counterpartyPhone: '01000000001', walletPhone: null, reference: '123' };
  assert.equal(await restCommit('u-dev', javaSend('u-dev', key32, s, priv)), 403);   // what 1.1.1 would have sent: refused by the rules
  const id = docIdOf(key32);
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(await restCommit('u-dev', javaSend('u-dev', id, s, priv)), 200);       // what the fixed phone sends
  assert.equal(await restCommit('u-dev', javaSend('u-dev', id, s, priv)), 403);       // same record again: the rules see an update and refuse; the phone then reads its own record (below) and treats it as stored
  assert.equal(await restGet('u-dev', `orgs/${ORG}/items/${id}`), 200);                // a device can read its own record, so the phone can tell "already stored" from a real refusal
  assert.equal(await restGet('u-dev2', `orgs/${ORG}/items/${id}`), 403);               // and cannot read anyone else's
  assert.equal(docIdOf(key32), id);                                                   // deterministic: same message from any path is one record
  await assertSucceeds(getDoc(doc(as('u-owner'), `orgs/${ORG}/items/${id}`)));        // it is in the owner's inbox
  // confirm on the phone, REST-shaped like ConnectClient.confirmOnServer (updateMask + audit in one commit)
  const confirm = uid => [{ update: { name: NAME(`orgs/${ORG}/items/${id}`), fields: restFields({ status: 'Reviewed', version: 2,
      decisions: [{ by: uid, from: 'Pending Review', to: 'Reviewed', at: Date.now(), note: 'phone-confirm', reasonCode: null }] }) },
      updateMask: { fieldPaths: ['status', 'version', 'decisions'] }, currentDocument: { exists: true } },
    restWrite(`orgs/${ORG}/audit/${id}_2`, { uid, orgId: ORG, action: 'decide', id, status: 'Reviewed', to: 'Reviewed' }, false, 'at')];
  assert.equal(await restCommit('u-dev2', confirm('u-dev2')), 403);                  // another phone cannot confirm it
  assert.equal(await restCommit('u-dev', confirm('u-dev')), 200);                    // its own phone can
});

test('phone code: retries look up the canonical document ID and the phone exposes no manual confirm', () => {
  const J = fs.readFileSync(path.join(__dirname, '../../android/app/src/main/java/com/mohafzatypro/app/ConnectClient.java'), 'utf8');
  assert.match(J, /static String docId\(String key\)/);
  assert.match(J, /key = docId\(entry\.optString\("key"\)\)/);
  assert.match(J, /String id = docId\(localKey\);/);
  assert.match(J, /alreadyStored\(c, org, entry\.optString\("key"\)\)\) code = 200/);
  assert.doesNotMatch(J, /if \(code == 200 \|\| code == 409\)/);
  assert.doesNotMatch(J, /confirmOnServer\s*\(/);
  assert.doesNotMatch(J, /matches\("\[0-9a-f\]\{64\}"\)\) return new JSONObject\(\)\.put\("status", 400\)/);
});

test('auto-sync is wired: debounced after capture, periodic job, manual button kept', async () => {
  const fs = require('node:fs');
  const dir = require('node:path').join(__dirname, '..', '..', 'android', 'app', 'src', 'main');
  const J = fs.readFileSync(dir + '/java/com/mohafzatypro/app/ConnectClient.java', 'utf8');
  const S = fs.readFileSync(dir + '/java/com/mohafzatypro/app/CaptureSink.java', 'utf8');
  const M = fs.readFileSync(dir + '/AndroidManifest.xml', 'utf8');
  assert.match(J, /DEBOUNCE_MS/);
  assert.match(J, /public static void syncSoon/);
  assert.match(S, /ConnectClient\.syncSoon\(context\)/);
  assert.match(M, /\.SyncJobService/);
  assert.match(M, /BIND_JOB_SERVICE/);
  assert.match(fs.readFileSync(dir + '/java/com/mohafzatypro/app/SyncJobService.java', 'utf8'), /setPeriodic/);
  assert.match(fs.readFileSync(dir + '/java/com/mohafzatypro/app/NotificationAccessActivity.java', 'utf8'), /ConnectClient\.syncNow/);
});

test('one wallet launcher and capture setup uses the internal deep link', () => {
  const manifest = fs.readFileSync(path.join(__dirname, '../../android/app/src/main/AndroidManifest.xml'), 'utf8');
  const activities = [...manifest.matchAll(/<activity\b[^>]*>[\s\S]*?<\/activity>/g)].map(m => m[0]);
  const launchers = activities.filter(activity => activity.includes('android.intent.category.LAUNCHER'));
  assert.equal(launchers.length, 1);
  assert.match(launchers[0], /trusted\.LauncherActivity/);
  const capture = activities.find(activity => activity.includes('android:name=".NotificationAccessActivity"'));
  assert.match(capture, /android:scheme="mohafzatypro-capture" android:host="setup"/);
  assert.doesNotMatch(capture, /android:taskAffinity|android.intent.category.LAUNCHER/);
  assert.doesNotMatch(manifest, /ReviewActivity/);
  const activity = fs.readFileSync(path.join(__dirname, '../../android/app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java'), 'utf8');
  assert.match(activity, /FLAG_SECURE/);
});

test('phone clock ahead: server-based expiry recovers a refused write without changing its capture time', async () => {
  await seed();
  const key = '9'.repeat(64);
  const now = Date.now();
  const captured = now + 60 * 60000;
  const summary = sum({refHash: null});
  assert.equal(await restCommit('u-dev', javaSend('u-dev', key, summary, {}, captured)), 403);
  assert.equal(await restCommit('u-dev', javaSend('u-dev', key, summary, {}, captured, now)), 200);
  const accepted = await getDoc(doc(as('u-owner'), `orgs/${ORG}/items/${key}`));
  assert.equal(accepted.data().receivedAtMs, captured);
  assert.equal(accepted.data().status, 'Pending Review');
});

test('wallet QR can only be redeemed once while its trusted owner scope is active', async () => {
  const org = 'wallet-qr-fixture', wallet = 'wallet-qr-owner', owner = 'qr-connect-owner';
  const id = 'b'.repeat(64);
  const pairing = key => `orgs/${org}/pairings/${key}`;
  const scope = `walletPairingScopes/${wallet}/ledgers/main`;
  const seed = async active => env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const pair = { walletUid: wallet, ledgerId: 'main', createdBy: owner, usedBy: null,
      createdAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() + 120000) };
    await setDoc(doc(db, `orgs/${org}`), { flags: { connect: true } });
    await setDoc(doc(db, `orgs/${org}/members/${owner}`), { role: 'owner' });
    await setDoc(doc(db, pairing(id)), pair);
    await setDoc(doc(db, scope), { role: 'owner', orgId: org, connectUid: owner, revoked: !active, activeScanHash: id });
  });
  function redeem(uid) {
    const db = as(uid), batch = writeBatch(db);
    batch.update(doc(db, pairing(id)), { usedBy: uid });
    batch.set(doc(db, `orgs/${org}/members/${uid}`), {
      role: 'device', pairingId: id, joinedAt: serverTimestamp(), label: 'Test phone'
    });
    return batch.commit();
  }
  await seed(false);
  await assertFails(redeem('qr-phone-revoked'));
  await seed(true);
  await assertSucceeds(redeem('qr-phone-first'));
  await assertFails(redeem('qr-phone-second'));
});
