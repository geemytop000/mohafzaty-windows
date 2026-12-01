'use strict';
const crypto = require('crypto');
// Incoming Transactions Inbox. Completely separate from the ledger: this module has no ledger access
// and never touches balances, profit, commissions or journal entries.
const STATES = ['New', 'Pending Review', 'Conflict', 'Reviewed', 'Matched', 'Rejected'];
const RESERVED = ['Approved', 'Posted', 'Reversed']; // need a separate approval phase; refused here
const ROLES_REVIEW = ['owner', 'reviewer'];
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
// Retention window: inbox records are deleted after 30 days. The window is a product setting, changed only
// through the owner's channel and never from a client request.
const DEFAULT_RETENTION_DAYS = 30;
const ERASE_REASONS = ['owner_request', 'retention', 'correction'];
// An auto-saved record is reversed with a reason code, never with free text, so nothing personal reaches the audit.
const AUTO_ACTOR = 'auto-save';
const AUTO_REASON_CODES = ['auto_reversal', 'not_a_transaction', 'scam_suspected']; // two copies of one SMS can arrive minutes apart from two devices
// Decides whether two records are the same transaction, and says why. Never drops anything: the caller
// marks the second copy Conflict and a human resolves it in one tap.
function withinWindow(a, b, ms) {
  const x = Date.parse(a.receivedAt), y = Date.parse(b.receivedAt);
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= ms;
}
function sameTransaction(a, b, windowMs) {
  if (a.refHash && b.refHash) return a.refHash === b.refHash && a.kind === b.kind
    ? { reason: 'same_reference', strength: 'strong', evidence: { fields: ['refHash', 'kind'] } } : null;
  if (a.balanceHash && b.balanceHash && a.balanceHash !== b.balanceHash) return null; // different balance after = different transaction
  if (!a.refHash && !b.refHash && a.balanceHash && b.balanceHash && a.balanceHash === b.balanceHash
    && a.amountMinor === b.amountMinor && a.provider === b.provider && a.counterpartyLast4 === b.counterpartyLast4)
    return { reason: 'possible_duplicate', strength: 'strong', evidence: { fields: ['balanceHash', 'amountMinor', 'provider', 'counterpartyLast4'] } };
  if (a.kind !== b.kind || a.amountMinor !== b.amountMinor || a.provider !== b.provider) return null;
  if (a.counterpartyLast4 && a.counterpartyLast4 === b.counterpartyLast4 && withinWindow(a, b, windowMs))
    return { reason: 'possible_duplicate', strength: 'weak', evidence: { fields: ['amountMinor', 'provider', 'kind', 'counterpartyLast4', 'receivedAt'], windowMs } };
  if (a.occurredAt && a.occurredAt === b.occurredAt)
    return { reason: 'possible_duplicate', strength: 'weak', evidence: { fields: ['amountMinor', 'provider', 'occurredAt', 'kind'] } };
  return null;
}
class Denied extends Error { constructor(code) { super(code); this.code = code; } }

// membership(uid, orgId) must come from a trusted server-side source (never from the client payload).
class Inbox {
  constructor({ membership, flags, orgSalts = {}, dedupeWindowMs = DEDUPE_WINDOW_MS, autoSave = null }) {
    this.membership = membership; this.flags = flags; this.orgSalts = orgSalts; this.dedupeWindowMs = dedupeWindowMs; this.autoSave = autoSave;
    this.items = new Map(); this.idem = new Map(); this.audit = []; this.seq = 0; this.lock = Promise.resolve();
  }
  _role(uid, orgId) { const r = this.membership(uid, orgId); if (!r) throw new Denied('not_a_member'); return r; }
  _flag(orgId) { if (!this.flags.connectEnabled(orgId)) throw new Denied('feature_disabled'); }
  _log(a) { this.audit.push(Object.assign({ at: Date.now() }, a)); }
  // Serialises writes so concurrent submits are atomic (same guarantee a Firestore transaction would give).
  _atomic(fn) { const run = this.lock.then(fn, fn); this.lock = run.catch(() => {}); return run; }

  submit({ uid, orgId, deviceId, idempotencyKey, summary, private: priv }) {
    return this._atomic(() => {
      const role = this._role(uid, orgId); this._flag(orgId);
      if (!['owner', 'reviewer', 'staff'].includes(role)) throw new Denied('role_cannot_submit');
      if (!idempotencyKey || typeof idempotencyKey !== 'string') throw new Denied('idempotency_key_required');
      const ik = orgId + '|' + idempotencyKey;
      if (this.idem.has(ik)) return { id: this.idem.get(ik), duplicate: 'same_request' }; // resend / reload / retry
      if ('rawText' in summary || 'text' in summary || 'body' in summary) throw new Denied('raw_text_not_allowed');
      const item = {
        id: 'tx' + (++this.seq), orgId, deviceId: deviceId || null, version: 1, status: 'Pending Review',
        conflict: null, matchedOpId: null, decisions: [],
        summary: Object.assign({}, summary), private: priv ? Object.assign({}, priv) : null, createdAt: Date.now() };
      // Financial identity is separate from request identity. A reference hash is strong evidence;
      // amount + time alone is only a hint and never drops the item.
      // Financial identity is separate from request identity. A reference hash is strong evidence;
      // amount and time alone is only a hint and never drops the item.
      let found = null;
      for (const o of this.items.values()) {
        if (o.orgId !== orgId) continue;
        const hit = sameTransaction(item.summary, o.summary, this.dedupeWindowMs);
        if (hit && (!found || (hit.strength === 'strong' && found.conflict.strength !== 'strong'))) found = { with: o.id, conflict: hit };
      }
      if (found) { item.status = 'Conflict'; item.conflict = Object.assign({ with: found.with }, found.conflict); }
      this.items.set(item.id, item); this.idem.set(ik, item.id);
      // Auto-save runs the gates the organisation's setting describes. A record that fails any gate stays in
      // review and keeps the gate name, so the owner can see why it was not saved automatically.
      if (this.autoSave) {
        const verdict = this.autoSave.decide({ orgId, summary: item.summary, conflict: item.conflict,
          known: this._knownNumbers(orgId), usage: this._autoUsage(orgId) });
        item.autoGate = verdict.gate;
        if (verdict.allow) {
          item.status = 'Reviewed'; item.autoCommitted = true; item.autoPolicyVersion = verdict.policyVersion;
          item.decisions.push({ by: AUTO_ACTOR, from: 'Pending Review', to: 'Reviewed', note: '', at: Date.now() });
          this._log({ action: 'auto_commit', orgId, id: item.id, gate: verdict.gate, ruleId: item.summary.ruleId, policyVersion: verdict.policyVersion }); // ids only
        } else if (verdict.gate !== 'setting_disabled') {
          this._log({ action: 'auto_skipped', orgId, id: item.id, gate: verdict.gate }); // ids only
        }
      }
      this._log({ action: 'submit', uid, orgId, id: item.id, status: item.status }); // ids only, never names, numbers or references
      return { id: item.id, status: item.status, conflict: item.conflict };
    });
  }
  // A counterparty counts as known once a person in this shop has reviewed a record from that number. Rejected
  // records do not count: a number a reviewer threw out is not a trusted counterparty.
  _knownNumbers(orgId) {
    const out = new Set();
    for (const i of this.items.values()) {
      if (i.orgId !== orgId || !i.summary || !i.summary.counterpartyHash) continue;
      if (i.status !== 'Reviewed' && i.status !== 'Matched') continue;
      if (!i.decisions.some(d => d.by !== AUTO_ACTOR)) continue;
      out.add(i.summary.counterpartyHash);
    }
    return out;
  }
  // Daily caps count the records this inbox already auto-saved today (UTC day).
  _autoUsage(orgId, now = Date.now()) {
    const day = new Date(now).toISOString().slice(0, 10);
    const out = { count: 0, amountMinor: 0 };
    for (const i of this.items.values()) {
      if (i.orgId !== orgId || !i.autoCommitted) continue;
      if (new Date(i.createdAt).toISOString().slice(0, 10) !== day) continue;
      out.count++; out.amountMinor += Number(i.summary && i.summary.amountMinor) || 0;
    }
    return out;
  }
  // Personal data is shown only to owner and reviewer of THIS org. Staff see the non-identifying summary.
  _view(item, role) { const v = JSON.parse(JSON.stringify(item)); if (!ROLES_REVIEW.includes(role)) delete v.private; return v; }
  list({ uid, orgId, status, q, auto, sort = 'receivedAt', page = 1, pageSize = 20 }) {
    const role = this._role(uid, orgId); this._flag(orgId);
    let rows = [...this.items.values()].filter(i => i.orgId === orgId);
    if (status) rows = rows.filter(i => i.status === status);
    if (auto) rows = rows.filter(i => !!i.autoCommitted);
    if (q) rows = rows.filter(i => [i.summary.provider, i.summary.kind, i.summary.walletLast4].join(' ').includes(q));
    rows.sort((a, b) => sort === 'amount' ? b.summary.amountMinor - a.summary.amountMinor : String(b.summary.receivedAt).localeCompare(String(a.summary.receivedAt)));
    return { total: rows.length, rows: rows.slice((page - 1) * pageSize, page * pageSize).map(i => this._view(i, role)) };
  }
  // Review decision with optimistic concurrency: a second reviewer holding a stale version is rejected.
  decide({ uid, orgId, id, expectedVersion, decision, matchedOpId, duplicateOf, note, reasonCode }) {
    return this._atomic(() => {
      const role = this._role(uid, orgId); this._flag(orgId);
      if (!ROLES_REVIEW.includes(role)) throw new Denied('role_cannot_review');
      if (reasonCode != null && !AUTO_REASON_CODES.includes(reasonCode)) throw new Denied('bad_reason_code');
      if (RESERVED.includes(decision)) throw new Denied('phase_not_approved');
      const map = { review: 'Reviewed', reject: 'Rejected', match: 'Matched', duplicate: 'Rejected' };
      const next = map[decision]; if (!next) throw new Denied('bad_decision');
      const item = this.items.get(id);
      if (!item || item.orgId !== orgId) throw new Denied('not_found'); // cross-org ids look absent
      if (item.version !== expectedVersion) throw new Denied('version_conflict');
      if (decision === 'match' && !matchedOpId) throw new Denied('matched_op_required');
      if (decision === 'duplicate') {
        if (!duplicateOf) throw new Denied('duplicate_of_required');
        const canon = this.items.get(String(duplicateOf));
        if (!canon || canon.orgId !== orgId || canon.id === id) throw new Denied('not_found');
        item.duplicateOf = canon.id; canon.duplicates = (canon.duplicates || []).concat([item.id]); // the copy is closed, never deleted
      }
      item.decisions.push({ by: uid, from: item.status, to: next, note: String(note || '').slice(0, 200), reasonCode: reasonCode || null, at: Date.now() });
      item.status = next; item.version++; if (decision === 'match') item.matchedOpId = String(matchedOpId); if (item.conflict) item.conflict.resolved = true;
      // Reversing an auto-saved record is recorded as such, with the code, so the trail says the system saved it
      // and a person undid it. The record itself stays, marked, and can still be erased on request.
      const reversal = item.autoCommitted && decision === 'reject' && !!reasonCode;
      if (reversal) { item.autoReversedAt = Date.now(); item.autoReversedBy = uid; }
      this._log({ action: reversal ? 'auto_reversal' : 'decide', uid, orgId, id, to: next, reasonCode: reasonCode || null, duplicateOf: item.duplicateOf || null }); // ids only
      return { id, status: next, version: item.version };
    });
  }
}
// Aggregates for the platform (Admin Center) are counts only. This function cannot return personal data by construction.
Inbox.prototype.operationalCounts = function (orgId) {
  const c = { total: 0, byStatus: {}, byProvider: {}, autoCommitted: 0 };
  for (const i of this.items.values()) { if (orgId && i.orgId !== orgId) continue; c.total++; c.byStatus[i.status] = (c.byStatus[i.status] || 0) + 1; c.byProvider[i.summary.provider] = (c.byProvider[i.summary.provider] || 0) + 1; if (i.autoCommitted) c.autoCommitted++; }
  return c;
};
// Export is OFF for personal data by default. Personal columns need owner role, the org flag allowPrivateExport, and are audited.
const csvCell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
Inbox.prototype.exportCsv = function ({ uid, orgId, includePrivate = false }) {
  const role = this._role(uid, orgId); this._flag(orgId);
  if (!ROLES_REVIEW.includes(role)) throw new Denied('role_cannot_export');
  if (includePrivate && (role !== 'owner' || !this.flags.allowPrivateExport(orgId))) throw new Denied('private_export_not_allowed');
  const cols = ['id', 'provider', 'kind', 'direction', 'amountMinor', 'feeMinor', 'status'].concat(includePrivate ? ['counterpartyName', 'counterpartyPhone', 'walletPhone', 'reference'] : []);
  const rows = [...this.items.values()].filter(i => i.orgId === orgId).map(i => cols.map(c => csvCell(c in i.summary ? i.summary[c] : c in i ? i[c] : i.private && i.private[c])).join(','));
  this._log({ action: 'export', uid, orgId, includePrivate, rows: rows.length });
  return cols.join(',') + '\n' + rows.join('\n') + '\n';
};
// Retention: inbox records older than the retention window are deleted, and the audit keeps ids only.
// A Matched record is deleted too; its accounting link id goes into the audit so the entry can still be traced.
Inbox.prototype.purgeExpired = function ({ now = Date.now(), retentionDays = DEFAULT_RETENTION_DAYS } = {}) {
  const cutoff = now - retentionDays * 86400000;
  const removed = { total: 0, byStatus: {}, ids: [] };
  const gone = [];
  for (const [id, it] of this.items) {
    const t = Date.parse(it.summary && it.summary.receivedAt);
    const born = Number.isFinite(t) ? t : it.createdAt;
    if (born > cutoff) continue;
    removed.total++; removed.ids.push(id);
    removed.byStatus[it.status] = (removed.byStatus[it.status] || 0) + 1;
    gone.push({ id, matchedOpId: it.matchedOpId || null });
    this.items.delete(id);
  }
  for (const [k, id] of this.idem) if (!this.items.has(id)) this.idem.delete(k);
  if (removed.total) this._log({ action: 'purge_expired', retentionDays, total: removed.total, byStatus: removed.byStatus,
    ids: removed.ids, matched: gone.filter(g => g.matchedOpId).map(g => ({ id: g.id, op: g.matchedOpId })) }); // ids only
  return removed;
};
// Delete on request: the personal block is erased and the transaction summary stays, because the shop's
// records are the shop's business data. Reason is a code, never free text, so nothing personal reaches the audit.
Inbox.prototype.erasePrivate = function ({ uid, orgId, id, reason = 'owner_request' }) {
  const role = this._role(uid, orgId); this._flag(orgId);
  if (!ROLES_REVIEW.includes(role)) throw new Denied('role_cannot_erase');
  if (!ERASE_REASONS.includes(reason)) throw new Denied('bad_reason');
  const it = this.items.get(id);
  if (!it || it.orgId !== orgId) throw new Denied('not_found');
  const had = !!it.private;
  it.private = null; it.privateErasedAt = Date.now();
  this._log({ action: 'erase_private', uid, orgId, id, reason, hadPrivate: had });
  return { id, erased: had };
};
module.exports = { Inbox, Denied, STATES, RESERVED, DEFAULT_RETENTION_DAYS, AUTO_ACTOR, AUTO_REASON_CODES, sameTransaction };
