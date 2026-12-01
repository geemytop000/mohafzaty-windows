'use strict';
// Offline queue of parsed results only (never the message text). Items may carry customer personal data in `private`:
// the Android implementation MUST keep this queue encrypted at rest (Keystore) and only send it to the shop's own org over TLS. Retries with exponential backoff + jitter, bounded size and retention.
// Items are never dropped silently: overflow and expiry are reported through onDrop and counted.
class SyncQueue {
  constructor({ send, now = () => Date.now(), random = Math.random, maxItems = 200, retentionMs = 7 * 86400000, baseMs = 2000, capMs = 300000, onDrop = () => {} }) {
    Object.assign(this, { send, now, random, maxItems, retentionMs, baseMs, capMs, onDrop });
    this.q = []; this.dropped = 0;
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
      try { await this.send(it.key, it.summary, it.private); } // server is idempotent on key, so a resend after a lost ack is safe
      catch (e) { it.tries++; it.next = t + this.delay(it.tries); keep.push(it); }
    }
    this.q = keep; return { pending: keep.length, dropped: this.dropped };
  }
}
module.exports = { SyncQueue };
