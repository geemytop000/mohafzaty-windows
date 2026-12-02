'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { firestorePairing } = require('../server/firestore-pairing');
const { hashCode } = require('../src/pairing');

test('Firestore commits one redemption and rechecks the ledger membership', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST
}, async () => {
  const { initializeApp, deleteApp } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const app = initializeApp({ projectId: 'demo-mohafzaty' }, 'atomic-pairing-fixture');
  const db = getFirestore(app);
  const shopId = 'transaction-test-shop';
  const scope = db.doc('walletPairingScopes/owner-fixture/ledgers/ledger-one');
  const shop = db.doc('orgs/' + shopId);
  const authorized = shop.collection('members').doc('connect-owner');
  const otherLedger = db.doc('walletPairingScopes/owner-fixture/ledgers/ledger-two');
  const device = uid => shop.collection('members').doc(uid);
  const now = Date.now();
  try {
    await shop.set({ flags: { connect: true } });
    await authorized.set({ role: 'owner' });
    await scope.set({ orgId: shopId, role: 'owner', connectUid: 'connect-owner' });
    await otherLedger.set({ orgId: shopId, role: 'owner', connectUid: 'connect-owner' });
    const store = firestorePairing(db, () => now);
    const issue = () => store.issue({ walletUid: 'owner-fixture', ledgerId: 'ledger-one', orgId: shopId });
    const previous = await issue();
    const { code, expiresAt } = await issue();
    assert.equal(expiresAt - now, 600000);
    const pairing = shop.collection('scopedPairings').doc(hashCode(code));
    assert.equal((await shop.collection('pairings').doc(hashCode(code)).get()).exists, false);
    assert.equal(Object.values((await pairing.get()).data()).includes(code), false);
    await assert.rejects(store.redeem({
      walletUid: 'owner-fixture', ledgerId: 'ledger-one', orgId: shopId,
      code: previous.code, deviceUid: 'phone-one'
    }), /pairing_not_allowed/);
    await assert.rejects(store.redeem({
      walletUid: 'owner-fixture', ledgerId: 'ledger-two', orgId: shopId,
      code, deviceUid: 'phone-one'
    }), /pairing_not_allowed/);
    const redeem = (deviceUid, orgId = shopId) => store.redeem({
      walletUid: 'owner-fixture', ledgerId: 'ledger-one', orgId, code, deviceUid
    });

    assert.equal((await store.findMembership('owner-fixture', 'ledger-one')).orgId, shopId);
    await assert.rejects(redeem('phone-one', 'other-shop'), /pairing_not_allowed/);
    await authorized.update({ revoked: true });
    await assert.rejects(issue(), /pairing_not_allowed/);
    await assert.rejects(redeem('phone-one'), /pairing_not_allowed/);
    assert.equal((await pairing.get()).data().usedBy, null);
    assert.equal((await device('phone-one').get()).exists, false);
    await authorized.update({ revoked: false });

    const outcomes = await Promise.allSettled([redeem('phone-one'), redeem('phone-two')]);
    assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
    assert.match(outcomes.find(result => result.status === 'rejected').reason.message, /code_used/);
    const winner = outcomes[0].status === 'fulfilled' ? 'phone-one' : 'phone-two';
    assert.equal((await pairing.get()).data().usedBy, winner);
    assert.equal((await device(winner).get()).data().role, 'device');
    assert.equal((await device(winner === 'phone-one' ? 'phone-two' : 'phone-one').get()).exists, false);
  } finally {
    await db.recursiveDelete(shop);
    await scope.delete();
    await otherLedger.delete();
    await deleteApp(app);
  }
});
