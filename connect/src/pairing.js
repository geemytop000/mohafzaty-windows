'use strict';
const crypto = require('crypto');
// QR pairing: the shop's screen shows a one-time code, the phone scans it and becomes a bound device.
// The code is stored hashed, expires in minutes, works once, and a bound device can be revoked from the
// shop side at any moment. Nothing personal travels in the QR: it carries the code only, and the shop
// name the phone shows afterwards comes back from the server, never from the code itself.
const { Denied } = require('./inbox');

const TTL_MS = 10 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I: a person may have to read it out
const CODE_LEN = 20;
const PAYLOAD_PREFIX = 'mohafzatypro://pair';
const MAX_FAILED_PER_WINDOW = 10;
const FAIL_WINDOW_MS = 10 * 60 * 1000;

function newCode(randomBytes = crypto.randomBytes) {
  const b = randomBytes(CODE_LEN);
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return s;
}
const normalize = code => String(code || '').trim().toUpperCase();
const hashCode = code => crypto.createHash('sha256').update(normalize(code)).digest('hex');

// The exact string a QR encodes. A camera app that opens it is harmless: redeeming needs a signed-in app.
function payload(code) { return PAYLOAD_PREFIX + '?v=1&c=' + normalize(code); }
function parsePayload(text) {
  const s = String(text || '').trim();
  if (!s.startsWith(PAYLOAD_PREFIX)) return null;
  const m = s.match(/[?&]c=([A-Z2-9]+)/);
  if (!m || m[1].length !== CODE_LEN) return null;
  for (const ch of m[1]) if (!CODE_ALPHABET.includes(ch)) return null;
  return m[1];
}

class Pairing {
  constructor({ now = () => Date.now(), ttlMs = TTL_MS, randomBytes = crypto.randomBytes } = {}) {
    Object.assign(this, { now, ttlMs, randomBytes });
    this.codes = new Map();   // codeHash -> record
    this.devices = new Map(); // orgId -> Map(deviceId -> device)
    this.fails = new Map();   // uid -> [timestamps]
  }
  _org(orgId) { if (!this.devices.has(orgId)) this.devices.set(orgId, new Map()); return this.devices.get(orgId); }

  // Only the owner or a reviewer of the shop may mint a code.
  create({ orgId, orgName, byUid, role }) {
    if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_pair');
    const code = newCode(this.randomBytes);
    const rec = { orgId, orgName: orgName || null, codeHash: hashCode(code), createdAt: this.now(),
      expiresAt: this.now() + this.ttlMs, createdBy: byUid, usedAt: null, usedBy: null, revokedAt: null };
    this.codes.set(rec.codeHash, rec);
    // Old codes for the same org stop working the moment a new one is shown: one live code at a time.
    for (const [h, r] of this.codes) if (r.orgId === orgId && h !== rec.codeHash && !r.usedAt) r.revokedAt = this.now();
    return { code, expiresAt: rec.expiresAt, payload: payload(code) };
  }

  _guard(uid) {
    const t = this.now();
    const list = (this.fails.get(uid) || []).filter(x => t - x < FAIL_WINDOW_MS);
    this.fails.set(uid, list);
    if (list.length >= MAX_FAILED_PER_WINDOW) throw new Denied('too_many_attempts');
  }
  _fail(uid) { const l = this.fails.get(uid) || []; l.push(this.now()); this.fails.set(uid, l); }

  // The phone redeems the scanned code. One code, one device, once.
  redeem({ code, uid, label }) {
    if (!uid) throw new Denied('unauthenticated');
    this._guard(uid);
    const h = hashCode(code);
    const rec = this.codes.get(h);
    if (!rec) { this._fail(uid); throw new Denied('unknown_code'); }
    if (rec.revokedAt) { this._fail(uid); throw new Denied('code_revoked'); }
    if (rec.usedAt) { this._fail(uid); throw new Denied('code_used'); }
    if (rec.expiresAt <= this.now()) { this._fail(uid); throw new Denied('code_expired'); }
    const org = this._org(rec.orgId);
    const existing = org.get(uid);
    const device = { deviceId: uid, label: String(label || 'هاتف').slice(0, 40), pairedAt: this.now(),
      revokedAt: null, revokedBy: null, codeHash: h };
    org.set(uid, device);
    rec.usedAt = this.now(); rec.usedBy = uid;
    return { orgId: rec.orgId, orgName: rec.orgName, deviceId: uid, pairedAt: device.pairedAt,
      alreadyPaired: !!(existing && !existing.revokedAt) };
  }

  // The shop side lists its devices (labels and dates only, never the code) and can revoke one.
  listDevices({ orgId, role }) {
    if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_pair');
    return [...this._org(orgId).values()].map(d => ({ deviceId: d.deviceId, label: d.label,
      pairedAt: d.pairedAt, revokedAt: d.revokedAt }));
  }
  revoke({ orgId, deviceId, byUid, role }) {
    if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_pair');
    const d = this._org(orgId).get(deviceId);
    if (!d) throw new Denied('not_found');
    d.revokedAt = this.now(); d.revokedBy = byUid;
    return { deviceId, revokedAt: d.revokedAt };
  }
  // What the phone asks after a restart: is my binding still good?
  deviceStatus({ orgId, deviceId }) {
    const d = this._org(orgId).get(deviceId);
    if (!d) return { bound: false, reason: 'unknown_device' };
    if (d.revokedAt) return { bound: false, reason: 'revoked', revokedAt: d.revokedAt };
    return { bound: true, deviceId: d.deviceId, label: d.label, pairedAt: d.pairedAt };
  }
}

module.exports = { Pairing, TTL_MS, CODE_LEN, PAYLOAD_PREFIX, newCode, hashCode, payload, parsePayload };
