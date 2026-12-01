'use strict';
// QR pairing on Firestore. The shop mints a one-time code (stored hashed, 10-minute expiry, one live
// code per org); the phone redeems it with a Firebase Auth device account and gets an org membership
// record plus a device record. Revoking from the shop side flips the device record, which the upload
// path checks on every submit.
//
// Shape (kept small on purpose, so the security rules can state it exactly):
//   pairingCodes/{codeHash}      { orgId, createdAt, expiresAt, createdBy, usedAt, usedBy, revokedAt }
//   orgs/{orgId}/devices/{uid}   { uid, label, pairedAt, revokedAt, revokedBy, codeId }
//   orgs/{orgId}/members/{uid}   { role: 'device' }        <- membership record the rules read
//   users/{uid}                  { orgId, role: 'device' } <- the device's own pointer
//   pairingAttempts/{uid}        { windowStart, count }    <- wrong-code rate limit
const crypto = require('crypto');
const { Denied } = require('../../src/inbox');
const { hashCode, TTL_MS, CODE_LEN } = require('../../src/pairing');

const FAIL_WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILED = 10;

function makePairing(db, { now = () => Date.now(), ttlMs = TTL_MS } = {}) {
  const devices = orgId => db.collection(`orgs/${orgId}/devices`);
  const audit = orgId => db.collection(`orgs/${orgId}/audit`);

  async function create({ orgId, role, byUid }) {
    if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_pair');
    const org = await db.doc(`orgs/${orgId}`).get();
    if (!org.exists) throw new Denied('not_a_member');
    const code = crypto.randomBytes(32).toString('base64url').replace(/[-_]/g, '')
      .toUpperCase().slice(0, CODE_LEN);
    const t = now();
    const codeId = hashCode(code);
    const rec = { orgId, codeHash: codeId, createdAt: t, expiresAt: t + ttlMs, createdBy: byUid,
      usedAt: null, usedBy: null, revokedAt: null };
    // One live code per org: anything still unused is retired the moment a new one is shown.
    const open = await db.collection('pairingCodes').where('orgId', '==', orgId).where('usedAt', '==', null).get();
    const batch = db.batch();
    open.forEach(d => { if (!d.data().revokedAt) batch.update(d.ref, { revokedAt: t }); });
    batch.set(db.doc(`pairingCodes/${codeId}`), rec);
    await batch.commit();
    return { code, expiresAt: rec.expiresAt, payload: `mohafzatypro://pair?v=1&c=${code}`,
      orgName: org.data().name || null };
  }

  async function redeem({ code, uid, label }) {
    if (!uid) throw new Denied('unauthenticated');
    const codeId = hashCode(code);
    // Failures are returned, not thrown: a thrown error rolls the transaction back and the wrong-code
    // counter would never persist.
    const res = await db.runTransaction(async tx => {
      const attemptRef = db.doc(`pairingAttempts/${uid}`);
      const attempt = await tx.get(attemptRef);
      const t = now();
      const a = attempt.exists ? attempt.data() : { windowStart: t, count: 0 };
      const inWindow = t - (a.windowStart || 0) < FAIL_WINDOW_MS;
      if (inWindow && a.count >= MAX_FAILED) return { err: 'too_many_attempts' };
      const fail = () => tx.set(attemptRef, inWindow
        ? { windowStart: a.windowStart, count: (a.count || 0) + 1 }
        : { windowStart: t, count: 1 }, { merge: false });
      const codeDoc = await tx.get(db.doc(`pairingCodes/${codeId}`));
      if (!codeDoc.exists) { fail(); return { err: 'unknown_code' }; }
      const rec = codeDoc.data();
      if (rec.revokedAt) { fail(); return { err: 'code_revoked' }; }
      if (rec.usedAt) { fail(); return { err: 'code_used' }; }
      if (rec.expiresAt <= t) { fail(); return { err: 'code_expired' }; }
      const org = await tx.get(db.doc(`orgs/${rec.orgId}`));
      if (!org.exists || !(org.data().flags || {}).connect) throw new Denied('feature_disabled');
      const deviceRef = devices(rec.orgId).doc(uid);
      const prev = await tx.get(deviceRef);
      const alreadyPaired = prev.exists && !prev.data().revokedAt;
      const device = { uid, label: String(label || 'هاتف').slice(0, 40), pairedAt: t,
        revokedAt: null, revokedBy: null, codeId };
      tx.set(deviceRef, device, { merge: false });
      tx.set(db.doc(`orgs/${rec.orgId}/members/${uid}`), { role: 'device', addedAt: t, email: null }, { merge: true });
      tx.set(db.doc(`users/${uid}`), { orgId: rec.orgId, role: 'device' }, { merge: true });
      tx.update(codeDoc.ref, { usedAt: t, usedBy: uid });
      tx.set(attemptRef, { windowStart: t, count: 0 }, { merge: false });
      tx.set(audit(rec.orgId).doc(), { at: t, action: 'device_paired', orgId: rec.orgId, deviceId: uid, label: device.label });
      return { orgId: rec.orgId, orgName: org.data().name || null, deviceId: uid,
        pairedAt: t, alreadyPaired };
    });
    if (res.err) throw new Denied(res.err);
    return res;
  }

  async function revoke({ orgId, role, byUid, deviceId }) {
    if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_pair');
    const t = now();
    const ref = devices(orgId).doc(String(deviceId));
    const doc = await ref.get();
    if (!doc.exists) throw new Denied('not_found');
    const batch = db.batch();
    batch.update(ref, { revokedAt: t, revokedBy: byUid });
    // The membership goes with it, so the revoked account cannot read anything through the rules.
    batch.delete(db.doc(`orgs/${orgId}/members/${deviceId}`));
    batch.delete(db.doc(`users/${deviceId}`));
    batch.set(audit(orgId).doc(), { at: t, action: 'device_revoked', orgId, deviceId: String(deviceId), by: byUid });
    await batch.commit();
    return { deviceId: String(deviceId), revokedAt: t };
  }

  async function listDevices({ orgId, role }) {
    if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_pair');
    const snap = await devices(orgId).orderBy('pairedAt', 'desc').limit(50).get();
    return snap.docs.map(d => { const x = d.data(); return { deviceId: d.id, label: x.label,
      pairedAt: x.pairedAt, revokedAt: x.revokedAt || null }; });
  }

  // The upload path asks this before accepting anything from a device account.
  async function deviceStatus({ orgId, deviceId }) {
    const doc = await devices(orgId).doc(String(deviceId)).get();
    if (!doc.exists) return { bound: false, reason: 'unknown_device' };
    const d = doc.data();
    if (d.revokedAt) return { bound: false, reason: 'revoked', revokedAt: d.revokedAt };
    return { bound: true, deviceId: doc.id, label: d.label, pairedAt: d.pairedAt };
  }

  return { create, redeem, revoke, listDevices, deviceStatus };
}

module.exports = { makePairing };
