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
