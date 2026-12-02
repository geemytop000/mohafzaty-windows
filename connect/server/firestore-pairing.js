'use strict';
const { Denied } = require('../src/inbox');
const { hashCode, newCode, TTL_MS } = require('../src/pairing');

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const validId = value => typeof value === 'string' && ID.test(value);
const canPair = role => ['owner', 'reviewer'].includes(role);

function mappingRef(db, walletUid, ledgerId) {
  if (!validId(walletUid) || !validId(ledgerId)) throw new Denied('pairing_not_allowed');
  return db.doc(`walletPairingScopes/${walletUid}/ledgers/${ledgerId}`);
}

// Server-only storage. The membership collection is populated from verified mappings.
function firestorePairing(db, now = Date.now) {
  async function authorizedShop(tx, scope, expectedOrgId = scope?.orgId) {
    if (!scope || scope.revoked || !validId(expectedOrgId) || scope.orgId !== expectedOrgId ||
        !canPair(scope.role) || !validId(scope.connectUid)) {
      throw new Denied('pairing_not_allowed');
    }
    const shop = db.doc(`orgs/${expectedOrgId}`);
    const [orgDoc, memberDoc] = await tx.getAll(shop, shop.collection('members').doc(scope.connectUid));
    const member = memberDoc.data();
    if (orgDoc.data()?.flags?.connect !== true || !member || member.revoked || !canPair(member.role)) {
      throw new Denied('pairing_not_allowed');
    }
    return shop;
  }

  return {
    async findMembership(walletUid, ledgerId) {
      return (await mappingRef(db, walletUid, ledgerId).get()).data();
    },
    async issue({ walletUid, ledgerId, orgId }) {
      const ref = mappingRef(db, walletUid, ledgerId);
      const code = newCode();
      const codeHash = hashCode(code);
      return db.runTransaction(async tx => {
        const scope = (await tx.get(ref)).data();
        const shop = await authorizedShop(tx, scope, orgId);
        const createdAt = now();
        const expiresAt = createdAt + TTL_MS;
        tx.create(shop.collection('scopedPairings').doc(codeHash), {
          createdBy: scope.connectUid, createdAt: new Date(createdAt), expiresAt: new Date(expiresAt), usedBy: null
        });
        tx.update(ref, { activePairingHash: codeHash });
        return { code, expiresAt };
      });
    },
    async redeem({ walletUid, ledgerId, orgId, code, deviceUid }) {
      if (!validId(orgId) || !validId(deviceUid) || !/^[0-9a-f]{32}$/.test(code)) {
        throw new Denied('pairing_not_allowed');
      }
      const ref = mappingRef(db, walletUid, ledgerId);
      const codeHash = hashCode(code);
      return db.runTransaction(async tx => {
        const scope = (await tx.get(ref)).data();
        const shop = await authorizedShop(tx, scope, orgId);
        if (scope.activePairingHash !== codeHash) throw new Denied('pairing_not_allowed');
        const pairing = shop.collection('scopedPairings').doc(codeHash);
        const member = shop.collection('members').doc(deviceUid);
        const binding = db.doc(`walletPairingDevices/${deviceUid}`);
        const [codeDoc, existing, bound] = await tx.getAll(pairing, member, binding);
        const record = codeDoc.data();
        if (!record || record.revokedAt) throw new Denied('pairing_not_allowed');
        if (record.usedBy != null) throw new Denied('code_used');
        const linked = bound.data();
        if (linked && (linked.orgId !== orgId || linked.revoked !== true)) throw new Denied('device_already_bound');
        if (existing.exists && (existing.data().role !== 'device' || existing.data().revoked !== true)) {
          throw new Denied('device_already_bound');
        }
        const pairedAt = now();
        if (!(record.expiresAt?.toMillis() > pairedAt)) throw new Denied('code_expired');
        tx.update(pairing, { usedBy: deviceUid });
        tx.set(member, { role: 'device', pairingId: codeHash, joinedAt: new Date(pairedAt), label: 'هاتف' });
        tx.set(binding, { orgId, revoked: false });
        return { pairedAt };
      });
    }
  };
}

module.exports = { firestorePairing, mappingRef, validId, canPair };
