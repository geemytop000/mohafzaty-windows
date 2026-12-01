'use strict';
const crypto = require('crypto');
const { validatePack, LIMITS } = require('./rules');
// Canonical JSON so signing is stable. Only the PUBLIC key ever ships with the app.
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
function signPack(pack, privateKey) {
  const body = canon(pack);
  return { pack, digest: sha(body), signature: crypto.sign(null, Buffer.from(body), privateKey).toString('base64') };
}
// Returns { ok, errors, pack }. Unsigned, modified, oversized or invalid packs are rejected.
function verifyPack(envelope, publicKey) {
  try {
    if (!envelope || !envelope.pack || !envelope.signature) return { ok: false, errors: ['unsigned'] };
    const body = canon(envelope.pack);
    if (body.length > LIMITS.maxPackBytes) return { ok: false, errors: ['too_large'] };
    if (sha(body) !== envelope.digest) return { ok: false, errors: ['digest_mismatch'] };
    if (!crypto.verify(null, Buffer.from(body), publicKey, Buffer.from(envelope.signature, 'base64'))) return { ok: false, errors: ['bad_signature'] };
    const errs = validatePack(envelope.pack);
    return errs.length ? { ok: false, errors: errs } : { ok: true, errors: [], pack: envelope.pack };
  } catch (e) { return { ok: false, errors: ['verify_error'] }; }
}
// Keeps the last valid pack; a bad update never replaces it. rollback() returns to the previous valid one.
class PackManager {
  constructor(publicKey) { this.publicKey = publicKey; this.history = []; }
  get current() { return this.history[this.history.length - 1] || null; }
  install(envelope) {
    const r = verifyPack(envelope, this.publicKey);
    if (!r.ok) return r;
    if (this.current && r.pack.version <= this.current.version) return { ok: false, errors: ['not_newer'] };
    this.history.push(r.pack); return r;
  }
  rollback() { if (this.history.length > 1) { this.history.pop(); return true; } return false; }
}
module.exports = { canon, signPack, verifyPack, PackManager };
