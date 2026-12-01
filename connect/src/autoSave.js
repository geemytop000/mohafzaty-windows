'use strict';
// Auto-save: a per-organisation setting, off by default.
// It removes the manual review step only for the narrow case that is already the safest: a signed template,
// high confidence, an amount under the cap the owner set, the movement kinds the owner allowed, a counterparty
// this shop has already reviewed, no scam signal and no conflict. Everything else goes to review.
// It never decides by itself which messages are safe, and it never reaches the ledger.
const { Denied } = require('./inbox');

const POLICY_VERSION = 'autosave-v1';
// The wording the owner accepts. The UI renders these strings verbatim and stores the version with the
// acceptance, so a later change to the text is visible as a new version and needs a fresh acceptance.
const COPY = {
  version: POLICY_VERSION,
  title: 'الحفظ التلقائي للرسائل',
  body: [
    'لو شغّلت الخيار ده، هنحفظ بعض الرسائل تلقائيًا من غير ما تراجعها بنفسك.',
    'اللي بيتحفظ تلقائيًا: الرسائل اللي جاية من قالب معروف، بثقة 90 أو أكتر، بمبلغ مش أكبر من الحد اللي انت تحدده، ومن نوع الحركة اللي تختاره.',
    'اللي بيروح للمراجعة على طول: أي رسالة بقراءة غير مؤكدة، أو ثقة أقل من 90، أو مبلغ أكبر من الحد، أو من رقم لسه ما اتعاملتش معاه، أو فيها رابط مع طلب ضغط، أو طلب بيانات أو أكواد.',
    'اللي بيتحجب دايمًا: رسائل الأكواد والأرقام السرية، والرسائل المشبوهة. ده مش بيتغير بتشغيل الخيار.',
    'المسؤولية: بتوافق إنك المسؤول عن أي رسالة نصب تتسجل تلقائيًا، لأن النظام مش بيتأكد من مصدر الرسالة نفسه. أي سجل محفوظ تلقائيًا تقدر تراجعه وتلغيه في أي وقت، والإلغاء بيتسجل باسمك في سجل التدقيق.',
  ],
  subLine: 'الحد الأقصى للمبلغ: [ 5000 ] جنيه · الحركة المسموحة: [ استلام فقط / استلام وصادر ] · من الأرقام المعروفة فقط: [ مفعّل / مقفول ]',
  accept: 'أوافق وأشغّل الحفظ التلقائي',
  back: 'رجوع',
};

const DEFAULTS = {
  amountCapMinor: 500000,        // 5,000 EGP
  directions: ['in'],            // incoming only
  knownNumbersOnly: true,
  dailyCountCap: 20,
  dailyAmountCapMinor: 2000000,  // 20,000 EGP
};
const DIRECTION_CHOICES = [['in'], ['in', 'out']];
const MAX_CAP_MINOR = 100000000; // 1,000,000 EGP: a sanity ceiling, not a product limit

function validSetting(patch) {
  const out = {};
  if ('amountCapMinor' in patch) {
    const v = patch.amountCapMinor;
    if (!Number.isSafeInteger(v) || v <= 0 || v > MAX_CAP_MINOR) throw new Denied('bad_setting');
    out.amountCapMinor = v;
  }
  if ('directions' in patch) {
    const v = patch.directions;
    if (!Array.isArray(v) || !DIRECTION_CHOICES.some(c => c.length === v.length && c.every(d => v.includes(d)))) throw new Denied('bad_setting');
    out.directions = v.slice();
  }
  if ('knownNumbersOnly' in patch) {
    if (typeof patch.knownNumbersOnly !== 'boolean') throw new Denied('bad_setting');
    out.knownNumbersOnly = patch.knownNumbersOnly;
  }
  if ('dailyCountCap' in patch) {
    const v = patch.dailyCountCap;
    if (!Number.isSafeInteger(v) || v <= 0 || v > 10000) throw new Denied('bad_setting');
    out.dailyCountCap = v;
  }
  if ('dailyAmountCapMinor' in patch) {
    const v = patch.dailyAmountCapMinor;
    if (!Number.isSafeInteger(v) || v <= 0 || v > MAX_CAP_MINOR * 100) throw new Denied('bad_setting');
    out.dailyAmountCapMinor = v;
  }
  return out;
}

// Gate order matters: the first gate that fails is the reason the record went to review, and that reason is
// what the owner sees. Cheapest and most decisive checks come first.
function evaluate({ orgId, summary, known, usage, conflict, flags }) {
  const fail = gate => ({ allow: false, gate });
  if (!flags || !flags.connectEnabled(orgId)) return fail('org_flag_off');
  if (conflict) return fail('conflict');
  if (!summary) return fail('no_summary');
  if (summary.ruleId === 'tolerant') return fail('tolerant_rule');
  if (summary.kind === 'unknown' || summary.direction === 'none') return fail('unknown_kind');
  if (summary.confidenceBand !== 'high' || !(Number(summary.confidence) >= 90)) return fail('low_confidence');
  if (summary.provider === 'unknown') return fail('unknown_provider');
  if (!Number.isSafeInteger(summary.amountMinor) || summary.amountMinor <= 0) return fail('amount_not_positive');
  if (summary.scamFlags && summary.scamFlags.length) return fail('scam_guard');
  return null;
}

class AutoSave {
  constructor({ flags, defaults = {} } = {}) {
    this.flags = flags; this.defaults = Object.assign({}, DEFAULTS, defaults);
    this.store = new Map(); this.audit = []; this.now = () => Date.now();
  }
  copy() { return JSON.parse(JSON.stringify(COPY)); }
  // A fresh org has the setting off and no acceptance on record.
  get(orgId) {
    const stored = this.store.get(orgId) || {};
    return Object.assign({ enabled: false, acceptedBy: null, acceptedAt: null, policyVersion: null, amountCapMinor: this.defaults.amountCapMinor,
      directions: this.defaults.directions.slice(), knownNumbersOnly: this.defaults.knownNumbersOnly,
      dailyCountCap: this.defaults.dailyCountCap, dailyAmountCapMinor: this.defaults.dailyAmountCapMinor }, stored,
      { directions: (stored.directions || this.defaults.directions).slice() });
  }
  _log(a) { this.audit.push(Object.assign({ at: this.now() }, a)); }
  // Turning it on is an act with a name and a date attached: only the owner can do it, and only by accepting
  // the exact policy version the UI showed.
  enable({ uid, orgId, role, accepted, policyVersion, patch = {} }) {
    if (role !== 'owner') throw new Denied('role_cannot_configure');
    if (!this.flags || !this.flags.connectEnabled(orgId)) throw new Denied('feature_disabled');
    if (accepted !== true) throw new Denied('acceptance_required');
    if (policyVersion !== POLICY_VERSION) throw new Denied('policy_version_mismatch');
    const settings = validSetting(patch || {});
    const prev = this.get(orgId);
    const next = Object.assign({}, prev, settings, { enabled: true, acceptedBy: uid, acceptedAt: this.now(), policyVersion: POLICY_VERSION });
    this.store.set(orgId, next);
    this._log({ action: 'autosave_enable', uid, orgId, policyVersion: POLICY_VERSION, amountCapMinor: next.amountCapMinor,
      directions: next.directions, knownNumbersOnly: next.knownNumbersOnly, dailyCountCap: next.dailyCountCap, dailyAmountCapMinor: next.dailyAmountCapMinor });
    return this.get(orgId);
  }
  // Turning it off is one action, allowed to the owner and to a reviewer, and it keeps the acceptance record.
  disable({ uid, orgId, role }) {
    if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_configure');
    if (!this.flags || !this.flags.connectEnabled(orgId)) throw new Denied('feature_disabled');
    const next = Object.assign(this.get(orgId), { enabled: false });
    this.store.set(orgId, next);
    this._log({ action: 'autosave_disable', uid, orgId });
    return this.get(orgId);
  }
  // The per-record decision. Pure: it reads the settings and the record and answers allow or a gate name.
  decide({ orgId, summary, known, usage, conflict }) {
    const setting = this.get(orgId);
    if (!setting.enabled) return { allow: false, gate: 'setting_disabled' };
    const early = evaluate({ orgId, summary, known, usage, conflict, flags: this.flags });
    if (early) return early;
    if (!setting.directions.includes(summary.direction)) return { allow: false, gate: 'direction_not_allowed' };
    if (summary.amountMinor > setting.amountCapMinor) return { allow: false, gate: 'amount_above_cap' };
    if (setting.knownNumbersOnly) {
      if (!summary.counterpartyHash || !known || !known.has(summary.counterpartyHash)) return { allow: false, gate: 'unknown_counterparty' };
    }
    const used = usage || { count: 0, amountMinor: 0 };
    if (used.count >= setting.dailyCountCap) return { allow: false, gate: 'daily_count_cap' };
    if (used.amountMinor + summary.amountMinor > setting.dailyAmountCapMinor) return { allow: false, gate: 'daily_amount_cap' };
    return { allow: true, gate: 'allowed', policyVersion: setting.policyVersion, amountCapMinor: setting.amountCapMinor };
  }
}

module.exports = { AutoSave, COPY, POLICY_VERSION, DEFAULTS, evaluate, validSetting };
