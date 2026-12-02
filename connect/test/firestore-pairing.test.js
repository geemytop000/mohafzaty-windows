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
  const code = 'a'.repeat(32);
  const scope = db.doc('walletPairingScopes/owner-fixture/ledgers/ledger-one');
  const shop = db.doc('orgs/' + shopId);
  const authorized = shop.collection('members').doc('connect-owner');
  const pairing = shop.collection('pairings').doc(hashCode(code));
  const device = uid => shop.collection('members').doc(uid);
  const now = Date.now();
  try {
    await shop.set({ flags: { connect: true } });
    await authorized.set({ role: 'owner' });
    await scope.set({ orgId: shopId, role: 'owner', connectUid: 'connect-owner' });
    await pairing.set({ expiresAt: new Date(now + 60000), usedBy: null });
    const store = firestorePairing(db, () => now);
    const redeem = (deviceUid, orgId = shopId) => store.redeem({
      walletUid: 'owner-fixture', ledgerId: 'ledger-one', orgId, code, deviceUid
    });

    assert.equal((await store.findMembership('owner-fixture', 'ledger-one')).orgId, shopId);
    await assert.rejects(redeem('phone-one', 'other-shop'), /pairing_not_allowed/);
    await authorized.update({ revoked: true });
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
    await deleteApp(app);
  }
});
