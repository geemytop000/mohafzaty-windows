'use strict';
const crypto = require('crypto');
const { normalizeDigits, amountToMinor } = require('./digits');
const { isSensitive } = require('./redact');
const { LIMITS } = require('./rules');
const X = require('./extract');
const compiled = new WeakMap();
function compile(pack) {
  if (!compiled.has(pack)) compiled.set(pack, pack.rules.map(r => ({ r, re: new RegExp(r.pattern, 'u') })));
  return compiled.get(pack);
}
const CAIRO_OFFSET = '+02:00'; // Egypt has used DST since 2023; the fixed offset is a known simplification, see docs.
const p2 = n => String(n).padStart(2, '0');
/**
 * A date from a message, worked out instead of assumed. The parts are tried in the two orders a wallet SMS
 * really uses — day-month-year (01-12-26) and year-month-day (26-12-01) — and a four-digit part decides it:
 * first is ISO, last is day-month-year. Whichever reading lands near the moment the message arrived wins;
 * a reading that would put the record years away is refused. A wrong date on a record is worse than no date.
 */
function toIso(date, time, receivedAt) {
  if (!date) return null;
  const m = normalizeDigits(date).match(/^(\d{1,4})[\/-](\d{1,2})[\/-](\d{1,4})$/);
  if (!m) return null;
  const a = m[1], b = m[2], c = m[3];
  const cands = a.length === 4 ? [[a, b, c]]
    : c.length === 4 ? [[c, b, a]]
    : [['20' + c, b, a], ['20' + a, b, c]];
  const t = time ? normalizeDigits(time).match(/^(\d{1,2}):(\d{2})/) : null;
  if (t && (Number(t[1]) > 23 || Number(t[2]) > 59)) return null;
  const hhmm = t ? p2(t[1]) + ':' + t[2] : '00:00';
  const DAY = 24 * 60 * 60 * 1000;
  const ref = receivedAt ? Date.parse(receivedAt) : NaN;
  let best = null, bestGap = Infinity;
  for (const [y, mo, d] of cands) {
    if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) continue;
    if (Number(y) < 2000 || Number(y) > 2100) continue;
    if (Number(d) > new Date(Date.UTC(Number(y), Number(mo), 0)).getUTCDate()) continue;   // 31 February is not a date
    const iso = `${y}-${p2(mo)}-${p2(d)}T${hhmm}:00${CAIRO_OFFSET}`;
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) continue;                                   // a day the month does not have
    if (Number.isFinite(ref) && (at < ref - 400 * DAY || at > ref + 7 * DAY)) continue;
    const gap = Number.isFinite(ref) ? Math.abs(at - ref) : 0;
    if (gap < bestGap) { best = iso; bestGap = gap; }
  }
  return best;
}
const last4 = s => { const d = normalizeDigits(s || '').replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : null; };
// refHash: salted per organisation so the raw reference number is never stored or logged.
function refHash(ref, salt) { return ref ? crypto.createHmac('sha256', salt).update(normalizeDigits(ref).replace(/\s/g, '')).digest('hex').slice(0, 32) : null; }

const salt2 = s => s + ':balance';
// The counterparty number is compared across records as a salted hash, so "known number" checks never need
// the number itself. Same key contract as refHash: the salt is the HMAC key.
const cpHash = (p, salt) => (p ? refHash(p, salt + ':counterparty') : null);
const clean = (v, max) => (v == null ? null : String(v).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || null);
const phone = v => { const d = normalizeDigits(v || '').replace(/\D/g, ''); return d.length >= 8 && d.length <= 15 ? d : null; };
const band = c => (c >= 90 ? 'high' : c >= 60 ? 'review' : 'low');

// Exact template path: signed rule packs. Highest confidence, never tolerant.
function templateParse(t, pack, { receivedAt, orgSalt }) {
  for (const { r, re } of compile(pack)) {
    const m = t.match(re); if (!m) continue;
    const g = {}; for (const [k, i] of Object.entries(r.groups)) g[k] = m[i];
    const amountMinor = amountToMinor(g.amount || '');
    if (amountMinor === null || amountMinor <= 0) continue;
    const feeMinor = g.fee ? amountToMinor(g.fee) : null;
    const occurredAt = toIso(g.date, g.time, receivedAt);
    const balanceOk = g.balance ? amountToMinor(g.balance) !== null : false;
    let conf = r.baseConfidence || 70;
    if (occurredAt) conf += 10; if (g.ref) conf += 10; if (g.wallet) conf += 5; if (balanceOk) conf += 0;
    if (!occurredAt) conf -= 10;
    conf = Math.max(0, Math.min(100, conf));
    return { status: 'parsed', summary: {
      provider: r.provider, kind: r.kind, direction: r.direction, // direction (money flow) is separate from any accounting category
      amountMinor, feeMinor, currency: 'EGP', walletLast4: last4(g.wallet), counterpartyLast4: last4(g.counterparty),
      occurredAt, receivedAt, confidence: conf, confidenceBand: band(conf),
      balanceHash: g.balance && balanceOk ? refHash(String(amountToMinor(g.balance)), salt2(orgSalt)) : null,
      ruleId: r.id, ruleVersion: pack.version, refHash: refHash(g.ref, orgSign(orgSalt)),
      counterpartyHash: cpHash(phone(g.counterparty), orgSign(orgSalt)), scamFlags: X.scamSignals(t) },
      private: { counterpartyName: clean(g.name, 60), counterpartyPhone: phone(g.counterparty), walletPhone: phone(g.wallet),
        reference: g.ref ? normalizeDigits(g.ref).replace(/\s/g, '').slice(0, 40) : null } };
  }
  return null;
}

// Tolerance path: no template matched, so read the fields off signals instead of dropping the message.
// Capped at 89 confidence: a tolerant parse can never reach the high band and can never post anything by itself.
function tolerantParse(t, pack, { receivedAt, orgSalt, sender }) {
  const mask = X.promoMask(t);
  const verb = X.verbs(t)[0] || null;
  let amountMinor = null, amountFromVerb = false;
  if (verb) {
    const seg = t.slice(verb.end, verb.end + 70);
    for (const a of X.amounts(seg)) if (!X.masked(verb.end + a.start, mask)) { amountMinor = a.minor; amountFromVerb = true; break; }
  }
  if (!amountMinor) {
    const cands = X.amounts(t).filter(a => !X.masked(a.start, mask));
    if (cands.length === 1) amountMinor = cands[0].minor;
  }
  if (!amountMinor || amountMinor <= 0) return { status: 'unknown', reason: 'no_amount' };
  const provider = X.providerFromSender(sender) || X.providerFromText(t);
  const ref = X.refNumber(t);
  const dt = X.dateTime(t);
  const occurredAt = dt.date ? toIso(dt.date[0] + '-' + dt.date[1] + '-' + dt.date[2], dt.time ? dt.time[0] + ':' + dt.time[1] : null, receivedAt) : null;
  const balance = X.amountAfterLabel(t, X.BALANCE_LABEL, mask);
  const fee = X.amountAfterLabel(t, X.FEE_LABEL, mask);
  const counterparty = X.labeledPhone(t, X.COUNTERPARTY_LABELS);
  const wallet = X.labeledPhone(t, X.WALLET_LABELS);
  // Two independent signals before we call it a transaction; one alone is a guess.
  const signals = [!!provider, !!verb, !!ref, balance !== null, !!counterparty || !!wallet, !!occurredAt].filter(Boolean).length;
  // An amount that sits right after a money verb is itself strong evidence; anything weaker needs a second signal.
  if (signals < 2 && !(verb && amountFromVerb)) return { status: 'unknown', reason: 'weak_signals' };
  const kind = verb ? verb.kind : 'unknown';
  const direction = verb ? verb.direction : 'none';
  let conf = 45 + (provider ? 15 : 0) + (verb ? 10 : 0) + (ref ? 10 : 0) + (occurredAt ? 10 : 0) + (counterparty || wallet ? 5 : 0) + (balance !== null ? 5 : 0);
  conf = Math.min(89, conf); if (kind === 'unknown' || direction === 'none') conf = Math.min(55, conf);
  return { status: 'parsed', summary: {
    provider: provider || 'unknown', kind, direction, amountMinor, feeMinor: fee, currency: 'EGP',
    walletLast4: last4(wallet), counterpartyLast4: last4(counterparty), occurredAt, receivedAt,
    confidence: conf, confidenceBand: band(conf),
    balanceHash: balance !== null ? refHash(String(balance), salt2(orgSalt)) : null,
    ruleId: 'tolerant', ruleVersion: pack.version, refHash: refHash(ref, orgSign(orgSalt)),
    counterpartyHash: cpHash(phone(counterparty), orgSign(orgSalt)), scamFlags: X.scamSignals(t) },
    private: { counterpartyName: clean(X.nameAfterLabel(t), 60), counterpartyPhone: phone(counterparty), walletPhone: phone(wallet),
      reference: ref ? String(ref).slice(0, 40) : null } };
}
const orgSign = s => s; // keeps the salt contract explicit at both call sites

// Returns { status: 'blocked'|'unknown'|'parsed', summary?, private? }.
// summary: non-identifying fields, safe for counts and the shop's list for staff.
// private: customer personal data (name, full numbers, raw reference). It belongs ONLY in the shop's own inbox record.
// The whole message text is never returned or stored.
function parseMessage(text, pack, opts) {
  const { receivedAt, orgSalt, tolerant = true, sender = null } = opts || {};
  if (typeof text !== 'string' || !text.trim()) return { status: 'unknown', reason: 'empty' };
  if (text.length > LIMITS.maxInput) return { status: 'unknown', reason: 'too_long' };
  if (isSensitive(text)) return { status: 'blocked', reason: 'sensitive' };
  const t = X.normalizeText(text);
  // A failed, cancelled or pending event is not a completed movement, even if an amount matches a rule.
  const outcome = t.slice(0, 140);
  if (/^(?:فشل|تعذر|لم يتم|جاري|جار |قيد التنفيذ|تم إلغاء|تم الغاء|pending|failed|cancelled|canceled)\s|(?:العملية|التحويل|transaction|transfer)\s+(?:فشلت|فشل|معلق|ملغى|قيد التنفيذ|failed|pending|cancelled|canceled)/iu.test(outcome)) {
    return {status:'blocked', reason:'not_completed'};
  }
  const receipt = X.beforeMarketing(t);
  if (!receipt.text) return {status:'unknown', reason:'promotional'};
  const finishReceipt = parsed => {
    if (receipt.marketing) parsed.summary.scamFlags = X.scamSignals(t);
    const reported = X.reportedBalance(receipt.text);
    if (reported !== null && ['in','out'].includes(parsed.summary.direction)) {
      parsed.private.balanceAfterMinor = reported;
    }
    return parsed;
  };
  const exact = templateParse(receipt.text, pack, { receivedAt, orgSalt });
  if (exact) return finishReceipt(exact);
  if (!tolerant) return { status: 'unknown', reason: 'no_template' };
  const result = tolerantParse(receipt.text, pack, { receivedAt, orgSalt, sender });
  if (result.status === 'parsed') return finishReceipt(result);
  if (receipt.marketing) return {status:'unknown', reason:'promotional'};
  const verifiedProvider = X.providerFromSender(sender);
  const verb = X.verbs(t)[0];
  const financialContext = verb && verb.start < 36 && (X.refNumber(t) || X.BALANCE_LABEL.test(t));
  if (verifiedProvider && financialContext && !X.promoMask(t).length) {
    return {status:'unknown', reason:'financial_template', reviewProvider:verifiedProvider};
  }
  return result;
}
module.exports = { parseMessage, refHash };
