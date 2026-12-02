'use strict';
const { Denied } = require('../src/inbox');
const { hashCode } = require('../src/pairing');

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const validId = value => typeof value === 'string' && ID.test(value);
const canPair = role => ['owner', 'reviewer'].includes(role);

// Server-only storage. The membership collection is populated from verified mappings.
function firestorePairing(db, now = Date.now) {
  function mappingRef(walletUid, ledgerId) {
    if (!validId(walletUid) || !validId(ledgerId)) throw new Denied('pairing_not_allowed');
    return db.doc(`walletPairingScopes/${walletUid}/ledgers/${ledgerId}`);
  }

  return {
    async findMembership(walletUid, ledgerId) {
      return (await mappingRef(walletUid, ledgerId).get()).data();
    },
    async redeem({ walletUid, ledgerId, orgId, code, deviceUid }) {
      if (!validId(orgId) || !validId(deviceUid) || !/^[0-9a-f]{32}$/.test(code)) {
        throw new Denied('pairing_not_allowed');
      }
      const shop = db.doc(`orgs/${orgId}`);
      const codeHash = hashCode(code);
      const pairing = shop.collection('pairings').doc(codeHash);
      const member = shop.collection('members').doc(deviceUid);
      return db.runTransaction(async tx => {
        const scope = (await tx.get(mappingRef(walletUid, ledgerId))).data();
        if (!scope || scope.revoked || scope.orgId !== orgId || !canPair(scope.role) ||
            !validId(scope.connectUid)) {
          throw new Denied('pairing_not_allowed');
        }
        const [orgDoc, authorized, codeDoc, existing] = await tx.getAll(
          shop, shop.collection('members').doc(scope.connectUid), pairing, member
        );
        const actor = authorized.data();
        if (!orgDoc.data()?.flags?.connect || !actor || actor.revoked || !canPair(actor.role)) {
          throw new Denied('pairing_not_allowed');
        }
        const record = codeDoc.data();
        if (!record || record.revokedAt) throw new Denied('pairing_not_allowed');
        if (record.usedBy != null || existing.exists) throw new Denied('code_used');
        const pairedAt = now();
        if (!(record.expiresAt?.toMillis() > pairedAt)) throw new Denied('code_expired');
        tx.update(pairing, { usedBy: deviceUid });
        tx.create(member, { role: 'device', pairingId: codeHash, joinedAt: new Date(pairedAt), label: 'هاتف' });
        return { pairedAt };
      });
    }
  };
}

module.exports = { firestorePairing };
