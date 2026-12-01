'use strict';
// Cloud Functions for Mohafzaty Pro Connect. Every write path runs the shared engine through the
// Firestore store, so the phone, the web UI and the local pilot server behave identically.
// No function ever receives or returns message text.
const admin = require('firebase-admin');
const { onRequest } = require('firebase-functions/v2/https');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { makeStore, hash } = require('./store');
const { makePairing } = require('./pairing');
const { Denied } = require('../../src/inbox');
const { COPY } = require('../../src/autoSave');

admin.initializeApp();
const db = admin.firestore();
const store = makeStore(db);
const pairing = makePairing(db);

const CODES = {
  not_a_member: 403, feature_disabled: 403, role_cannot_submit: 403, role_cannot_review: 403,
  role_cannot_erase: 403, role_cannot_configure: 403, private_export_not_allowed: 403,
  not_found: 404, version_conflict: 409, duplicate_of_required: 400, matched_op_required: 400,
  bad_decision: 400, bad_reason: 400, idempotency_key_required: 400, raw_text_not_allowed: 400,
  phase_not_approved: 403, acceptance_required: 400, policy_version_mismatch: 400, bad_setting: 400,
  bad_reason_code: 400, bad_summary: 400,
};

function fail(res, e) {
  if (e instanceof Denied) return res.status(CODES[e.code] || 400).json({ error: e.code });
  return res.status(500).json({ error: 'server_error' });
}

// Device auth: the phone sends the token the seed script issued once. Devices are looked up by the
// token's hash; the raw token is never stored.
async function deviceByToken(token) {
  const q = await db.collectionGroup('devices').where('tokenHash', '==', hash(token)).limit(1).get();
  if (q.empty) return null;
  const doc = q.docs[0];
  if (doc.data().disabled) return null;
  return { deviceId: doc.id, orgId: doc.ref.parent.parent.id };
}

// QR-paired device: a Firebase Auth account (anonymous) whose users/{uid} pointer names its org and whose
// device record is still live. A revoked device stops uploading on its next attempt.
async function deviceByAuthToken(idToken) {
  let decoded;
  try { decoded = await admin.auth().verifyIdToken(idToken); } catch (e) { return null; }
  const pointer = await db.doc('users/' + decoded.uid).get();
  if (!pointer.exists) return null;
  const { orgId, role } = pointer.data();
  if (!orgId || role !== 'device') return null;
  const st = await pairing.deviceStatus({ orgId, deviceId: decoded.uid });
  return st.bound ? { deviceId: decoded.uid, orgId } : null;
}

// Phone upload path. Same request shape and response shape as the local pilot server's POST /api/items.
exports.submitItem = onRequest({ region: 'europe-west1', invoker: 'public' }, async (req, res) => {
  res.set('cache-control', 'no-store');
  try {
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
    const m = String(req.headers.authorization || '').match(/^Bearer (.+)$/);
    if (!m) return res.status(401).json({ error: 'unauthenticated' });
    // A QR-paired phone presents a Firebase ID token (a JWT); a manually bound phone presents its device
    // token. Both end up as the same { orgId, deviceId } pair, so the engine sees one kind of caller.
    const device = m[1].split('.').length === 3 ? await deviceByAuthToken(m[1]) : await deviceByToken(m[1]);
    if (!device) return res.status(401).json({ error: 'unauthenticated' });
    const body = req.body || {};
    const out = await store.submit({ orgId: device.orgId, deviceId: device.deviceId,
      idempotencyKey: body.idempotencyKey, summary: body.summary, priv: body.private });
    return res.status(200).json(out);
  } catch (e) { return fail(res, e); }
});

// User auth for the review UI: membership and role come from the member document, never from the client.
// The org is resolved from the membership, so a caller cannot pick another org by argument.
async function memberOf(uid) {
  // The seed keeps users/{uid} -> {orgId, role} mirrored from the member doc, so a caller's org comes
  // from the server-side record, never from a request argument.
  const doc = await db.doc('users/' + uid).get();
  if (!doc.exists) return null;
  const d = doc.data();
  return d && d.orgId && d.role ? { uid, orgId: d.orgId, role: d.role } : null;
}

function guard(e) {
  if (e instanceof Denied) return new HttpsError('failed-precondition', e.code);
  return e instanceof HttpsError ? e : new HttpsError('internal', 'server_error');
}

exports.decideItem = onCall({ region: 'europe-west1' }, async req => {
  try {
    if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
    const me = await memberOf(req.auth.uid);
    if (!me) throw new Denied('not_a_member');
    const d = req.data || {};
    return await store.decide({ uid: me.uid, role: me.role, orgId: me.orgId, id: d.id,
      expectedVersion: d.expectedVersion, decision: d.decision, matchedOpId: d.matchedOpId,
      duplicateOf: d.duplicateOf, note: d.note, reasonCode: d.reasonCode });
  } catch (e) { throw guard(e); }
});

exports.eraseItem = onCall({ region: 'europe-west1' }, async req => {
  try {
    if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
    const me = await memberOf(req.auth.uid);
    if (!me) throw new Denied('not_a_member');
    const d = req.data || {};
    return await store.erasePrivate({ uid: me.uid, role: me.role, orgId: me.orgId, id: d.id, reason: d.reason });
  } catch (e) { throw guard(e); }
});

// The owner accepts the exact policy copy the UI showed; the copy itself is served from the engine.
exports.saveAutoSave = onCall({ region: 'europe-west1' }, async req => {
  try {
    if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
    const me = await memberOf(req.auth.uid);
    if (!me) throw new Denied('not_a_member');
    const d = req.data || {};
    const settings = await store.saveAutoSave({ uid: me.uid, role: me.role, orgId: me.orgId,
      enabled: d.enabled, accepted: d.accepted, policyVersion: d.policyVersion, patch: d.patch || d });
    return { settings };
  } catch (e) { throw guard(e); }
});

exports.autoSaveCopy = onCall({ region: 'europe-west1' }, async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
  const me = await memberOf(req.auth.uid);
  if (!me) throw new HttpsError('permission-denied', 'not_a_member');
  return { settings: await store.getSettings(me.orgId), copy: COPY };
});

// Retention: the daily purge. The rules already hide expired records from clients; this deletes them.
exports.purgeExpired = onSchedule({ region: 'europe-west1', schedule: 'every day 03:00', timeZone: 'Africa/Cairo' },
  async () => { await store.purgeExpired(); });

// --- QR pairing ---------------------------------------------------------------------------------

// Shop side: mint a one-time code. Only the owner or a reviewer of the org.
exports.createPairingCode = onCall({ region: 'europe-west1' }, async req => {
  try {
    if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
    const me = await memberOf(req.auth.uid);
    if (!me) throw new Denied('not_a_member');
    return await pairing.create({ orgId: me.orgId, role: me.role, byUid: me.uid });
  } catch (e) { throw guard(e); }
});

// Phone side: redeem the scanned code. Any signed-in account can call it (the app signs in anonymously);
// the code itself decides which org the device joins.
exports.redeemPairing = onCall({ region: 'europe-west1' }, async req => {
  try {
    if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
    const d = req.data || {};
    return await pairing.redeem({ code: d.code, uid: req.auth.uid, label: d.label });
  } catch (e) { throw guard(e); }
});

// Shop side: the device list and revocation.
exports.listDevices = onCall({ region: 'europe-west1' }, async req => {
  try {
    if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
    const me = await memberOf(req.auth.uid);
    if (!me) throw new Denied('not_a_member');
    return { devices: await pairing.listDevices({ orgId: me.orgId, role: me.role }) };
  } catch (e) { throw guard(e); }
});

exports.revokeDevice = onCall({ region: 'europe-west1' }, async req => {
  try {
    if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
    const me = await memberOf(req.auth.uid);
    if (!me) throw new Denied('not_a_member');
    return await pairing.revoke({ orgId: me.orgId, role: me.role, byUid: me.uid, deviceId: (req.data || {}).deviceId });
  } catch (e) { throw guard(e); }
});

// Phone side: is my binding still good? Answers bound / revoked / unknown for this account only.
exports.pairingStatus = onCall({ region: 'europe-west1' }, async req => {
  try {
    if (!req.auth) throw new HttpsError('unauthenticated', 'unauthenticated');
    const pointer = await db.doc('users/' + req.auth.uid).get();
    if (!pointer.exists) return { bound: false, reason: 'unpaired' };
    const { orgId } = pointer.data();
    const st = await pairing.deviceStatus({ orgId, deviceId: req.auth.uid });
    const org = st.bound || st.reason === 'revoked' ? await db.doc('orgs/' + orgId).get() : null;
    return Object.assign(st, { orgId, orgName: org && org.exists ? (org.data().name || null) : null });
  } catch (e) { throw guard(e); }
});

module.exports._private = { store, deviceByToken, deviceByAuthToken, pairing, memberOf };
