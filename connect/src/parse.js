'use strict';
const crypto = require('crypto');
const { normalizeDigits, amountToMinor } = require('./digits');
const { isSensitive } = require('./redact');
const { LIMITS } = require('./rules');
const compiled = new WeakMap();
function compile(pack) {
  if (!compiled.has(pack)) compiled.set(pack, pack.rules.map(r => ({ r, re: new RegExp(r.pattern, 'u') })));
  return compiled.get(pack);
}
const CAIRO_OFFSET = '+02:00'; // Egypt has used DST since 2023; the fixed offset is a known simplification, see docs.
function toIso(date, time) {
  if (!date) return null;
  const m = normalizeDigits(date).match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (!m) return null;
  let [_, d, mo, y] = m; if (y.length === 2) y = '20' + y;
  const t = time ? normalizeDigits(time).match(/^(\d{1,2}):(\d{2})/) : null;
  const p = n => String(n).padStart(2, '0');
  return `${y}-${p(mo)}-${p(d)}T${t ? p(t[1]) + ':' + t[2] : '00:00'}:00${CAIRO_OFFSET}`;
}
const last4 = s => { const d = normalizeDigits(s || '').replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : null; };
// refHash: salted per organisation so the raw reference number is never stored or logged.
function refHash(ref, salt) { return ref ? crypto.createHmac('sha256', salt).update(normalizeDigits(ref).replace(/\s/g, '')).digest('hex').slice(0, 32) : null; }

const salt2 = s => s + ':balance';
const clean = (v, max) => (v == null ? null : String(v).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || null);
const phone = v => { const d = normalizeDigits(v || '').replace(/\D/g, ''); return d.length >= 8 && d.length <= 15 ? d : null; };
// Returns { status: 'blocked'|'unknown'|'parsed', summary?, private? }.
// summary: non-identifying fields, safe for counts and the owner's list for staff.
// private: customer personal data (name, full numbers, raw reference). It belongs ONLY in the shop's own inbox record.
// The whole message text is never returned or stored.
function parseMessage(text, pack, { receivedAt, orgSalt }) {
  if (typeof text !== 'string' || !text.trim()) return { status: 'unknown', reason: 'empty' };
  if (text.length > LIMITS.maxInput) return { status: 'unknown', reason: 'too_long' };
  if (isSensitive(text)) return { status: 'blocked', reason: 'sensitive' };
  const t = normalizeDigits(text).replace(/\s+/g, ' ').trim();
  for (const { r, re } of compile(pack)) {
    const m = t.match(re); if (!m) continue;
    const g = {}; for (const [k, i] of Object.entries(r.groups)) g[k] = m[i];
    const amountMinor = amountToMinor(g.amount || '');
    if (amountMinor === null || amountMinor <= 0) continue;
    const feeMinor = g.fee ? amountToMinor(g.fee) : null;
    const occurredAt = toIso(g.date, g.time);
    // Balance is only used as a sanity signal. Its value is NOT stored. The sender's name ('sender') is never stored either.
    const balanceOk = g.balance ? amountToMinor(g.balance) !== null : false;
    let conf = r.baseConfidence || 70;
    if (occurredAt) conf += 10; if (g.ref) conf += 10; if (g.wallet) conf += 5; if (balanceOk) conf += 0;
    if (!occurredAt) conf -= 10;
    conf = Math.max(0, Math.min(100, conf));
    return { status: 'parsed', summary: {
      provider: r.provider, kind: r.kind, direction: r.direction, // direction (money flow) is separate from any accounting category
      amountMinor, feeMinor, currency: 'EGP', walletLast4: last4(g.wallet), counterpartyLast4: last4(g.counterparty),
      occurredAt, receivedAt, confidence: conf, confidenceBand: conf >= 90 ? 'high' : conf >= 60 ? 'review' : 'low',
      balanceHash: g.balance && balanceOk ? refHash(String(amountToMinor(g.balance)), salt2(orgSalt)) : null,
      ruleId: r.id, ruleVersion: pack.version, refHash: refHash(g.ref, orgSalt) },
      private: { counterpartyName: clean(g.name, 60), counterpartyPhone: phone(g.counterparty), walletPhone: phone(g.wallet),
        reference: g.ref ? normalizeDigits(g.ref).replace(/\s/g, '').slice(0, 40) : null } };
  }
  return { status: 'unknown', reason: 'no_template' };
}
module.exports = { parseMessage, refHash };
