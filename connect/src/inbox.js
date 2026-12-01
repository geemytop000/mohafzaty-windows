'use strict';
const crypto = require('crypto');
// Incoming Transactions Inbox. Completely separate from the ledger: this module has no ledger access
// and never touches balances, profit, commissions or journal entries.
const STATES = ['New', 'Pending Review', 'Conflict', 'Reviewed', 'Matched', 'Rejected'];
const RESERVED = ['Approved', 'Posted', 'Reversed']; // need a separate approval phase; refused here
const ROLES_REVIEW = ['owner', 'reviewer'];
class Denied extends Error { constructor(code) { super(code); this.code = code; } }

// membership(uid, orgId) must come from a trusted server-side source (never from the client payload).
class Inbox {
  constructor({ membership, flags, orgSalts = {} }) {
    this.membership = membership; this.flags = flags; this.orgSalts = orgSalts;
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
      for (const o of this.items.values()) {
        if (o.orgId !== orgId) continue;
        if (item.summary.refHash && o.summary.refHash === item.summary.refHash && o.summary.kind === item.summary.kind) { item.status = 'Conflict'; item.conflict = { reason: 'same_reference', with: o.id }; break; }
        // No reference number: the balance after the transaction (stored only as a salted hash) is the next best hint.
        if (!item.summary.refHash && !o.summary.refHash && item.summary.balanceHash && o.summary.balanceHash === item.summary.balanceHash
          && o.summary.amountMinor === item.summary.amountMinor && o.summary.provider === item.summary.provider && o.summary.counterpartyLast4 === item.summary.counterpartyLast4) { item.status = 'Conflict'; item.conflict = { reason: 'possible_duplicate', with: o.id }; break; }
        if (!item.summary.refHash && o.summary.amountMinor === item.summary.amountMinor && o.summary.provider === item.summary.provider
          && o.summary.occurredAt && o.summary.occurredAt === item.summary.occurredAt && o.summary.kind === item.summary.kind) { item.status = 'Conflict'; item.conflict = { reason: 'possible_duplicate', with: o.id }; break; }
      }
      this.items.set(item.id, item); this.idem.set(ik, item.id);
      this._log({ action: 'submit', uid, orgId, id: item.id, status: item.status }); // ids only, never names, numbers or references
      return { id: item.id, status: item.status, conflict: item.conflict };
    });
  }
  // Personal data is shown only to owner and reviewer of THIS org. Staff see the non-identifying summary.
  _view(item, role) { const v = JSON.parse(JSON.stringify(item)); if (!ROLES_REVIEW.includes(role)) delete v.private; return v; }
  list({ uid, orgId, status, q, sort = 'receivedAt', page = 1, pageSize = 20 }) {
    const role = this._role(uid, orgId); this._flag(orgId);
    let rows = [...this.items.values()].filter(i => i.orgId === orgId);
    if (status) rows = rows.filter(i => i.status === status);
    if (q) rows = rows.filter(i => [i.summary.provider, i.summary.kind, i.summary.walletLast4].join(' ').includes(q));
    rows.sort((a, b) => sort === 'amount' ? b.summary.amountMinor - a.summary.amountMinor : String(b.summary.receivedAt).localeCompare(String(a.summary.receivedAt)));
    return { total: rows.length, rows: rows.slice((page - 1) * pageSize, page * pageSize).map(i => this._view(i, role)) };
  }
  // Review decision with optimistic concurrency: a second reviewer holding a stale version is rejected.
  decide({ uid, orgId, id, expectedVersion, decision, matchedOpId, note }) {
    return this._atomic(() => {
      const role = this._role(uid, orgId); this._flag(orgId);
      if (!ROLES_REVIEW.includes(role)) throw new Denied('role_cannot_review');
      if (RESERVED.includes(decision)) throw new Denied('phase_not_approved');
      const map = { review: 'Reviewed', reject: 'Rejected', match: 'Matched' };
      const next = map[decision]; if (!next) throw new Denied('bad_decision');
      const item = this.items.get(id);
      if (!item || item.orgId !== orgId) throw new Denied('not_found'); // cross-org ids look absent
      if (item.version !== expectedVersion) throw new Denied('version_conflict');
      if (decision === 'match' && !matchedOpId) throw new Denied('matched_op_required');
      item.decisions.push({ by: uid, from: item.status, to: next, note: String(note || '').slice(0, 200), at: Date.now() });
      item.status = next; item.version++; if (decision === 'match') item.matchedOpId = String(matchedOpId); if (item.conflict) item.conflict.resolved = true;
      this._log({ action: 'decide', uid, orgId, id, to: next });
      return { id, status: next, version: item.version };
    });
  }
}
// Aggregates for the platform (Admin Center) are counts only. This function cannot return personal data by construction.
Inbox.prototype.operationalCounts = function (orgId) {
  const c = { total: 0, byStatus: {}, byProvider: {} };
  for (const i of this.items.values()) { if (orgId && i.orgId !== orgId) continue; c.total++; c.byStatus[i.status] = (c.byStatus[i.status] || 0) + 1; c.byProvider[i.summary.provider] = (c.byProvider[i.summary.provider] || 0) + 1; }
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
module.exports = { Inbox, Denied, STATES, RESERVED };
