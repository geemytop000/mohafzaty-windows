'use strict';
// Seeds the demo org into Firestore. Works against the emulator (FIRESTORE_EMULATOR_HOST set) or the
// real project (GOOGLE_APPLICATION_CREDENTIALS pointing at a service-account key).
// Prints each generated secret exactly once; nothing secret is written anywhere but Firestore.
//
// Usage:
//   node scripts/seed-demo.js --org demo --owner-email owner@example.com [--device-label "Mohamed phone"]
//   node scripts/seed-demo.js --org demo --no-users --device-label "phone"
const crypto = require('crypto');
const path = require('path');
const admin = require('firebase-admin');
const { makeStore, hash } = require('../firebase/functions/store');
const { parseMessage } = require('../src/parse');

const args = process.argv.slice(2);
function opt(name, dflt) { const i = args.indexOf('--' + name); return i === -1 ? dflt : args[i + 1]; }
const ORG = opt('org', 'demo');
const OWNER_EMAIL = opt('owner-email', null);
const REVIEWER_EMAIL = opt('reviewer-email', null);
const DEVICE_LABEL = opt('device-label', 'owner phone');
const WITH_ITEMS = args.includes('--demo-items');
const NO_USERS = args.includes('--no-users');

admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-mohafzaty' });
const db = admin.firestore();
const store = makeStore(db);

(async () => {
  const t = Date.now();
  await db.doc(`orgs/${ORG}`).set({
    name: ORG === 'demo' ? 'المتجر التجريبي' : ORG,
    flags: { connect: true, privateExport: false },
    retentionDays: 30, createdAt: t,
  }, { merge: true });
  await db.doc(`orgs/${ORG}/settings/autosave`).set({ enabled: false }, { merge: true });

  const passwords = [];
  async function ensureUser(email, role) {
    if (!email) return;
    let uid;
    try { uid = (await admin.auth().getUserByEmail(email)).uid; }
    catch (e) {
      const password = crypto.randomBytes(9).toString('base64url');
      uid = (await admin.auth().createUser({ email, password, emailVerified: false })).uid;
      passwords.push({ email, role, password });
    }
    await db.doc(`orgs/${ORG}/members/${uid}`).set({ role, email, addedAt: t }, { merge: true });
    await db.doc(`users/${uid}`).set({ orgId: ORG, role, email }, { merge: true });
    return uid;
  }
  if (!NO_USERS) {
    await ensureUser(OWNER_EMAIL, 'owner');
    await ensureUser(REVIEWER_EMAIL, 'reviewer');
  }

  // One device token for the phone upload path. The raw token is printed here once and only its hash is stored.
  const deviceToken = crypto.randomBytes(24).toString('hex');
  const deviceId = 'dev-' + crypto.randomBytes(4).toString('hex');
  await db.doc(`orgs/${ORG}/devices/${deviceId}`).set({
    tokenHash: hash(deviceToken), label: DEVICE_LABEL, addedAt: t, disabled: false,
  });

  if (WITH_ITEMS) {
    // Synthetic samples only: the same fixtures the tests use, never a real message.
    const pack = JSON.parse(require('fs').readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
    delete pack._note;
    const { RECV } = { RECV: 'تم استلام مبلغ 2400 جنيه من رقم 01000000001 المسجل بإسم Test User One على رقم محفظتك 01000000002 رصيدك الحالي: 6810.35 جنيه تاريخ العملية: 01-12-26 10:15 رقم العملية: 026000000003' };
    const { summaryKey } = require('../src/key');
    const r = parseMessage(RECV, pack, { receivedAt: new Date().toISOString(), orgSalt: 'demo-org-salt' });
    if (r.status === 'parsed') {
      const out = await store.submit({ orgId: ORG, deviceId, idempotencyKey: summaryKey(r.summary, 'demo-org-salt'),
        summary: r.summary, priv: r.private });
      console.log('demo item:', JSON.stringify(out));
    }
  }

  console.log('seeded org:', ORG);
  console.log('device id:', deviceId, '| label:', DEVICE_LABEL);
  console.log('DEVICE TOKEN (shown once, store it in the app setup screen):', deviceToken);
  for (const p of passwords) console.log('user created:', p.email, '(' + p.role + ') password (shown once):', p.password);
  process.exit(0);
})().catch(e => { console.error('seed failed:', e.message); process.exit(1); });
