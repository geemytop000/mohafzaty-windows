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
  // Pilot only: one small status document per wallet and ledger. No phone numbers, notification
  // payloads, account identifiers in the response, or write access for browser/inbox sessions.
  const statusDoc = (uid, ledger) => db.doc(`walletPairingScopes/${uid}/ledgers/${ledger}/captureStatus/latest`);
  const ms = stamp => typeof stamp?.toMillis === 'function' ? stamp.toMillis() : 0;
  walletSession.readCaptureStatus = async (idToken, ledger) => {
    if (!pilotScope) return null;
    const {uid} = await walletAuth.verifyIdToken(idToken, true);
    const scope = await scopeFor(uid, ledger);
    if (!scope) return null;
    const status = (await statusDoc(uid, ledger).get()).data();
    const serverNow = Date.now();
    if (!status || status.orgId !== scope.orgId || status.connectUid !== scope.connectUid) return {serverNow};
    return {serverNow, lastContact: ms(status.at), label: status.label};
  };

  walletSession.reportCaptureStatus = async (idToken, label) => {
    if (!pilotScope) return false;
    // The capture issuer has no Auth user-administration grant. Validate the signed, nonexpired
    // Connect token, then check the consumed device grant and current membership/scope explicitly.
    const device = await connectAuth.verifyIdToken(idToken);
    const challenge = /^wallet-capture-([a-f0-9]{64})$/.exec(device.uid || '')?.[1];
    if (!challenge || device.walletCapture !== true || device.walletInbox === true ||
        !isPilotMatch(device.walletUid, device.ledgerId, device.captureOrg)) return false;
    const {walletUid, ledgerId, captureOrg} = device;
    const scope = await scopeFor(walletUid, ledgerId);
    if (!scope || scope.orgId !== captureOrg) return false;
    const grant = (await handoff(challenge).get()).data();
    if (grant?.used !== true || grant.walletUid !== walletUid || grant.ledgerId !== ledgerId || grant.orgId !== captureOrg) return false;

    // Android sends the manufacturer and model, not a user-edited device name.
    const clean = (typeof label === 'string' ? label : '').replace(/[^A-Za-z0-9 ._()+-]/g, '').replace(/ +/g, ' ').trim().slice(0, 64);
    const ref = statusDoc(walletUid, ledgerId);
    await db.runTransaction(async tx => {
      const old = (await tx.get(ref)).data();
      const now = Date.now();
      if (old?.orgId === captureOrg && old.connectUid === scope.connectUid && now - ms(old.at) < 2 * 60 * 1000) return;
      tx.set(ref, {orgId: captureOrg, connectUid: scope.connectUid, label: clean || 'Android', at: new Date(now)});
    });
    return true;
  };

  return walletSession;
}

module.exports = { createWalletSession };
