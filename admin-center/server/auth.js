'use strict';
const crypto = require('crypto');
// Verifier interface: verify(token) -> { uid, claims, authTime } or throws.
// Production: wrap firebase-admin verifyIdToken(token, true) (checks revocation).
// TestVerifier uses HMAC with a throwaway secret. Test keys only. Never a real key.
class TestVerifier {
  constructor(secret) { this.secret = secret; }
  sign(payload) {
    const b = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return b + '.' + crypto.createHmac('sha256', this.secret).update(b).digest('base64url');
  }
  async verify(token) {
    const [b, sig] = String(token || '').split('.');
    if (!b || !sig) throw new Error('bad token');
    const exp = crypto.createHmac('sha256', this.secret).update(b).digest('base64url');
    if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) throw new Error('bad signature');
    const p = JSON.parse(Buffer.from(b, 'base64url').toString());
    if (p.exp && p.exp * 1000 < Date.now()) throw new Error('expired');
    return { uid: p.uid, claims: p.claims || {}, authTime: p.auth_time || 0 };
  }
}
// Platform owner = custom claim platformAdmin === true. Shop owners never get it.
function isPlatformOwner(user) { return !!user && user.claims && user.claims.platformAdmin === true; }
// Sensitive actions need a recent sign-in (default 5 min).
function isRecent(user, maxSec = 300) { return Date.now() / 1000 - (user.authTime || 0) <= maxSec; }
module.exports = { TestVerifier, isPlatformOwner, isRecent };
