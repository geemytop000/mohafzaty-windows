'use strict';

const { createHash } = require('node:crypto');

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ROLES = new Set(['owner', 'reviewer']);

function createWalletSession({ walletAuth, connectAuth, db }) {
  return async function walletSession(idToken, ledgerId) {
    if (typeof ledgerId !== 'string' || !ID.test(ledgerId)) return null;
    const identity = await walletAuth.verifyIdToken(idToken, true);
    const walletUid = identity.uid;
    if (!ID.test(walletUid)) return null;
    const scope = (await db.doc(`walletPairingScopes/${walletUid}/ledgers/${ledgerId}`).get()).data();
    if (!scope || scope.revoked || !ID.test(scope.orgId || '') ||
        !ID.test(scope.connectUid || '') || !ROLES.has(scope.role)) return null;
    const org = db.doc(`orgs/${scope.orgId}`);
    const [shop, membership] = await db.getAll(org, org.collection('members').doc(scope.connectUid));
    const member = membership.data();
    if (shop.data()?.flags?.connect !== true || !member || member.revoked || !ROLES.has(member.role)) return null;
    const uid = 'wallet-inbox-' + createHash('sha256').update(JSON.stringify([walletUid, ledgerId])).digest('hex');
    const customToken = await connectAuth.createCustomToken(uid, { walletInbox: true, walletUid, ledgerId });
    return { customToken, orgId: scope.orgId };
  };
}

module.exports = { createWalletSession };
