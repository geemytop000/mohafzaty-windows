'use strict';
const { Denied } = require('../src/inbox');
const { hashCode, newCode, TTL_MS } = require('../src/pairing');

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const validId = value => typeof value === 'string' && ID.test(value);
const CODE = /^[0-9a-f]{32}$/;
const CODE_HASH = /^[0-9a-f]{64}$/;
const REQUEST_TTL_MS = 120000;
const canPair = role => ['owner', 'reviewer'].includes(role);

function mappingRef(db, walletUid, ledgerId) {
  if (!validId(walletUid) || !validId(ledgerId)) throw new Denied('pairing_not_allowed');
  return db.doc(`walletPairingScopes/${walletUid}/ledgers/${ledgerId}`);
}

// Server-only storage. The membership collection is populated from verified mappings.
function firestorePairing(db, now = Date.now) {
  async function authorizedShop(tx, scope, expectedOrgId = scope?.orgId, ownerOnly = false) {
    if (!scope || scope.revoked || !validId(expectedOrgId) || scope.orgId !== expectedOrgId ||
        !canPair(scope.role) || !validId(scope.connectUid)) {
      throw new Denied('pairing_not_allowed');
    }
    const shop = db.doc(`orgs/${expectedOrgId}`);
    const [orgDoc, memberDoc] = await tx.getAll(shop, shop.collection('members').doc(scope.connectUid));
    const member = memberDoc.data();
    if (orgDoc.data()?.flags?.connect !== true || !member || member.revoked || !canPair(member.role) || (ownerOnly && (scope.role !== 'owner' || member.role !== 'owner'))) {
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
    // The Android scanner redeems this code through the existing Firestore rules.
    async issueScanCode({ walletUid, ledgerId, orgId }) {
      const ref = mappingRef(db, walletUid, ledgerId);
      const code = newCode();
      const codeHash = hashCode(code);
      return db.runTransaction(async tx => {
        const scope = (await tx.get(ref)).data();
        const shop = await authorizedShop(tx, scope, orgId, true);
        const codes = shop.collection('pairings');
        const previous = CODE_HASH.test(scope.activeScanHash || '') ? await tx.get(codes.doc(scope.activeScanHash)) : null;
        const createdAt = now();
        const expiresAt = createdAt + REQUEST_TTL_MS;
        if (previous?.exists && previous.data().usedBy == null) {
          tx.update(previous.ref, { expiresAt: new Date(createdAt) });
        }
        tx.create(codes.doc(codeHash), {
          walletUid, ledgerId, createdBy: scope.connectUid, createdAt: new Date(createdAt), expiresAt: new Date(expiresAt), usedBy: null
        });
        tx.update(ref, { activeScanHash: codeHash });
        return { code, expiresAt };
      });
    },
    async request({ deviceUid, orgId, code }) {
      if (!validId(deviceUid) || !validId(orgId) || !CODE.test(code)) throw new Denied('pairing_not_allowed');
      const requestId = newCode();
      const codeHash = hashCode(code);
      return db.runTransaction(async tx => {
        const pairing = db.doc(`orgs/${orgId}/scopedPairings/${codeHash}`);
        const record = (await tx.get(pairing)).data();
        const at = now();
        if (!record || record.revokedAt || record.usedBy != null || !(record.expiresAt?.toMillis() > at)) {
          throw new Denied('pairing_not_allowed');
        }
        const expiresAt = Math.min(at + REQUEST_TTL_MS, record.expiresAt.toMillis());
        tx.create(db.doc(`walletPairingRequests/${hashCode(requestId)}`), {
          deviceUid, orgId, codeHash, expiresAt: new Date(expiresAt)
        });
        return { requestId, expiresAt };
      });
    },
    async status({ deviceUid, requestId }) {
      if (!validId(deviceUid) || !CODE.test(requestId)) throw new Denied('pairing_not_allowed');
      const data = (await db.doc(`walletPairingRequests/${hashCode(requestId)}`).get()).data();
      if (!data || data.deviceUid !== deviceUid) throw new Denied('pairing_not_allowed');
      if (data.expiresAt.toMillis() <= now()) throw new Denied('code_expired');
      return data.pairedAt ? { paired: true, pairedAt: data.pairedAt.toMillis() } : { paired: false };
    },
    async redeem({ walletUid, ledgerId, orgId, code, deviceUid, requestId }) {
      if (!validId(orgId) || !CODE.test(code) || (requestId === undefined ? !validId(deviceUid) : !CODE.test(requestId))) {
        throw new Denied('pairing_not_allowed');
      }
      const ref = mappingRef(db, walletUid, ledgerId);
      const codeHash = hashCode(code);
      return db.runTransaction(async tx => {
        const scope = (await tx.get(ref)).data();
        const shop = await authorizedShop(tx, scope, orgId);
        if (scope.activePairingHash !== codeHash) throw new Denied('pairing_not_allowed');
        const request = requestId === undefined ? null : db.doc(`walletPairingRequests/${hashCode(requestId)}`);
        let uid = deviceUid;
        let requestExpiresAt = Infinity;
        if (request) {
          const pending = (await tx.get(request)).data();
          if (!pending || pending.orgId !== orgId || pending.codeHash !== codeHash || !validId(pending.deviceUid)) {
            throw new Denied('pairing_not_allowed');
          }
          if (pending.pairedAt) throw new Denied('code_used');
          requestExpiresAt = pending.expiresAt?.toMillis();
          uid = pending.deviceUid;
        }
        const pairing = shop.collection('scopedPairings').doc(codeHash);
        const member = shop.collection('members').doc(uid);
        const binding = db.doc(`walletPairingDevices/${uid}`);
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
        if (!(record.expiresAt?.toMillis() > pairedAt && requestExpiresAt > pairedAt)) throw new Denied('code_expired');
        tx.update(pairing, { usedBy: uid });
        if (request) tx.update(request, { pairedAt: new Date(pairedAt) });
        tx.set(member, { role: 'device', pairingId: codeHash, joinedAt: new Date(pairedAt), label: 'هاتف' });
        tx.set(binding, { orgId, revoked: false });
        return { pairedAt };
      });
    }
  };
}

module.exports = { firestorePairing, mappingRef, validId, canPair };
