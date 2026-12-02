'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { createLedgerPairing } = require('../server/ledger-pairing');
const { firestorePairing } = require('../server/firestore-pairing');
const { pairingMembership } = require('../server/pairing-membership');
const { hashCode } = require('../src/pairing');

test('Firestore commits one redemption and rechecks the ledger membership', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST
}, async () => {
  const { initializeApp, deleteApp } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const app = initializeApp({ projectId: 'demo-mohafzaty' }, 'atomic-pairing-fixture');
  const wallet = initializeApp({ projectId: 'demo-mohafzaty-wallet' }, 'wallet-membership-fixture');
  const db = getFirestore(app);
  const walletDb = getFirestore(wallet);
  const membership = pairingMembership({ walletDb, connectDb: db });
  const ledger = name => walletDb.doc('users/owner-fixture/ledger/' + name + '_meta');
  const shopId = 'transaction-test-shop';
  const scope = db.doc('walletPairingScopes/owner-fixture/ledgers/ledger-one');
  const shop = db.doc('orgs/' + shopId);
  const authorized = shop.collection('members').doc('connect-owner');
  const otherLedger = db.doc('walletPairingScopes/owner-fixture/ledgers/ledger-two');
  const device = uid => shop.collection('members').doc(uid);
  const now = Date.now();
  const store = firestorePairing(db, () => now);
  const { server } = createApp({
    members: {},
    tokens: new Map(),
    orgs: [shopId],
    ledgerPairing: createLedgerPairing({
      ...store,
      projectId: 'demo-mohafzaty',
      walletAuth: {
        async verifyIdToken(token) {
          assert.equal(token, 'owner-fixture-token');
          return { uid: 'owner-fixture' };
        }
      },
      deviceAuth: {
        async verifyIdToken(token) {
          assert.ok(['phone-one', 'phone-two'].includes(token));
          return { uid: token };
        }
      }
    })
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (route, body, deviceToken) => fetch(base + route, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer owner-fixture-token',
      ...(deviceToken && { 'x-connect-device-authorization': 'Bearer ' + deviceToken })
    },
    body: JSON.stringify(body)
  });
  try {
    await shop.set({ flags: { connect: true } });
    await authorized.set({ role: 'owner' });
    const assignment = { walletUid: 'owner-fixture', ledgerId: 'ledger-one', orgId: shopId, connectUid: 'connect-owner' };
    await assert.rejects(membership.grant(assignment), /pairing_not_allowed/);
    await ledger('ledger-one').set({ n: 1 });
    await ledger('ledger-two').set({ n: 1 });
    await assert.rejects(membership.grant({ ...assignment, connectUid: 'unknown-member' }), /pairing_not_allowed/);
    await membership.grant(assignment);
    await membership.grant({ ...assignment, ledgerId: 'ledger-two' });
    const issue = () => post('/api/pairing', { ledgerId: 'ledger-one', orgId: 'ignored-client-shop' });
    const firstResponse = await issue();
    assert.equal(firstResponse.status, 200);
    const previous = await firstResponse.json();
    await membership.revoke(assignment);
    assert.equal((await scope.get()).data().activePairingHash, null);
    assert.equal((await issue()).status, 403);
    await membership.grant(assignment);
    const issuedResponse = await issue();
    assert.equal(issuedResponse.status, 200);
    const { code, expiresAt, payload } = await issuedResponse.json();
    assert.equal(JSON.parse(payload).org, shopId);
    assert.equal(expiresAt - now, 600000);
    const pairing = shop.collection('scopedPairings').doc(hashCode(code));
    await membership.grant(assignment);
    assert.equal((await scope.get()).data().activePairingHash, hashCode(code));
    assert.equal((await shop.collection('pairings').doc(hashCode(code)).get()).exists, false);
    assert.equal(Object.values((await pairing.get()).data()).includes(code), false);
    const redeem = (deviceUid, ledgerId = 'ledger-one', qr = payload) => post('/api/pair/redeem',{
      ledgerId, qr, deviceId: 'ignored-client-phone'
    }, deviceUid);
    assert.equal((await redeem('phone-one', 'ledger-one', previous.payload)).status, 403);
    assert.equal((await redeem('phone-one', 'ledger-two')).status, 403);
    const otherShopQr = JSON.stringify({ ...JSON.parse(payload), org: 'other-shop' });
    assert.equal((await redeem('phone-one', 'ledger-one', otherShopQr)).status, 403);

    assert.equal((await store.findMembership('owner-fixture', 'ledger-one')).orgId, shopId);
    await authorized.update({ revoked: true });
    assert.equal((await issue()).status, 403);
    assert.equal((await redeem('phone-one')).status, 403);
    assert.equal((await pairing.get()).data().usedBy, null);
    assert.equal((await device('phone-one').get()).exists, false);
    await authorized.update({ revoked: false });

    const [first, second] = await Promise.all([redeem('phone-one'), redeem('phone-two')]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    const winner = first.status === 200 ? 'phone-one' : 'phone-two';
    const receipt = await (first.status === 200 ? first : second).json();
    assert.deepEqual(receipt, { paired: true, pairedAt: now });
    assert.equal((await pairing.get()).data().usedBy, winner);
    assert.equal((await device(winner).get()).data().role, 'device');
    assert.equal((await device(winner === 'phone-one' ? 'phone-two' : 'phone-one').get()).exists, false);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await db.recursiveDelete(shop);
    await scope.delete();
    await otherLedger.delete();
    await ledger('ledger-one').delete();
    await ledger('ledger-two').delete();
    await deleteApp(app);
    await deleteApp(wallet);
  }
});
