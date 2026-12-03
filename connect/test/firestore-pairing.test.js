'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { createLedgerPairing } = require('../server/ledger-pairing');
const { firestorePairing } = require('../server/firestore-pairing');
const { pairingMembership } = require('../server/pairing-membership');
const { hashCode } = require('../src/pairing');

const localAuth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const useAuthEmulator = Boolean(localAuth);
test(useAuthEmulator
  ? 'Auth and Firestore emulators verify tokens and commit one redemption'
  : 'Firestore commits one redemption and rechecks the ledger membership', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST
}, async () => {
  const { initializeApp, deleteApp } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const app = initializeApp({ projectId: 'demo-mohafzaty' }, 'atomic-pairing-fixture');
  const wallet = initializeApp({ projectId: 'demo-mohafzaty-wallet' }, 'wallet-membership-fixture');
  const db = getFirestore(app);
  const walletDb = getFirestore(wallet);
  const { getAuth } = require('firebase-admin/auth');
  const auth = getAuth(app);
  const walletAuth = getAuth(wallet);
  async function fixtureToken(projectId, uid) {
    if (!useAuthEmulator) return uid;
    assert.match(localAuth, /^(127\.0\.0\.1|localhost):[0-9]+$/);
    const result = await fetch('http://' + localAuth + '/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fixture', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
      body: JSON.stringify({ targetProjectId: projectId, token: JSON.stringify({ uid }), returnSecureToken: true })
    });
    assert.equal(result.status, 200, await result.clone().text().then(text =>
      result.ok ? '' : JSON.parse(text).error?.message));
    const { idToken } = await result.json();
    assert.ok(idToken);
    return idToken;
  }
  const [walletToken, firstPhoneToken, secondPhoneToken] = await Promise.all([
    fixtureToken('demo-mohafzaty-wallet', 'owner-fixture'),
    fixtureToken('demo-mohafzaty', 'phone-one'),
    fixtureToken('demo-mohafzaty', 'phone-two')
  ]);
  const membership = pairingMembership({ walletDb, connectDb: db });
  const ledger = name => walletDb.doc('users/owner-fixture/ledger/' + name + '_meta');
  const shopId = 'transaction-test-shop';
  const scope = db.doc('walletPairingScopes/owner-fixture/ledgers/ledger-one');
  const shop = db.doc('orgs/' + shopId);
  const secondShopId = 'transaction-other-shop';
  const otherShop = db.doc('orgs/' + secondShopId);
  const thirdScope = db.doc('walletPairingScopes/owner-fixture/ledgers/ledger-three');
  const authorized = shop.collection('members').doc('connect-owner');
  const otherLedger = db.doc('walletPairingScopes/owner-fixture/ledgers/ledger-two');
  const device = uid => shop.collection('members').doc(uid);
  let now = Date.now();
  const pairingRequests = [];
  const store = firestorePairing(db, () => now);
  const { server } = createApp({
    members: {},
    tokens: new Map(),
    orgs: [shopId, secondShopId],
    ledgerPairing: createLedgerPairing({
      ...store,
      projectId: 'demo-mohafzaty',
      walletAuth: useAuthEmulator ? walletAuth : {
        async verifyIdToken(token) {
          assert.equal(token, 'owner-fixture');
          return { uid: 'owner-fixture' };
        }
      },
      deviceAuth: useAuthEmulator ? auth : {
        async verifyIdToken(token) {
          assert.ok(['phone-one', 'phone-two'].includes(token));
          return { uid: token };
        }
      }
    })
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (route, body, deviceToken, userToken = walletToken) => fetch(base + route, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + userToken,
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
    await ledger('ledger-three').set({ n: 1 });
    await otherShop.set({ flags: { connect: true } });
    await otherShop.collection('members').doc('connect-owner').set({ role: 'owner' });
    await assert.rejects(membership.grant({ ...assignment, connectUid: 'unknown-member' }), /pairing_not_allowed/);
    await membership.grant(assignment);
    await membership.grant({ ...assignment, ledgerId: 'ledger-two' });
    await membership.grant({ ...assignment, ledgerId: 'ledger-three', orgId: secondShopId });
    const scan = () => post('/api/pair/scan-code', { ledgerId: 'ledger-one', orgId: secondShopId });
    const firstScan = await scan();
    assert.equal(firstScan.status, 200);
    const oldScan = await firstScan.json();
    assert.equal(JSON.parse(oldScan.payload).org, shopId);
    assert.equal(oldScan.expiresAt - now, 120000);
    const oldScanDoc = shop.collection('pairings').doc(hashCode(oldScan.code));
    assert.equal(Object.values((await oldScanDoc.get()).data()).includes(oldScan.code), false);
    const nextScan = await scan();
    assert.equal(nextScan.status, 200);
    assert.equal((await oldScanDoc.get()).data().expiresAt.toMillis(), now);
    await authorized.update({ role: 'reviewer' });
    assert.equal((await scan()).status, 403);
    await authorized.update({ role: 'owner' });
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
    }, deviceUid === 'phone-one' ? firstPhoneToken : secondPhoneToken);
    assert.equal((await redeem('phone-one', 'ledger-one', previous.payload)).status, 403);
    assert.equal((await redeem('phone-one', 'ledger-two')).status, 403);
    if (useAuthEmulator) {
      assert.equal((await post('/api/pairing', { ledgerId: 'ledger-one' }, null, firstPhoneToken)).status, 401);
      assert.equal((await post('/api/pair/redeem', { ledgerId: 'ledger-one', qr: payload }, walletToken)).status, 401);
    }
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
    const otherIssue = await post('/api/pairing', { ledgerId: 'ledger-three' });
    assert.equal(otherIssue.status, 200);
    const otherCode = await otherIssue.json();
    assert.equal((await redeem(winner, 'ledger-three', otherCode.payload)).status, 409);
    await assert.rejects(membership.revokeDevice({
      orgId: secondShopId, deviceUid: winner, connectUid: 'connect-owner'
    }), /pairing_not_allowed/);
    await membership.revokeDevice({ orgId: shopId, deviceUid: winner, connectUid: 'connect-owner' });
    assert.equal((await device(winner).get()).data().revoked, true);
    assert.equal((await redeem(winner, 'ledger-three', otherCode.payload)).status, 409);
    assert.equal((await otherShop.collection('scopedPairings').doc(hashCode(otherCode.code)).get()).data().usedBy, null);
    const replacement = await issue();
    assert.equal(replacement.status, 200);
    const replacementQr = (await replacement.json()).payload;
    const [winningToken, losingToken] = winner === 'phone-one'
      ? [firstPhoneToken, secondPhoneToken] : [secondPhoneToken, firstPhoneToken];
    const request = async () => {
      const response = await post('/api/pair/request', { qr: replacementQr }, null, winningToken);
      assert.equal(response.status, 201);
      const data = await response.json();
      pairingRequests.push(db.doc('walletPairingRequests/' + hashCode(data.requestId)));
      return data;
    };
    const stale = await request();
    now += 120001;
    const pending = await request();
    const confirmation = requestId => ({ ledgerId: 'ledger-one', qr: replacementQr, requestId });
    assert.equal((await post('/api/pair/confirm', confirmation(stale.requestId))).status, 410);
    const status = token => post('/api/pair/request-status', { requestId: pending.requestId }, null, token);
    assert.equal((await status(losingToken)).status, 403);
    const before = await status(winningToken);
    assert.deepEqual(await before.json(), { paired: false });
    assert.equal((await post('/api/pair/confirm', { ...confirmation(pending.requestId), ledgerId: 'ledger-two' })).status, 403);
    assert.equal((await post('/api/pair/confirm', confirmation(pending.requestId))).status, 200);
    assert.equal((await post('/api/pair/confirm', confirmation(pending.requestId))).status, 409);
    const after = await status(winningToken);
    assert.deepEqual(await after.json(), { paired: true, pairedAt: now });
    assert.equal((await device(winner).get()).data().revoked, undefined);

  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await Promise.all(pairingRequests.map(ref => ref.delete()));
    await db.recursiveDelete(shop);
    await db.recursiveDelete(otherShop);
    await db.doc('walletPairingDevices/phone-one').delete();
    await db.doc('walletPairingDevices/phone-two').delete();
    await thirdScope.delete();
    await scope.delete();
    await otherLedger.delete();
    await ledger('ledger-one').delete();
    await ledger('ledger-two').delete();
    await ledger('ledger-three').delete();
    await deleteApp(app);
    await deleteApp(wallet);
  }
});
