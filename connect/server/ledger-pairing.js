'use strict';

// Both Auth instances must be configured server-side for their respective Firebase projects.
function createLedgerPairing({ walletAuth, deviceAuth, projectId, findMembership, redeem, issue, issueScanCode, request, status }) {
  async function verify(auth, authorization) {
    const match = /^Bearer ([^\s]+)$/.exec(typeof authorization === 'string' ? authorization : '');
    if (!match) return null;
    try {
      return await auth.verifyIdToken(match[1], true);
    } catch (error) {
      if (['auth/argument-error', 'auth/invalid-argument', 'auth/invalid-id-token',
        'auth/id-token-expired', 'auth/id-token-revoked', 'auth/user-disabled',
        'auth/user-not-found'].includes(error.code)) return null;
      throw error;
    }
  }

  return {
    projectId,
    findMembership,
    redeem,
    issue,
    issueScanCode,
    request,
    status,
    verifyWallet: authorization => verify(walletAuth, authorization),
    verifyDevice: authorization => verify(deviceAuth, authorization)
  };
}

module.exports = { createLedgerPairing };
