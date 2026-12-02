'use strict';

const { Denied } = require('../src/inbox');
const { mappingRef, validId, canPair } = require('./firestore-pairing');

// Call from a trusted administrative process with an explicitly approved assignment.
// Ledger existence alone never grants a Connect role or selects a shop.
function pairingMembership({ walletDb, connectDb }) {
  return {
    async grant({ walletUid, ledgerId, orgId, connectUid }) {
      const scope = mappingRef(connectDb, walletUid, ledgerId);
      if (!validId(orgId) || !validId(connectUid)) throw new Denied('pairing_not_allowed');
      const ledger = await walletDb.doc(`users/${walletUid}/ledger/${ledgerId}_meta`).get();
      if (!ledger.exists) throw new Denied('pairing_not_allowed');
      const shop = connectDb.doc(`orgs/${orgId}`);
      const member = shop.collection('members').doc(connectUid);
      return connectDb.runTransaction(async tx => {
        const [shopDoc, memberDoc, scopeDoc] = await tx.getAll(shop, member, scope);
        const current = scopeDoc.data();
        const actor = memberDoc.data();
        if (shopDoc.data()?.flags?.connect !== true || !actor || actor.revoked || !canPair(actor.role) ||
            (current && (current.orgId !== orgId || current.connectUid !== connectUid))) {
          throw new Denied('pairing_not_allowed');
        }

        // Idempotent retries keep an open pairing code. Restoration starts with no previous code.
        if (current && !current.revoked && current.role === actor.role) return;
        tx.set(scope, { orgId, connectUid, role: actor.role, revoked: false });
      });
    },

    async revokeDevice({ orgId, deviceUid, connectUid }) {
      if (![orgId, deviceUid, connectUid].every(validId)) throw new Denied('pairing_not_allowed');
      const org = connectDb.doc(`orgs/${orgId}`);
      const actor = org.collection('members').doc(connectUid);
      const member = org.collection('members').doc(deviceUid);
      const binding = connectDb.doc(`walletPairingDevices/${deviceUid}`);
      return connectDb.runTransaction(async tx => {
        const [actorDoc, memberDoc, bindingDoc] = await tx.getAll(actor, member, binding);
        if (actorDoc.data()?.role !== 'owner' || actorDoc.data().revoked ||
            memberDoc.data()?.role !== 'device' || bindingDoc.data()?.orgId !== orgId) {
          throw new Denied('pairing_not_allowed');
        }
        tx.update(binding, { revoked: true });
        tx.update(member, { revoked: true });
      });
    },

    async revoke({ walletUid, ledgerId }) {
      const scope = mappingRef(connectDb, walletUid, ledgerId);
      return connectDb.runTransaction(async tx => {
        const doc = await tx.get(scope);
        if (doc.exists && !doc.data().revoked) {
          tx.update(scope, { revoked: true, activePairingHash: null });
        }
      });
    }
  };
}

module.exports = { pairingMembership };
