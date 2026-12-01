'use strict';
// Firestore-backed inbox for Mohafzaty Pro Connect. Same business rules as the in-memory Inbox the
// test suite covers: the pure pieces (sameTransaction, auto-save gates, validation) are imported from
// the shared engine, and only persistence lives here. Every multi-step write runs in one Firestore
// transaction, mirroring the serialised writes of the Inbox.
const crypto = require('crypto');
const {
  Denied, STATES, RESERVED, AUTO_ACTOR, AUTO_REASON_CODES, DEFAULT_RETENTION_DAYS, sameTransaction,
} = require('../../src/inbox');
const { POLICY_VERSION, DEFAULTS, evaluate, validSetting } = require('../../src/autoSave');

const ROLES_REVIEW = ['owner', 'reviewer'];
const ERASE_REASONS = ['owner_request', 'retention', 'correction'];
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const dayStartMs = now => Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00.000Z');

function makeStore(db, { now = () => Date.now(), retentionDays = DEFAULT_RETENTION_DAYS } = {}) {
  const orgRef = orgId => db.doc(`orgs/${orgId}`);
  const itemsRef = orgId => db.collection(`orgs/${orgId}/items`);

  async function orgFlags(tx, orgId) {
    const doc = await tx.get(orgRef(orgId));
    if (!doc.exists) throw new Denied('not_a_member');
    const d = doc.data();
    if (!d.flags || d.flags.connect !== true) throw new Denied('feature_disabled');
    return d;
  }

  function toItem(id, d) {
    return Object.assign({ id }, d);
  }

  // Submit one parsed record. Never accepts message text. Idempotent on the engine key.
  async function submit({ orgId, deviceId, idempotencyKey, summary, priv }) {
    if (!idempotencyKey || typeof idempotencyKey !== 'string') throw new Denied('idempotency_key_required');
    if (!summary || typeof summary !== 'object') throw new Denied('bad_summary');
    if ('rawText' in summary || 'text' in summary || 'body' in summary) throw new Denied('raw_text_not_allowed');
    const idemKey = hash(orgId + '|' + idempotencyKey);
    const itemRef = itemsRef(orgId).doc();
    return db.runTransaction(async tx => {
      await orgFlags(tx, orgId);
      const idem = await tx.get(orgRef(orgId).collection('idem').doc(idemKey));
      if (idem.exists) return { id: idem.data().itemId, duplicate: 'same_request' };
      // Financial-identity dedupe, same rules as the Inbox: reference hash is strong, amount+time a hint.
      const candidates = new Map();
      if (summary.refHash) {
        const q = await tx.get(itemsRef(orgId).where('summary.refHash', '==', summary.refHash).limit(5));
        q.forEach(d => candidates.set(d.id, toItem(d.id, d.data())));
      }
      if (summary.balanceHash) {
        const q = await tx.get(itemsRef(orgId).where('summary.balanceHash', '==', summary.balanceHash).limit(5));
        q.forEach(d => candidates.set(d.id, toItem(d.id, d.data())));
      }
      const recent = await tx.get(itemsRef(orgId)
        .where('receivedAtMs', '>=', now() - DEDUPE_WINDOW_MS).orderBy('receivedAtMs', 'desc').limit(50));
      recent.forEach(d => candidates.set(d.id, toItem(d.id, d.data())));
      let found = null;
      for (const o of candidates.values()) {
        const hit = sameTransaction(summary, o.summary, DEDUPE_WINDOW_MS);
        if (hit && (!found || (hit.strength === 'strong' && found.conflict.strength !== 'strong'))) {
          found = { with: o.id, conflict: hit };
        }
      }
      const t = now();
      const receivedAtMs = Number.isFinite(Date.parse(summary.receivedAt)) ? Date.parse(summary.receivedAt) : t;
      const item = {
        orgId, deviceId: deviceId || null, version: 1,
        status: found ? 'Conflict' : 'Pending Review',
        conflict: found ? Object.assign({ with: found.with }, found.conflict) : null,
        matchedOpId: null, duplicateOf: null, duplicates: [], decisions: [],
        autoCommitted: false, autoGate: null, autoPolicyVersion: null,
        idemKey,
        summary: Object.assign({}, summary),
        hasPrivate: !!(priv && Object.keys(priv).length),
        privateErasedAt: null,
        receivedAtMs, createdAtMs: t,
        expiresAt: new Date(receivedAtMs + retentionDays * 86400000),
      };
      // Auto-save: same gates as the in-memory engine, same settings document, same audit shape.
      const settingsDoc = await tx.get(orgRef(orgId).collection('settings').doc('autosave'));
      const settings = Object.assign({ enabled: false }, DEFAULTS, settingsDoc.exists ? settingsDoc.data() : {});
      const knownDoc = summary.counterpartyHash
        ? await tx.get(orgRef(orgId).collection('knownNumbers').doc(summary.counterpartyHash)) : null;
      const usageQ = await tx.get(itemsRef(orgId)
        .where('autoCommitted', '==', true).where('createdAtMs', '>=', dayStartMs(t)).limit(200));
      const usage = { count: 0, amountMinor: 0 };
      usageQ.forEach(d => { usage.count++; usage.amountMinor += Number(d.data().summary.amountMinor) || 0; });
      const verdict = evaluate({ orgId, summary, conflict: item.conflict,
        flags: { connectEnabled: () => true } }) // org flag already checked above
        || (() => {
          if (!settings.enabled) return { allow: false, gate: 'setting_disabled' };
          if (!settings.directions.includes(summary.direction)) return { allow: false, gate: 'direction_not_allowed' };
          if (summary.amountMinor > settings.amountCapMinor) return { allow: false, gate: 'amount_above_cap' };
          if (settings.knownNumbersOnly && (!summary.counterpartyHash || !knownDoc || !knownDoc.exists))
            return { allow: false, gate: 'unknown_counterparty' };
          if (usage.count >= settings.dailyCountCap) return { allow: false, gate: 'daily_count_cap' };
          if (usage.amountMinor + summary.amountMinor > settings.dailyAmountCapMinor)
            return { allow: false, gate: 'daily_amount_cap' };
          return { allow: true, gate: 'allowed', policyVersion: settings.policyVersion };
        })();
      item.autoGate = verdict.gate;
      const audit = [];
      if (verdict.allow) {
        item.status = 'Reviewed'; item.autoCommitted = true; item.autoPolicyVersion = verdict.policyVersion;
        item.decisions.push({ by: AUTO_ACTOR, from: 'Pending Review', to: 'Reviewed', note: '', at: t });
        audit.push({ action: 'auto_commit', orgId, id: itemRef.id, gate: verdict.gate,
          ruleId: summary.ruleId || null, policyVersion: verdict.policyVersion || null });
      } else if (verdict.gate !== 'setting_disabled') {
        audit.push({ action: 'auto_skipped', orgId, id: itemRef.id, gate: verdict.gate });
      }
      tx.set(itemRef, item);
      if (item.hasPrivate) tx.set(itemRef.collection('private').doc('block'), priv);
      tx.set(orgRef(orgId).collection('idem').doc(idemKey), { itemId: itemRef.id, at: t });
      audit.push({ action: 'submit', uid: deviceId || null, orgId, id: itemRef.id, status: item.status });
      for (const a of audit) tx.set(orgRef(orgId).collection('audit').doc(), Object.assign({ at: t }, a));
      return { id: itemRef.id, status: item.status, conflict: item.conflict };
    });
  }

  // Review decision with optimistic concurrency, identical transitions to the Inbox.
  async function decide({ uid, role, orgId, id, expectedVersion, decision, matchedOpId, duplicateOf, note, reasonCode }) {
    if (!ROLES_REVIEW.includes(role)) throw new Denied('role_cannot_review');
    if (reasonCode != null && !AUTO_REASON_CODES.includes(reasonCode)) throw new Denied('bad_reason_code');
    if (RESERVED.includes(decision)) throw new Denied('phase_not_approved');
    const map = { review: 'Reviewed', reject: 'Rejected', match: 'Matched', duplicate: 'Rejected' };
    const next = map[decision];
    if (!next) throw new Denied('bad_decision');
    const ref = itemsRef(orgId).doc(String(id));
    return db.runTransaction(async tx => {
      await orgFlags(tx, orgId);
      const doc = await tx.get(ref);
      if (!doc.exists) throw new Denied('not_found');
      const item = doc.data();
      if (item.version !== expectedVersion) throw new Denied('version_conflict');
      if (decision === 'match' && !matchedOpId) throw new Denied('matched_op_required');
      let canonRef = null;
      if (decision === 'duplicate') {
        if (!duplicateOf) throw new Denied('duplicate_of_required');
        canonRef = itemsRef(orgId).doc(String(duplicateOf));
        const canon = await tx.get(canonRef);
        if (!canon.exists || canon.id === ref.id) throw new Denied('not_found');
        tx.update(canonRef, { duplicates: [...(canon.data().duplicates || []), ref.id] });
      }
      const t = now();
      const decisions = (item.decisions || []).concat([{ by: uid, from: item.status, to: next,
        note: String(note || '').slice(0, 200), reasonCode: reasonCode || null, at: t }]);
      const patch = { status: next, version: item.version + 1, decisions };
      if (decision === 'match') patch.matchedOpId = String(matchedOpId);
      if (decision === 'duplicate') patch.duplicateOf = String(duplicateOf);
      if (item.conflict) patch.conflict = Object.assign({}, item.conflict, { resolved: true });
      const reversal = item.autoCommitted && decision === 'reject' && !!reasonCode;
      if (reversal) { patch.autoReversedAt = t; patch.autoReversedBy = uid; }
      tx.update(ref, patch);
      // A counterparty a person reviewed or matched counts as known for the auto-save gate.
      if ((next === 'Reviewed' || next === 'Matched') && item.summary && item.summary.counterpartyHash) {
        tx.set(orgRef(orgId).collection('knownNumbers').doc(item.summary.counterpartyHash),
          { addedAt: t, by: uid, itemId: ref.id });
      }
      tx.set(orgRef(orgId).collection('audit').doc(), { at: t, action: reversal ? 'auto_reversal' : 'decide',
        uid, orgId, id: ref.id, to: next, reasonCode: reasonCode || null, duplicateOf: patch.duplicateOf || null });
      return { id: ref.id, status: next, version: patch.version };
    });
  }

  async function erasePrivate({ uid, role, orgId, id, reason = 'owner_request' }) {
    if (!ROLES_REVIEW.includes(role)) throw new Denied('role_cannot_erase');
    if (!ERASE_REASONS.includes(reason)) throw new Denied('bad_reason');
    const ref = itemsRef(orgId).doc(String(id));
    return db.runTransaction(async tx => {
      await orgFlags(tx, orgId);
      const doc = await tx.get(ref);
      if (!doc.exists) throw new Denied('not_found');
      const had = !!doc.data().hasPrivate;
      tx.update(ref, { hasPrivate: false, privateErasedAt: now() });
      tx.delete(ref.collection('private').doc('block'));
      tx.set(orgRef(orgId).collection('audit').doc(), { at: now(), action: 'erase_private', uid, orgId,
        id: ref.id, reason, hadPrivate: had });
      return { id: ref.id, erased: had };
    });
  }

  // Reads for the UI happen straight from Firestore under the security rules; these helpers serve the
  // functions and the purge. Settings mirror the AutoSave engine's shape exactly.
  async function getSettings(orgId) {
    const doc = await orgRef(orgId).collection('settings').doc('autosave').get();
    const stored = doc.exists ? doc.data() : {};
    return Object.assign({ enabled: false, acceptedBy: null, acceptedAt: null, policyVersion: null }, DEFAULTS, stored);
  }

  async function saveAutoSave({ uid, role, orgId, enabled, accepted, policyVersion, patch = {} }) {
    if (enabled === false) {
      if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_configure');
      const prev = await getSettings(orgId);
      const next = Object.assign({}, prev, { enabled: false });
      await orgRef(orgId).collection('settings').doc('autosave').set(next);
      await orgRef(orgId).collection('audit').add({ at: now(), action: 'autosave_disable', uid, orgId });
      return next;
    }
    if (role !== 'owner') throw new Denied('role_cannot_configure');
    if (accepted !== true) throw new Denied('acceptance_required');
    if (policyVersion !== POLICY_VERSION) throw new Denied('policy_version_mismatch');
    const clean = validSetting(patch || {});
    const prev = await getSettings(orgId);
    const next = Object.assign({}, prev, clean, { enabled: true, acceptedBy: uid, acceptedAt: now(), policyVersion: POLICY_VERSION });
    await orgRef(orgId).collection('settings').doc('autosave').set(next);
    await orgRef(orgId).collection('audit').add({ at: now(), action: 'autosave_enable', uid, orgId,
      policyVersion: POLICY_VERSION, amountCapMinor: next.amountCapMinor, directions: next.directions,
      knownNumbersOnly: next.knownNumbersOnly, dailyCountCap: next.dailyCountCap,
      dailyAmountCapMinor: next.dailyAmountCapMinor });
    return next;
  }

  // Retention purge: deletes expired records (with their private block and idempotency entry) and writes
  // one audit entry per run, ids only. Runs daily from the scheduled function.
  async function purgeExpired({ at = now() } = {}) {
    const orgs = await db.collection('orgs').get();
    const out = { total: 0, byOrg: {} };
    for (const org of orgs.docs) {
      const q = await itemsRef(org.id).where('expiresAt', '<=', new Date(at)).limit(500).get();
      if (q.empty) continue;
      const batch = db.batch();
      const ids = [];
      q.forEach(d => {
        ids.push(d.id);
        batch.delete(d.ref);
        batch.delete(d.ref.collection('private').doc('block'));
        const k = d.data().idemKey;
        if (k) batch.delete(orgRef(org.id).collection('idem').doc(k));
      });
      batch.set(orgRef(org.id).collection('audit').doc(), { at, action: 'purge_expired',
        orgId: org.id, retentionDays, total: ids.length, ids });
      await batch.commit();
      out.total += ids.length; out.byOrg[org.id] = ids.length;
    }
    return out;
  }

  return { submit, decide, erasePrivate, getSettings, saveAutoSave, purgeExpired };
}

module.exports = { makeStore, hash };
