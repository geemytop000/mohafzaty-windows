'use strict';
const crypto = require('crypto');
// QR pairing: the shop's screen shows a one-time code, the phone scans it and becomes a bound device.
// The code is stored hashed, expires in minutes, works once, and a bound device can be revoked from the
// shop side at any moment. Nothing personal travels in the QR: it carries the code only, and the shop
// name the phone shows afterwards comes back from the server, never from the code itself.
const { Denied } = require('./inbox');

const TTL_MS = 10 * 60 * 1000;
const CODE_LEN = 32;   // 32 lowercase hex chars = 128 random bits, the same shape ui/firebaseApi.js mints
const PAYLOAD_PREFIX = 'mohafzatypro://pair';
const MAX_FAILED_PER_WINDOW = 10;
const FAIL_WINDOW_MS = 10 * 60 * 1000;

function newCode(randomBytes = crypto.randomBytes) {
  return Buffer.from(randomBytes(CODE_LEN / 2)).toString('hex');
}
const normalize = code => String(code || '').trim().toLowerCase();
const hashCode = code => crypto.createHash('sha256').update(normalize(code)).digest('hex');

// The exact string a QR encodes, the same shape the Firebase shop screen makes: the shop id, the one-time code and
// the project id. The phone has the public web config bundled and refuses a QR for any other project.
const CODE_RE = /^[0-9a-f]{32}$/;
const ORG_RE = /^[A-Za-z0-9_-]{1,64}$/;
function payload(code, { orgId, config } = {}) {
  const c = config || {};
  return JSON.stringify({ v: 1, org: orgId, code: String(code).trim().toLowerCase(), project: c.projectId });
}
function parsePayload(text) {
  let o;
  try { o = JSON.parse(String(text || '').trim()); } catch (e) { return null; }
  if (!o || o.v !== 1 || !ORG_RE.test(String(o.org || '')) || !CODE_RE.test(String(o.code || ''))) return null;
  if (typeof o.project !== 'string' || !o.project) return null;
  return { orgId: o.org, code: o.code, projectId: o.project };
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
  create({ orgId, orgName, byUid, role, config }) {
    if (role !== 'owner' && role !== 'reviewer') throw new Denied('role_cannot_pair');
    const code = newCode(this.randomBytes);
    const rec = { orgId, orgName: orgName || null, codeHash: hashCode(code), createdAt: this.now(),
      expiresAt: this.now() + this.ttlMs, createdBy: byUid, usedAt: null, usedBy: null, revokedAt: null };
    this.codes.set(rec.codeHash, rec);
    // Old codes for the same org stop working the moment a new one is shown: one live code at a time.
    for (const [h, r] of this.codes) if (r.orgId === orgId && h !== rec.codeHash && !r.usedAt) r.revokedAt = this.now();
    return { code, expiresAt: rec.expiresAt, payload: payload(code, { orgId, orgName, config }) };
  }

  _guard(uid) {
    const t = this.now();
    const list = (this.fails.get(uid) || []).filter(x => t - x < FAIL_WINDOW_MS);
    this.fails.set(uid, list);
    if (list.length >= MAX_FAILED_PER_WINDOW) throw new Denied('too_many_attempts');
  }
  _fail(uid) { const l = this.fails.get(uid) || []; l.push(this.now()); this.fails.set(uid, l); }

  // The phone redeems the scanned code. One code, one device, once.
  redeem({ code, uid, label, expectedOrgId }) {
    if (!uid) throw new Denied('unauthenticated');
    this._guard(uid);
    const h = hashCode(code);
    const rec = this.codes.get(h);
    if (expectedOrgId !== undefined && (!rec || rec.orgId !== expectedOrgId)) {
      this._fail(uid);
      throw new Denied('pairing_not_allowed');
    }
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
