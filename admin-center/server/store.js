'use strict';
// MOCK store with synthetic data. Same interface to be implemented by a Firebase Admin adapter.
// It holds no ledger data, balances, transactions or shop contents by design.
const FLAGS = {
  walletProConnect:   { enabled: false, rollout: 0, orgs: [], approved: true,  label: 'Wallet Pro Connect' },
  manualSharing:      { enabled: false, rollout: 0, orgs: [], approved: true,  label: 'Manual Sharing' },
  connectSync:        { enabled: false, rollout: 0, orgs: [], approved: true,  label: 'Connect Sync' },
  notificationCapture:{ enabled: false, rollout: 0, orgs: [], approved: false, label: 'Notification Capture' },
  qrPairing:          { enabled: false, rollout: 0, orgs: [], approved: false, label: 'QR Pairing' },
  accountingPosting:  { enabled: false, rollout: 0, orgs: [], approved: false, label: 'Accounting Posting' },
  interactiveDemo:    { enabled: false, rollout: 0, orgs: [], approved: true,  label: 'Interactive Demo' },
  referralSystem:     { enabled: false, rollout: 0, orgs: [], approved: true,  label: 'Referral System' },
};
function seedUsers() {
  const day = 86400000, now = Date.now(), out = [];
  const provs = [['password'], ['google.com'], ['phone'], ['password', 'google.com'], ['apple.com']];
  for (let i = 1; i <= 57; i++) {
    out.push({ uid: 'u' + i, name: 'عميل تجريبي ' + i, email: i % 11 === 0 ? '' : `demo${i}@example.test`,
      emailVerified: i % 3 !== 0, phone: i % 5 === 0 ? '+2010000' + String(1000 + i) : '',
      providers: provs[i % provs.length], createdAt: now - i * day * 1.5,
      lastSignIn: now - (i % 9) * day, disabled: i % 17 === 0, onboarded: i % 4 !== 0 });
  }
  out.push({ uid: 'u58', name: '=HYPERLINK("http://x")', email: 'evil@example.test', emailVerified: true, phone: '', providers: ['password'],
    createdAt: now, lastSignIn: now, disabled: false, onboarded: true });
  return out;
}
class MockStore {
  constructor() { this.users = seedUsers(); this.flags = JSON.parse(JSON.stringify(FLAGS)); this.audit = []; this.seq = 0; this.revoked = []; }
  async listUsers() { return this.users.map(u => Object.assign({}, u)); }
  async getUser(uid) { const u = this.users.find(x => x.uid === uid); return u ? Object.assign({}, u) : null; }
  async setDisabled(uid, disabled) { const u = this.users.find(x => x.uid === uid); u.disabled = disabled; if (disabled) this.revoked.push(uid); }
  async getFlags() { return JSON.parse(JSON.stringify(this.flags)); }
  async setFlag(key, patch) { Object.assign(this.flags[key], patch); }
  // Append-only: no update or delete method exists on purpose.
  async appendAudit(e) { const rec = Object.assign({ id: 'a' + (++this.seq), at: new Date().toISOString() }, e); this.audit.push(rec); return rec; }
  async listAudit() { return this.audit.slice().reverse(); }
  // Connect aggregates: only real sources. Not wired yet, so everything is "unavailable".
  async connectStats() { return null; }
  async subscriptionStats() { return null; } // project is free, no payment system
}
module.exports = { MockStore, FLAGS };
