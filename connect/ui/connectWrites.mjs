// Builds the Firestore documents for one submitted record. Pure: no SDK, no network. The web app, the
// tests and (in Java) the phone all write the same set in ONE atomic batch, and the security rules check it.
// Markers: { __serverTime: true } = server timestamp; { __ts: ms } = a timestamp at that instant.
export const SERVER_TIME = { __serverTime: true };
const DAY = 86400000;
// Up to 30 days, never more: the rules refuse an expiry later than server time + 30 days, and a phone clock
// that runs ahead must not push it over, so the client takes 10 minutes off.
export const RETENTION_MS = 30 * DAY - 10 * 60000;
export const POLICY_VERSION = 'autosave-v1';

export const utcDayId = (ms) => { const d = new Date(ms); return String(d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate()); };

// The same gates as src/autoSave.js, evaluated by the client; the rules re-check every one of them.
export function autoGate({ settings, summary, known, usage, conflict }) {
  if (!settings || settings.enabled !== true || settings.policyVersion !== POLICY_VERSION) return 'setting_disabled';
  if (conflict) return 'conflict';
  if (summary.ruleId === 'tolerant') return 'tolerant_rule';
  if (summary.kind === 'unknown' || summary.direction === 'none') return 'unknown_kind';
  if (summary.confidenceBand !== 'high' || !(Number(summary.confidence) >= 90)) return 'low_confidence';
  if (summary.provider === 'unknown') return 'unknown_provider';
  if (summary.scamFlags && summary.scamFlags.length) return 'scam_guard';
  if (!settings.directions.includes(summary.direction)) return 'direction_not_allowed';
  if (summary.amountMinor > settings.amountCapMinor) return 'amount_above_cap';
  if (settings.knownNumbersOnly && !(summary.counterpartyHash && known)) return 'unknown_counterparty';
  const u = usage || { count: 0, amountMinor: 0 };
  if (u.count + 1 > settings.dailyCountCap) return 'daily_count_cap';
  if (u.amountMinor + summary.amountMinor > settings.dailyAmountCapMinor) return 'daily_amount_cap';
  return 'allowed';
}

// ctx: { orgId, uid, key (64 hex), summary, priv, nowMs, settings, known (bool: counterparty is known),
//        usage ({count, amountMinor} for today or null), refTaken (itemId already holding this ref, or null), allowAuto }
export function buildSubmit(ctx) {
  const { orgId, uid, key, summary, priv, nowMs, settings, usage, refTaken } = ctx;
  for (const k of ['rawText', 'text', 'body']) if (k in summary) throw new Error('raw_text_not_allowed');
  const base = 'orgs/' + orgId;
  const expiresAt = { __ts: nowMs + RETENTION_MS };
  const balance = priv?.balanceAfterMinor;
  const allowBalance = ctx.walletQr === true && Number.isSafeInteger(balance) && balance >= 0 && balance <= 100000000000;
  const hasPrivate = allowBalance || !!priv && ['counterpartyName','counterpartyPhone','walletPhone','reference']
    .some(key => typeof priv[key] === 'string' && priv[key] !== '');
  const ref = summary.refHash ? summary.refHash + '_' + summary.kind : null;
  const cleanSummary = {};
  for (const [k, v] of Object.entries(summary)) if (v !== undefined) cleanSummary[k] = v;
  let status = 'Pending Review', conflict = null, decisions = [], autoCommitted = false, autoGate = 'review', autoPolicyVersion = null;
  let useUsage = false;
  if (refTaken) {
    status = 'Conflict'; autoGate = 'conflict';
    conflict = { with: refTaken, reason: 'same_reference', strength: 'strong', evidence: 'refHash' };
  } else if (ctx.allowAuto !== false && ctx.walletQr === true && !/^[a-f0-9]{32}$/.test(summary.refHash || '')) {
    autoGate = 'missing_reference';
  } else if (ctx.allowAuto !== false) {
    const gate = autoGate_(ctx);
    autoGate = gate;
    if (gate === 'allowed') {
      status = 'Reviewed'; autoCommitted = true; autoPolicyVersion = POLICY_VERSION; useUsage = true;
      decisions = [{ by: 'auto-save', from: 'Pending Review', to: 'Reviewed', at: nowMs, note: 'auto-save', reasonCode: null }];
    }
  }
  const docs = [];
  docs.push({ path: base + '/items/' + key, create: true, data: {
    orgId, deviceUid: uid, version: 1, status, conflict, matchedOpId: null, duplicateOf: null, duplicates: [],
    decisions, autoCommitted, autoGate, autoPolicyVersion, idemKey: key, summary: cleanSummary, hasPrivate,
    privateErasedAt: null, receivedAtMs: nowMs, createdAt: SERVER_TIME, expiresAt } });
  if (hasPrivate) docs.push({ path: base + '/items/' + key + '/private/block', create: true, data: {
    counterpartyName: priv.counterpartyName == null ? null : priv.counterpartyName,
    counterpartyPhone: priv.counterpartyPhone == null ? null : priv.counterpartyPhone,
    walletPhone: priv.walletPhone == null ? null : priv.walletPhone,
    reference: priv.reference == null ? null : priv.reference,
    ...(allowBalance ? {balanceAfterMinor:balance} : {}) } });
  docs.push({ path: base + '/expiry/' + key, create: true, data: { expiresAt, hasPrivate, refKey: ref && !refTaken ? ref : null } });
  docs.push({ path: base + '/audit/' + key + '_1', create: true, data: {
    uid, at: SERVER_TIME, orgId, action: autoCommitted ? 'auto_commit' : 'submit', id: key, status, gate: autoGate,
    ruleId: summary.ruleId || null, policyVersion: autoPolicyVersion } });
  if (ref && !refTaken) docs.push({ path: base + '/refs/' + ref, create: true, data: { itemId: key, expiresAt } });
  if (useUsage) {
    const u = usage || { count: 0, amountMinor: 0 };
    docs.push({ path: base + '/usage/' + utcDayId(nowMs), create: !usage, data: {
      count: u.count + 1, amountMinor: u.amountMinor + summary.amountMinor, lastItemId: key } });
  }
  return { docs, status, autoGate };
}
function autoGate_(ctx) { return autoGate({ settings: ctx.settings, summary: ctx.summary, known: ctx.known, usage: ctx.usage, conflict: false }); }
