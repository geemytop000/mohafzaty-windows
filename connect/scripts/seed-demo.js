'use strict';
// Seeds the demo org into Firestore (Spark plan: no Cloud Functions). Works against the emulator (FIRESTORE_EMULATOR_HOST set) or the
// real project (GOOGLE_APPLICATION_CREDENTIALS pointing at a service-account key).
// Prints each generated secret exactly once; nothing secret is written anywhere but Firestore.
//
// Usage:
//   node scripts/seed-demo.js --org demo --owner-email owner@example.com [--device-label "Mohamed phone"]
//   node scripts/seed-demo.js --org demo --no-users --device-label "phone"
const crypto = require('crypto');
const path = require('path');
const admin = require('firebase-admin');

const args = process.argv.slice(2);
function opt(name, dflt) { const i = args.indexOf('--' + name); return i === -1 ? dflt : args[i + 1]; }
const ORG = opt('org', 'demo');
const OWNER_EMAIL = opt('owner-email', null);
const REVIEWER_EMAIL = opt('reviewer-email', null);
const DEVICE_LABEL = opt('device-label', 'owner phone');
const WITH_ITEMS = false;
const NO_USERS = args.includes('--no-users');

admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-mohafzaty' });
const db = admin.firestore();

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

  // A device account for the phone (email + password): the phone signs in with it and writes straight to
  // Firestore under the rules. QR pairing (a code redeemed by the phone) is the normal route; this is the manual one.
  const devEmail = 'dev-' + crypto.randomBytes(4).toString('hex') + '@devices.mohafzaty.app';
  const devPassword = crypto.randomBytes(18).toString('base64url');
  const devUid = (await admin.auth().createUser({ email: devEmail, password: devPassword })).uid;
  await db.doc(`orgs/${ORG}/members/${devUid}`).set({ role: 'device', label: DEVICE_LABEL, joinedAt: admin.firestore.FieldValue.serverTimestamp() });

  console.log('seeded org:', ORG);
  console.log('device account:', devEmail, '| label:', DEVICE_LABEL);
  console.log('DEVICE PASSWORD (shown once, goes into the app setup screen with the email):', devPassword);
  for (const p of passwords) console.log('user created:', p.email, '(' + p.role + ') password (shown once):', p.password);
  process.exit(0);
})().catch(e => { console.error('seed failed:', e.message); process.exit(1); });
