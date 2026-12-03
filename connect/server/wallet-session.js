'use strict';

const { createHash } = require('node:crypto');

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ROLES = new Set(['owner', 'reviewer']);

function createWalletSession({ walletAuth, connectAuth, db, pilotScope }) {
  function isPilotMatch(walletUid, ledgerId, orgId) {
    return !pilotScope || (walletUid === pilotScope.walletUid && ledgerId === pilotScope.ledgerId &&
      (orgId === undefined || orgId === pilotScope.orgId));
  }

  async function scopeFor(walletUid, ledgerId) {
    if (typeof ledgerId !== 'string' || !ID.test(ledgerId)) return null;
    if (!ID.test(walletUid) || !isPilotMatch(walletUid, ledgerId)) return null;
    const scope = (await db.doc(`walletPairingScopes/${walletUid}/ledgers/${ledgerId}`).get()).data();
    if (!scope || scope.revoked || !ID.test(scope.orgId || '') ||
        !ID.test(scope.connectUid || '') || !ROLES.has(scope.role) ||
        !isPilotMatch(walletUid, ledgerId, scope.orgId)) return null;
    const org = db.doc(`orgs/${scope.orgId}`);
    const [shop, membership] = await db.getAll(org, org.collection('members').doc(scope.connectUid));
    const member = membership.data();
    if (shop.data()?.flags?.connect !== true || !member || member.revoked || !ROLES.has(member.role)) return null;
    return scope;
  }

  async function walletSession(idToken, ledgerId) {
    const {uid: walletUid} = await walletAuth.verifyIdToken(idToken, true);
    const scope = await scopeFor(walletUid, ledgerId);
    if (!scope) return null;
    const uid = 'wallet-inbox-' + createHash('sha256').update(JSON.stringify([walletUid, ledgerId])).digest('hex');
    const customToken = await connectAuth.createCustomToken(uid, { walletInbox: true, walletUid, ledgerId });
    return { customToken, orgId: scope.orgId };
  }

  const challengePattern = /^[a-f0-9]{64}$/;
  const handoff = challenge => db.doc(`walletCaptureGrants/${challenge}`);
  walletSession.approveCapture = async (idToken, ledgerId, challenge) => {
    if (!challengePattern.test(challenge)) return false;
    const {uid: walletUid} = await walletAuth.verifyIdToken(idToken, true);
    const scope = await scopeFor(walletUid, ledgerId);
    if (!scope) return false;
    await handoff(challenge).create({ walletUid, ledgerId, orgId: scope.orgId, expiresAt: new Date(Date.now() + 120000) });
    return true;
  };
  walletSession.redeemCapture = async verifier => {
    if (!challengePattern.test(verifier)) return null;
    const challenge = createHash('sha256').update(verifier).digest('hex');
    const ref = handoff(challenge);
    const grant = await db.runTransaction(async tx => {
      const data = (await tx.get(ref)).data();
      if (!data || data.used || data.expiresAt.toMillis() <= Date.now() ||
          !isPilotMatch(data.walletUid, data.ledgerId, data.orgId ?? '')) return null;
      tx.update(ref, { used: true });
      return data;
    });
    if (!grant) return null;
    const scope = await scopeFor(grant.walletUid, grant.ledgerId);
    if (!scope || scope.orgId !== grant.orgId) return null;
    const uid = 'wallet-capture-' + challenge;
    const customToken = await connectAuth.createCustomToken(uid, {
      walletCapture: true, walletUid: grant.walletUid, ledgerId: grant.ledgerId, captureOrg: grant.orgId
    });
    return { customToken, orgId: grant.orgId };
  };
  return walletSession;
}

module.exports = { createWalletSession };
