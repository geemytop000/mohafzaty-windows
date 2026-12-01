'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { AutoSave, COPY, POLICY_VERSION } = require('../src/autoSave');
const { Inbox, Denied } = require('../src/inbox');
const { Flags } = require('../src/flags');
const { parseMessage } = require('../src/parse');
const { createApp } = require('../server/app');

const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete pack._note;
const KNOWN = 'a'.repeat(32), OTHER = 'b'.repeat(32);
const members = { owner: { orgId: 'demo', role: 'owner' }, reviewer: { orgId: 'demo', role: 'reviewer' }, staff: { orgId: 'demo', role: 'staff' } };
const membership = (uid, orgId) => (members[uid] && members[uid].orgId === orgId ? members[uid].role : null);

function setup({ enabled = true, patch = {} } = {}) {
  const flags = new Flags({ orgs: ['demo'] });
  const autoSave = new AutoSave({ flags });
  const inbox = new Inbox({ membership, flags, autoSave });
  if (enabled) autoSave.enable({ uid: 'owner', orgId: 'demo', role: 'owner', accepted: true, policyVersion: POLICY_VERSION, patch });
  return { flags, autoSave, inbox };
}
let seq = 0;
const key = () => 'k' + (++seq);
function summary(over = {}) {
  return Object.assign({ provider: 'vodafone_cash', kind: 'receive', direction: 'in', amountMinor: 10000, feeMinor: null, currency: 'EGP',
    walletLast4: '5678', counterpartyLast4: '5678', occurredAt: '2026-12-01T14:30:00+02:00', receivedAt: '2026-12-01T12:31:00+02:00',
    confidence: 100, confidenceBand: 'high', balanceHash: null, ruleId: 'vf-receive-sms-1', ruleVersion: 1, refHash: null,
    counterpartyHash: KNOWN, scamFlags: [] }, over);
}
// A number becomes known the way a real one does: a person reviews a record from it first.
async function knownNumber(inbox, hash = KNOWN) {
  const r = await inbox.submit({ uid: 'staff', orgId: 'demo', idempotencyKey: key(), summary: summary({ counterpartyHash: hash, amountMinor: 3000 }) });
  assert.equal(r.status, 'Pending Review');
  await inbox.decide({ uid: 'owner', orgId: 'demo', id: r.id, expectedVersion: 1, decision: 'review' });
}
const submit = (inbox, over = {}, uid = 'staff') => inbox.submit({ uid, orgId: 'demo', deviceId: 'd1', idempotencyKey: key(), summary: summary(over),
  private: { counterpartyName: 'عميل تجريبي', counterpartyPhone: '01012345678', walletPhone: '01099998888', reference: '9988776' } });

test('auto-save: a fresh organisation saves nothing automatically', async () => {
  const { inbox, autoSave } = setup({ enabled: false });
  assert.equal(autoSave.get('demo').enabled, false);
  const r = await submit(inbox, {});
  assert.equal(r.status, 'Pending Review');
  const item = inbox.items.get(r.id);
  assert.equal(item.autoCommitted, undefined);
  assert.equal(item.autoGate, 'setting_disabled');
  assert.equal(inbox.audit.some(a => a.action === 'auto_commit'), false);
});

test('auto-save: only the owner can turn it on, and only by accepting this exact policy version', async () => {
  const { autoSave } = setup({ enabled: false });
  assert.throws(() => autoSave.enable({ uid: 'reviewer', orgId: 'demo', role: 'reviewer', accepted: true, policyVersion: POLICY_VERSION }), e => e.code === 'role_cannot_configure');
  assert.throws(() => autoSave.enable({ uid: 'owner', orgId: 'demo', role: 'owner', accepted: false, policyVersion: POLICY_VERSION }), e => e.code === 'acceptance_required');
  assert.throws(() => autoSave.enable({ uid: 'owner', orgId: 'demo', role: 'owner', accepted: true, policyVersion: 'old-copy' }), e => e.code === 'policy_version_mismatch');
  assert.throws(() => autoSave.enable({ uid: 'owner', orgId: 'demo', role: 'owner', accepted: true, policyVersion: POLICY_VERSION, patch: { amountCapMinor: -1 } }), e => e.code === 'bad_setting');
  assert.throws(() => autoSave.enable({ uid: 'owner', orgId: 'demo', role: 'owner', accepted: true, policyVersion: POLICY_VERSION, patch: { directions: ['sideways'] } }), e => e.code === 'bad_setting');
  const s = autoSave.enable({ uid: 'owner', orgId: 'demo', role: 'owner', accepted: true, policyVersion: POLICY_VERSION, patch: { amountCapMinor: 500000 } });
  assert.equal(s.enabled, true); assert.equal(s.acceptedBy, 'owner'); assert.equal(s.policyVersion, POLICY_VERSION); assert.ok(s.acceptedAt);
  const log = autoSave.audit.find(a => a.action === 'autosave_enable');
  assert.equal(log.uid, 'owner'); assert.equal(log.policyVersion, POLICY_VERSION); assert.equal(log.amountCapMinor, 500000);
  assert.equal(JSON.stringify(autoSave.audit).includes('01012345678'), false);
  // Turning it off keeps the acceptance on record and is open to a reviewer too.
  const off = autoSave.disable({ uid: 'reviewer', orgId: 'demo', role: 'reviewer' });
  assert.equal(off.enabled, false); assert.equal(off.acceptedBy, 'owner');
  assert.ok(autoSave.audit.some(a => a.action === 'autosave_disable' && a.uid === 'reviewer'));
});

test('auto-save: the approved wording is stored with the engine and does not drift', () => {
  assert.equal(COPY.title, 'الحفظ التلقائي للرسائل');
  assert.equal(COPY.body[0], 'لو شغّلت الخيار ده، هنحفظ بعض الرسائل تلقائيًا من غير ما تراجعها بنفسك.');
  assert.equal(COPY.body[1].includes('بثقة 90 أو أكتر'), true);
  assert.equal(COPY.body[2].includes('أو من رقم لسه ما اتعاملتش معاه'), true);
  assert.equal(COPY.body[3].includes('رسائل الأكواد والأرقام السرية'), true);
  assert.equal(COPY.body[4].includes('بتوافق إنك المسؤول عن أي رسالة نصب'), true);
  assert.equal(COPY.subLine.includes('[ 5000 ]'), true);
  assert.equal(COPY.accept, 'أوافق وأشغّل الحفظ التلقائي');
  assert.equal(COPY.version, POLICY_VERSION);
  assert.equal(COPY.body.length, 5);
});

test('auto-save: a record that passes every gate is saved, marked and audited', async () => {
  const { inbox } = setup();
  await knownNumber(inbox);
  const r = await submit(inbox, { amountMinor: 12000 });
  assert.equal(r.status, 'Reviewed');
  const item = inbox.items.get(r.id);
  assert.equal(item.autoCommitted, true); assert.equal(item.autoGate, 'allowed'); assert.equal(item.autoPolicyVersion, POLICY_VERSION);
  const log = inbox.audit.find(a => a.action === 'auto_commit' && a.id === r.id);
  assert.ok(log); assert.equal(log.gate, 'allowed'); assert.equal(log.ruleId, 'vf-receive-sms-1');
  // The audit carries ids and gate names only: never a name, a phone number or a reference.
  const dump = JSON.stringify(inbox.audit);
  for (const leak of ['01012345678', '01099998888', '9988776', 'عميل تجريبي']) assert.equal(dump.includes(leak), false, leak);
});

test('auto-save gates: each one sends the record to review and names itself', async () => {
  const cases = [
    ['tolerant_rule', { ruleId: 'tolerant', confidence: 89, confidenceBand: 'review' }],
    ['low_confidence', { confidence: 85, confidenceBand: 'review' }],
    ['unknown_kind', { kind: 'unknown', direction: 'none' }],
    ['unknown_provider', { provider: 'unknown' }],
    ['amount_not_positive', { amountMinor: 0 }],
    ['direction_not_allowed', { direction: 'out', kind: 'send' }],
    ['amount_above_cap', { amountMinor: 500001 }],
    ['scam_guard', { scamFlags: ['link_with_click'] }],
    ['unknown_counterparty', { counterpartyHash: OTHER }],
  ];
  for (const [gate, over] of cases) {
    const { inbox } = setup();
    await knownNumber(inbox);
    const r = await submit(inbox, over);
    const item = inbox.items.get(r.id);
    assert.equal(item.autoCommitted, undefined, gate);
    assert.equal(item.autoGate, gate, gate + ' -> ' + item.autoGate);
    assert.equal(item.status === 'Reviewed' && !item.autoCommitted, false);
  }
});

test('auto-save gates: a conflict never auto-saves, and the duplicate stays for a human', async () => {
  const { inbox } = setup();
  await knownNumber(inbox);
  const first = await submit(inbox, { refHash: 'r'.repeat(32) });
  assert.equal(first.status, 'Reviewed');
  const second = await submit(inbox, { refHash: 'r'.repeat(32) });
  assert.equal(second.status, 'Conflict');
  assert.equal(inbox.items.get(second.id).autoGate, 'conflict');
  assert.equal(inbox.items.get(second.id).autoCommitted, undefined);
});

test('auto-save gates: the daily count and amount caps pause it and send the rest to review', async () => {
  const count = setup({ patch: { dailyCountCap: 2 } });
  await knownNumber(count.inbox);
  // Distinct references keep the dedupe engine out of the way; this test is about the daily caps.
  const a = await submit(count.inbox, { refHash: 'r1' + 'x'.repeat(30) });
  const b = await submit(count.inbox, { refHash: 'r2' + 'x'.repeat(30) });
  const c = await submit(count.inbox, { refHash: 'r3' + 'x'.repeat(30) });
  assert.equal(count.inbox.items.get(a.id).autoCommitted, true);
  assert.equal(count.inbox.items.get(b.id).autoCommitted, true);
  assert.equal(count.inbox.items.get(c.id).autoCommitted, undefined);
  assert.equal(count.inbox.items.get(c.id).autoGate, 'daily_count_cap');

  const amount = setup({ patch: { dailyAmountCapMinor: 25000 } });
  await knownNumber(amount.inbox);
  const x = await submit(amount.inbox, { amountMinor: 20000, refHash: 'r4' + 'x'.repeat(30) });
  const y = await submit(amount.inbox, { amountMinor: 20000, refHash: 'r5' + 'x'.repeat(30) });
  assert.equal(amount.inbox.items.get(x.id).autoCommitted, true);
  assert.equal(amount.inbox.items.get(y.id).autoGate, 'daily_amount_cap');
});

test('auto-save gates: the setting is per organisation and the flag still rules', async () => {
  const { inbox, flags, autoSave } = setup();
  await knownNumber(inbox);
  // A different org with the flag on but no acceptance of its own saves nothing.
  flags.orgs.add('other');
  assert.equal(autoSave.get('other').enabled, false);
  // Killing the Connect flag stops auto-save even though the setting is on.
  flags.kill = true;
  const r = await inbox.submit({ uid: 'staff', orgId: 'demo', idempotencyKey: key(), summary: summary() }).catch(e => e);
  assert.ok(r instanceof Denied && r.code === 'feature_disabled');
  flags.kill = false;
});

test('auto-save: an auto-saved record is reversible with a reason code, and the reversal is audited', async () => {
  const { inbox } = setup();
  await knownNumber(inbox);
  const r = await submit(inbox, {});
  const item = inbox.items.get(r.id);
  assert.equal(item.autoCommitted, true);
  const out = await inbox.decide({ uid: 'owner', orgId: 'demo', id: r.id, expectedVersion: item.version, decision: 'reject', reasonCode: 'scam_suspected' });
  assert.equal(out.status, 'Rejected');
  const after = inbox.items.get(r.id);
  assert.equal(after.autoCommitted, true); // it stays marked as auto-saved, so the trail is honest
  assert.ok(after.autoReversedAt); assert.equal(after.autoReversedBy, 'owner');
  const log = inbox.audit.find(a => a.action === 'auto_reversal');
  assert.equal(log.reasonCode, 'scam_suspected'); assert.equal(log.id, r.id);
  await assert.rejects(() => inbox.decide({ uid: 'owner', orgId: 'demo', id: r.id, expectedVersion: after.version, decision: 'reject', reasonCode: 'free text here' }), e => e.code === 'bad_reason_code');
  // The personal block can still be erased after the reversal.
  const erased = inbox.erasePrivate({ uid: 'owner', orgId: 'demo', id: r.id, reason: 'owner_request' });
  assert.equal(erased.erased, true);
});

test('auto-save: the "saved automatically" view and the counts see auto records only', async () => {
  const { inbox } = setup();
  await knownNumber(inbox);
  const auto = await submit(inbox, {});
  const manual = await submit(inbox, { counterpartyHash: OTHER });
  const list = inbox.list({ uid: 'owner', orgId: 'demo', auto: true });
  assert.equal(list.total, 1); assert.equal(list.rows[0].id, auto.id);
  const all = inbox.list({ uid: 'owner', orgId: 'demo' });
  assert.equal(all.total >= 2, true);
  assert.ok(all.rows.some(r => r.id === manual.id));
  assert.equal(inbox.operationalCounts('demo').autoCommitted, 1);
  // Staff never see the personal block, auto-saved or not.
  const staffView = inbox.list({ uid: 'staff', orgId: 'demo', auto: true });
  assert.equal('private' in staffView.rows[0], false);
});

test('auto-save: OTP and PIN messages are still blocked, and a credential request is never saved automatically', async () => {
  const { inbox } = setup();
  await knownNumber(inbox);
  for (const t of ['كود التحقق 123456', 'Your OTP is 998877', 'الرقم السري 1234'])
    assert.equal(parseMessage(t, pack, { receivedAt: 'x', orgSalt: 'demo' }).status, 'blocked', t);
  const r = await submit(inbox, { scamFlags: ['asks_for_credentials'] });
  assert.equal(inbox.items.get(r.id).autoGate, 'scam_guard');
  assert.equal(inbox.items.get(r.id).autoCommitted, undefined);
});

test('auto-save: the parser marks a link-plus-click message as a scam signal, field-level only', () => {
  const msg = 'تم استلام مبلغ 500.00 جنيه من رقم 01012345678 المسجل بإسم عميل تجريبي على رقم محفظتك 01099998888 رصيدك الحالي: 9000.00 جنيه تاريخ العملية: 01-12-2026 14:30 رقم العملية 5544332 اضغط هنا https://vodafone-cash.top/claim';
  const r = parseMessage(msg, pack, { receivedAt: '2026-12-01T12:31:00+02:00', orgSalt: 'demo' });
  assert.equal(r.status, 'parsed');
  // This wording has no signed template, so it lands in the tolerant band, which can never auto-save anyway.
  assert.equal(r.summary.ruleId, 'tolerant');
  assert.ok(r.summary.confidence <= 89);
  assert.deepEqual(r.summary.scamFlags, ['link_with_click']);
  assert.ok(r.summary.counterpartyHash && r.summary.counterpartyHash.length === 32);
  assert.equal(JSON.stringify(r.summary).includes('https://'), false);
});

test('auto-save: settings routes are flag-gated, owner-only and serve the exact approved copy', async () => {
  const tokens = new Map([['tok-owner', 'owner'], ['tok-staff', 'staff']]);
  const app = createApp({ members, tokens, orgs: ['demo'] });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const base = 'http://127.0.0.1:' + port;
  const call = (p, o = {}, token = 'tok-owner') => fetch(base + p, Object.assign({ headers: Object.assign({ authorization: 'Bearer ' + token }, o.body ? { 'content-type': 'application/json' } : {}) }, o));
  try {
    const got = await (await call('/api/settings/autosave')).json();
    assert.deepEqual(got.copy, COPY);
    assert.equal(got.settings.enabled, false);
    const staffTry = await call('/api/settings/autosave', { method: 'POST', body: JSON.stringify({ enabled: true, accepted: true, policyVersion: POLICY_VERSION }) }, 'tok-staff');
    assert.equal(staffTry.status, 403);
    const noAccept = await call('/api/settings/autosave', { method: 'POST', body: JSON.stringify({ enabled: true, policyVersion: POLICY_VERSION }) });
    assert.equal(noAccept.status, 400); assert.equal((await noAccept.json()).error, 'acceptance_required');
    const ok = await call('/api/settings/autosave', { method: 'POST', body: JSON.stringify({ enabled: true, accepted: true, policyVersion: POLICY_VERSION, amountCapMinor: 500000, directions: ['in'], knownNumbersOnly: true }) });
    assert.equal(ok.status, 200); assert.equal((await ok.json()).settings.enabled, true);
    const me = await (await call('/api/me')).json();
    assert.equal(me.flags.autoSave, true);
    const off = await call('/api/settings/autosave', { method: 'POST', body: JSON.stringify({ enabled: false }) });
    assert.equal((await off.json()).settings.enabled, false);
  } finally {
    app.server.closeAllConnections(); app.server.close();
  }
});
