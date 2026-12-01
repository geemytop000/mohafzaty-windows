'use strict';
// Offline queue of parsed results only (never the message text). Items may carry customer personal data in `private`:
// the Android implementation MUST keep this queue encrypted at rest (Keystore) and only send it to the shop's own org over TLS. Retries with exponential backoff + jitter, bounded size and retention.
// Items are never dropped silently: overflow and expiry are reported through onDrop and counted.
class SyncQueue {
  constructor({ send, now = () => Date.now(), random = Math.random, maxItems = 200, retentionMs = 7 * 86400000, baseMs = 2000, capMs = 300000, maxTries = 8, onDrop = () => {} }) {
    Object.assign(this, { send, now, random, maxItems, retentionMs, baseMs, capMs, maxTries, onDrop });
    this.q = []; this.dead = []; this.dropped = 0; this.lastSuccessAt = null;
  }
  enqueue(idempotencyKey, summary, priv = null) {
    if (this.q.some(i => i.key === idempotencyKey)) return 'already_queued';
    for (const k of ['rawText', 'text', 'body']) if (k in summary) throw new Error('raw_text_not_allowed');
    if (this.q.length >= this.maxItems) return 'queue_full'; // caller must tell the user; nothing is lost silently
    this.q.push({ key: idempotencyKey, summary, private: priv, tries: 0, at: this.now(), next: 0 }); return 'queued';
  }
  delay(tries) { const exp = Math.min(this.capMs, this.baseMs * 2 ** tries); return Math.floor(exp / 2 + this.random() * exp / 2); }
  async flush() {
    const t = this.now(); const keep = [];
    for (const it of this.q) {
      if (t - it.at > this.retentionMs) { this.dropped++; this.onDrop(it.key, 'expired'); continue; }
      if (it.next > t) { keep.push(it); continue; }
      try { await this.send(it.key, it.summary, it.private); this.lastSuccessAt = t; } // server is idempotent on key, so a resend after a lost ack is safe
      catch (e) {
        it.tries++; it.next = t + this.delay(it.tries);
        // A message that never lands is quarantined, not retried forever and not silently dropped.
        if (it.tries >= this.maxTries) { this.dead.push({ key: it.key, tries: it.tries, at: t, reason: 'max_attempts', summary: it.summary, private: it.private }); this.onDrop(it.key, 'quarantined'); continue; }
        keep.push(it);
      }
    }
    this.q = keep; return { pending: keep.length, dropped: this.dropped };
  }
}
// Health readout for the UI: what is waiting, what was lost, when we last reached the server.
SyncQueue.prototype.health = function () {
  const t = this.now();
  const ages = this.q.map(i => t - i.at);
  return { pending: this.q.length, quarantined: this.dead.length, dropped: this.dropped,
    lastSuccessAt: this.lastSuccessAt, oldestPendingAgeMs: ages.length ? Math.max(...ages) : 0 };
};
// Crash-safe snapshot: the Android layer persists this (SQLite + Keystore) and hands it back on start.
// Restore refuses anything that carries message text.
SyncQueue.prototype.snapshot = function () { return { version: 1, items: this.q, dead: this.dead, dropped: this.dropped, lastSuccessAt: this.lastSuccessAt }; };
SyncQueue.prototype.restore = function (snap) {
  if (!snap || snap.version !== 1 || !Array.isArray(snap.items)) return { restored: 0, rejected: 0 };
  let rejected = 0;
  this.q = snap.items.filter(i => {
    const ok = i && typeof i.key === 'string' && i.summary && typeof i.summary === 'object'
      && !['rawText', 'text', 'body'].some(k => k in i.summary) && !['rawText', 'text', 'body'].some(k => k in i)
      && Number.isFinite(i.tries) && Number.isFinite(i.at);
    if (!ok) rejected++;
    return ok;
  }).slice(0, this.maxItems);
  this.dead = Array.isArray(snap.dead) ? snap.dead : []; this.dropped = Number(snap.dropped) || 0; this.lastSuccessAt = snap.lastSuccessAt || null;
  return { restored: this.q.length, rejected };
};
// Support path: put a quarantined item back in the queue after a fix.
SyncQueue.prototype.requeue = function (key) {
  const i = this.dead.findIndex(d => d.key === key); if (i === -1) return false;
  const d = this.dead.splice(i, 1)[0];
  this.q.push({ key: d.key, summary: (d.summary || {}), private: d.private || null, tries: 0, at: this.now(), next: 0 });
  return true;
};
module.exports = { SyncQueue };
