'use strict';
// Declarative rule packs. Rules are data only: regex source strings with limits, never code.
const ENGINE_VERSION = 1;
const LIMITS = { maxInput: 1000, maxPatternLen: 300, maxRules: 200, maxPackBytes: 100000 };
const KINDS = ['receive', 'send', 'withdraw', 'deposit', 'fee', 'cancel', 'refund'];
const DIRECTIONS = ['in', 'out', 'none'];
const PROVIDERS = ['vodafone_cash', 'orange_cash', 'etisalat_cash', 'we_pay'];
// Reject patterns with nested quantifiers or backreferences (ReDoS shapes).
function patternIsSafe(src) {
  if (typeof src !== 'string' || src.length === 0 || src.length > LIMITS.maxPatternLen) return false;
  if (/\\[1-9]/.test(src)) return false;
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/.test(src)) return false;
  if (/\(\?[=!<]/.test(src)) return false;
  try { new RegExp(src, 'u'); } catch (e) { return false; }
  return true;
}
function validatePack(pack) {
  const errs = [];
  if (!pack || typeof pack !== 'object') return ['not_object'];
  if (!Number.isInteger(pack.version) || pack.version < 1) errs.push('bad_version');
  if (!(pack.engineMin <= ENGINE_VERSION && ENGINE_VERSION <= pack.engineMax)) errs.push('engine_incompatible');
  if (!Array.isArray(pack.rules) || pack.rules.length === 0 || pack.rules.length > LIMITS.maxRules) errs.push('bad_rules');
  else pack.rules.forEach((r, i) => {
    if (!PROVIDERS.includes(r.provider)) errs.push(`rule${i}:provider`);
    if (!KINDS.includes(r.kind)) errs.push(`rule${i}:kind`);
    if (!DIRECTIONS.includes(r.direction)) errs.push(`rule${i}:direction`);
    if (!patternIsSafe(r.pattern)) errs.push(`rule${i}:pattern`);
    if (!r.id || typeof r.id !== 'string') errs.push(`rule${i}:id`);
    const allowed = ['amount', 'fee', 'wallet', 'counterparty', 'balance', 'sender', 'ref', 'date', 'time'];
    if (!r.groups || Object.keys(r.groups).some(k => !allowed.includes(k))) errs.push(`rule${i}:groups`);
  });
  return errs;
}
module.exports = { ENGINE_VERSION, LIMITS, KINDS, PROVIDERS, patternIsSafe, validatePack };
