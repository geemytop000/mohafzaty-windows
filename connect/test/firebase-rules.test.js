'use strict';
// Security rules, tested against the Firestore emulator with the real rules file: the personal block is
// owner/reviewer only, expired records are invisible to every client, and no client writes anything.
// Run via: npm run test:firebase.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  test('rules tests need the emulator (npm run test:firebase)', () => assert.ok(true));
  return;
}
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, collection, getDocs } = require('firebase/firestore');

const RULES = fs.readFileSync(path.join(__dirname, '../firebase/firestore.rules'), 'utf8');
const NOW = Date.now();
const FUTURE = new Date(NOW + 20 * 86400000);
const PAST = new Date(NOW - 1);

let env;
test.before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-mohafzaty', firestore: { rules: RULES } });
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'orgs/demo'), { name: 'demo', flags: { connect: true }, retentionDays: 30 });
    await setDoc(doc(db, 'orgs/demo/members/u-owner'), { role: 'owner' });
    await setDoc(doc(db, 'orgs/demo/members/u-rev'), { role: 'reviewer' });
    await setDoc(doc(db, 'orgs/demo/members/u-staff'), { role: 'staff' });
    await setDoc(doc(db, 'orgs/other/members/u-other'), { role: 'owner' });
    await setDoc(doc(db, 'orgs/demo/items/tx1'), { status: 'New', summary: { provider: 'vodafone_cash' }, hasPrivate: true, expiresAt: FUTURE });
    await setDoc(doc(db, 'orgs/demo/items/tx1/private/block'), { counterpartyName: 'Test User One' });
    await setDoc(doc(db, 'orgs/demo/items/txold'), { status: 'New', summary: {}, hasPrivate: false, expiresAt: PAST });
    await setDoc(doc(db, 'orgs/demo/settings/autosave'), { enabled: false });
    await setDoc(doc(db, 'orgs/demo/audit/e1'), { action: 'submit', id: 'tx1' });
    await setDoc(doc(db, 'orgs/demo/devices/d1'), { tokenHash: 'x' });
    await setDoc(doc(db, 'users/u-owner'), { orgId: 'demo', role: 'owner' });
    await setDoc(doc(db, 'users/u-staff'), { orgId: 'demo', role: 'staff' });
  });
});
test.after(() => env && env.cleanup());

const as = uid => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();

test('rules: roles read what they should and nothing more', async () => {
  await assertSucceeds(getDoc(doc(as('u-owner'), 'orgs/demo/items/tx1')));
  await assertSucceeds(getDoc(doc(as('u-owner'), 'orgs/demo/items/tx1/private/block')));
  await assertSucceeds(getDoc(doc(as('u-rev'), 'orgs/demo/items/tx1/private/block')));
  await assertFails(getDoc(doc(as('u-staff'), 'orgs/demo/items/tx1/private/block'))); // personal block: staff never
  await assertSucceeds(getDoc(doc(as('u-staff'), 'orgs/demo/items/tx1')));
  await assertFails(getDoc(doc(anon(), 'orgs/demo/items/tx1')));
  await assertFails(getDoc(doc(as('u-outsider'), 'orgs/demo/items/tx1')));
  await assertFails(getDoc(doc(as('u-owner'), 'orgs/other'))); // demo owner is not a member of other
  await assertFails(getDoc(doc(as('u-owner'), 'orgs/other/items/any')));
});

test('rules: retention hides expired records from every client', async () => {
  await assertFails(getDoc(doc(as('u-owner'), 'orgs/demo/items/txold')));
  await assertFails(getDoc(doc(as('u-rev'), 'orgs/demo/items/txold')));
  await assertFails(getDoc(doc(as('u-staff'), 'orgs/demo/items/txold')));
});

test('rules: no client writes anything, anywhere', async () => {
  await assertFails(setDoc(doc(as('u-owner'), 'orgs/demo/items/tx9'), { status: 'New' }));
  await assertFails(setDoc(doc(as('u-owner'), 'orgs/demo/items/tx1/private/block'), { x: 1 }));
  await assertFails(setDoc(doc(as('u-owner'), 'orgs/demo/settings/autosave'), { enabled: true }));
  await assertFails(setDoc(doc(as('u-owner'), 'orgs/demo/audit/e2'), { action: 'x' }));
  await assertFails(setDoc(doc(as('u-owner'), 'orgs/demo/members/u-staff'), { role: 'owner' }));
  await assertFails(setDoc(doc(as('u-owner'), 'users/u-staff'), { orgId: 'demo', role: 'owner' }));
});

test('rules: settings and audit reads follow role; devices and idem are never readable', async () => {
  await assertSucceeds(getDoc(doc(as('u-staff'), 'orgs/demo/settings/autosave')));
  await assertSucceeds(getDoc(doc(as('u-owner'), 'orgs/demo/audit/e1')));
  await assertSucceeds(getDoc(doc(as('u-rev'), 'orgs/demo/audit/e1')));
  await assertFails(getDoc(doc(as('u-staff'), 'orgs/demo/audit/e1')));
  await assertFails(getDoc(doc(as('u-owner'), 'orgs/demo/devices/d1')));
  await assertFails(getDocs(collection(as('u-owner'), 'orgs/demo/idem')));
});

test('rules: the users pointer is self-only', async () => {
  await assertSucceeds(getDoc(doc(as('u-owner'), 'users/u-owner')));
  await assertFails(getDoc(doc(as('u-owner'), 'users/u-staff')));
});
