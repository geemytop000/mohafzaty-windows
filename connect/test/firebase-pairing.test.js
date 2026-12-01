'use strict';
// QR pairing on Firestore, against the emulator: one-time code, expiry, revoke, and the device's rights.
const test = require('node:test'); const assert = require('node:assert');
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  test('firebase pairing tests need the emulator (npm run test:firebase)', () => assert.ok(true));
  return;
}
const fs = require('fs'); const path = require('path');
const admin = require('firebase-admin');
const { makePairing } = require('../firebase/functions/pairing');
const { Denied } = require('../src/inbox');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, getDocs, collection } = require('firebase/firestore');
admin.initializeApp({ projectId: 'demo-mohafzaty-pair' });
const db = admin.firestore();
let t = Date.now();
const pairing = makePairing(db, { now: () => t });
const denied = (p, code) => assert.rejects(p, e => e instanceof Denied && e.code === code);

test('pairing on firestore: mint, redeem once, device rights, revoke', async () => {
  await db.doc('orgs/shop1').set({ name: 'محل التجربة', flags: { connect: true } });
  await denied(pairing.create({ orgId: 'shop1', role: 'staff', byUid: 's' }), 'role_cannot_pair');
  const out = await pairing.create({ orgId: 'shop1', role: 'owner', byUid: 'owner1' });
  // stored hashed only
  const snap = await db.collection('pairingCodes').get();
  assert.ok(!JSON.stringify(snap.docs.map(d => d.data())).includes(out.code));

  const bound = await pairing.redeem({ code: out.code, uid: 'phone1', label: 'هاتف المحل' });
  assert.equal(bound.orgId, 'shop1'); assert.equal(bound.orgName, 'محل التجربة');
  await denied(pairing.redeem({ code: out.code, uid: 'phone2' }), 'code_used');
  assert.equal((await pairing.deviceStatus({ orgId: 'shop1', deviceId: 'phone1' })).bound, true);
  assert.equal((await db.doc('orgs/shop1/members/phone1').get()).data().role, 'device');

  // The device account can read nothing but its own membership record.
  await db.doc('orgs/shop1/items/x').set({ expiresAt: new Date(t + 86400000), summary: {} });
  const env = await initializeTestEnvironment({ projectId: 'demo-mohafzaty-pair',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../firebase/firestore.rules'), 'utf8') } });
  const dev = env.authenticatedContext('phone1').firestore();
  await assertFails(getDoc(doc(dev, 'orgs/shop1/items/x')));
  await assertFails(getDoc(doc(dev, 'orgs/shop1')));
  await assertFails(getDocs(collection(dev, 'orgs/shop1/members')));
  await assertFails(getDoc(doc(dev, 'pairingCodes/anything')));
  await assertSucceeds(getDoc(doc(dev, 'orgs/shop1/members/phone1')));
  await env.cleanup();

  // Revoke removes membership and pointer.
  const list = await pairing.listDevices({ orgId: 'shop1', role: 'reviewer' });
  assert.equal(list.length, 1);
  await pairing.revoke({ orgId: 'shop1', role: 'owner', byUid: 'owner1', deviceId: 'phone1' });
  const st = await pairing.deviceStatus({ orgId: 'shop1', deviceId: 'phone1' });
  assert.equal(st.bound, false); assert.equal(st.reason, 'revoked');
  assert.equal((await db.doc('orgs/shop1/members/phone1').get()).exists, false);
  assert.equal((await db.doc('users/phone1').get()).exists, false);
});

test('pairing on firestore: expiry and rate limit', async () => {
  const out = await pairing.create({ orgId: 'shop1', role: 'owner', byUid: 'owner1' });
  t += 10 * 60 * 1000 + 1;
  await denied(pairing.redeem({ code: out.code, uid: 'phone3' }), 'code_expired');
  for (let i = 0; i < 10; i++) await denied(pairing.redeem({ code: 'ZZZZZZZZZZZZZZZZZZZZ', uid: 'phone4' }), 'unknown_code');
  await denied(pairing.redeem({ code: 'ZZZZZZZZZZZZZZZZZZZZ', uid: 'phone4' }), 'too_many_attempts');
});
