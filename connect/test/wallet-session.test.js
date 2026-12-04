'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWalletSession } = require('../server/wallet-session');

test('wallet session uses the verified UID and checks the live ledger and shop membership', async () => {
  let scope = { orgId: 'shop', connectUid: 'existing', role: 'owner' };
  let member = { role: 'owner' };
  let enabled = true;
  const walletSession = createWalletSession({
    walletAuth: { async verifyIdToken(token, checkRevoked) {
      assert.equal(checkRevoked, true);
      if (token !== 'wallet-token') throw new Error('invalid');
      return { uid: 'wallet-user' };
    } },
    connectAuth: { async createCustomToken(uid, claims) {
      assert.match(uid, /^wallet-inbox-[a-f0-9]{64}$/);
      assert.deepEqual(claims, { walletInbox: true, walletUid: 'wallet-user', ledgerId: 'main' });
      return 'custom-token';
    } },
    db: {
      doc(path) {
        if (path === 'orgs/shop') return { collection: () => ({ doc: uid => uid }) };
        assert.equal(path, 'walletPairingScopes/wallet-user/ledgers/main');
        return { get: async () => ({ data: () => scope }) };
      },
      async getAll(org, uid) {
        assert.equal(uid, 'existing');
        return [{ data: () => ({ flags: { connect: enabled } }) }, { data: () => member }];
      }
    }
  });
  assert.deepEqual(await walletSession('wallet-token', 'main'), { customToken: 'custom-token', orgId: 'shop' });
  await assert.rejects(walletSession('foreign-token', 'main'));
  assert.equal(await walletSession('wallet-token', '../main'), null);
  enabled = false;
  assert.equal(await walletSession('wallet-token', 'main'), null);
  enabled = true;
  member = { role: 'owner', revoked: true };
  assert.equal(await walletSession('wallet-token', 'main'), null);
  scope = undefined;
  assert.equal(await walletSession('wallet-token', 'main'), null);
});

test('capture approval exchanges only the matching verifier once for a capture-only session', async () => {
  const { createHash } = require('node:crypto');
  const verifier = '0b'.repeat(32);
  const challenge = createHash('sha256').update(verifier).digest('hex');
  let grant;
  const ref = {
    async create(data) { assert.equal(grant, undefined); grant = data; },
    async get() { return { data: () => grant && {...grant, expiresAt: {toMillis: () => grant.expiresAt.getTime()} } }; }
  };
  const session = createWalletSession({
    walletAuth: {async verifyIdToken() { return {uid: 'wallet-owner'}; }},
    connectAuth: {async createCustomToken(uid, claims) {
      assert.equal(uid, 'wallet-capture-' + challenge);
      assert.deepEqual(claims, {walletCapture: true, walletUid: 'wallet-owner', ledgerId: 'main', captureOrg: 'demo'});
      return 'capture-token';
    }},
    db: {
      doc(path) {
        if (path.startsWith('walletCaptureGrants/')) return path.endsWith('/' + challenge) ? ref : {get: async () => ({data: () => null})};
        if (path === 'orgs/demo') return {collection: () => ({doc: () => ({})})};
        return {get: async () => ({data: () => ({orgId: 'demo', role: 'owner', connectUid: 'owner'})})};
      },
      async getAll() {
        return [{data: () => ({flags: {connect: true}})}, {data: () => ({role: 'owner'})}];
      },
      async runTransaction(run) {
        return run({get: doc => doc.get(), update: (doc, fields) => Object.assign(grant, fields)});
      }
    }
  });
  assert.equal(await session.redeemCapture(verifier), null);
  assert.equal(await session.approveCapture('wallet-token', 'main', challenge), true);
  assert.equal(await session.redeemCapture(challenge), null);
  assert.deepEqual(await session.redeemCapture(verifier), {customToken: 'capture-token', orgId: 'demo'});
  assert.equal(await session.redeemCapture(verifier), null);
});
