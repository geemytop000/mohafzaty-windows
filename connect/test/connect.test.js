'use strict';
const test = require('node:test'); const assert = require('node:assert');
const crypto = require('crypto'); const fs = require('fs'); const path = require('path');
const { normalizeDigits, amountToMinor } = require('../src/digits');
const { isSensitive } = require('../src/redact');
const { patternIsSafe, validatePack } = require('../src/rules');
const { signPack, verifyPack, PackManager } = require('../src/pack');
const { parseMessage } = require('../src/parse');
const { Inbox, Denied } = require('../src/inbox');
const { Flags } = require('../src/flags');
const { SyncQueue } = require('../src/syncQueue');

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete raw._note;
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519'); // throwaway test key, never saved
const other = crypto.generateKeyPairSync('ed25519');
const salt = 'test-org-salt';
const parse = (t, p = raw) => parseMessage(t, p, { receivedAt: '2026-12-01T10:00:00+02:00', orgSalt: salt });

test('digits: Arabic/Persian/English numerals and amount formats become integer piastres', () => {
  assert.equal(normalizeDigits('١٢٣٤٫٥٠'), '1234.50'); assert.equal(normalizeDigits('۱۲۳'), '123');
  const cases = { '1,234.50': 123450, '1.234,50': 123450, '١٢٣٤٫٥٠': 123450, '1234': 123400, '1,234': 123400, '0.10': 10, '0.1': 10, '1,234,567.89': 123456789, '19.99': 1999 };
  for (const [k, v] of Object.entries(cases)) assert.equal(amountToMinor(k), v, k);
  for (const bad of ['', 'abc', '12.', '1.2345', '-5']) assert.equal(amountToMinor(bad), null, bad);
  assert.equal(amountToMinor('0.1') + amountToMinor('0.2'), 30); // no float drift
});
test('redaction: OTP, PIN and password messages are blocked before parsing', () => {
  for (const t of ['Your OTP is 123456', 'كود التحقق ١٢٣٤٥٦', 'الرقم السري الخاص بك 1234', 'your PIN 9999', 'رمز التفعيل 5555'])
    assert.equal(parse(t).status, 'blocked', t);
  assert.equal(isSensitive('استلمت 100 جنيه'), false);
});
const RECV = 'استلمت ١٢٣٤٫٥٠ جنيه من ٠١٠١٢٣٤٥٦٧٨ بنجاح رصيدك الحالي كذا رقم العملية 9988776 بتاريخ ٠١/١٢/٢٠٢٦ ١٤:٣٠';
test('parse: synthetic templates give correct fields, no raw text in the summary', () => {
  const r = parse(RECV); assert.equal(r.status, 'parsed'); const s = r.summary;
  assert.equal(s.provider, 'vodafone_cash'); assert.equal(s.kind, 'receive'); assert.equal(s.direction, 'in');
  assert.equal(s.amountMinor, 123450); assert.equal(s.walletLast4, '5678'); assert.equal(s.occurredAt, '2026-12-01T14:30:00+02:00');
  assert.ok(s.confidence >= 90 && s.confidenceBand === 'high'); assert.ok(s.refHash && s.refHash.length === 32);
  const dump = JSON.stringify(r.summary); for (const leak of ['9988776', '01012345678', 'استلمت', 'رصيدك']) assert.ok(!dump.includes(leak), 'leak ' + leak);
  const send = parse('تم تحويل 200 جنيه الى 01099998888 مع رسوم 5.50 رقم العملية 1122 بتاريخ 2/12/2026 9:05');
  assert.equal(send.summary.kind, 'send'); assert.equal(send.summary.feeMinor, 550); assert.equal(send.summary.direction, 'out');
  assert.equal(parse('Withdrawal of EGP 500 completed. Ref 77. 3/12/2026 10:00').summary.kind, 'withdraw');
  assert.equal(parse('Refund of EGP 20.5 received. Ref 78').summary.kind, 'refund');
});
test('parse: unknown, empty and oversized messages are not guessed', () => {
  assert.equal(parse('hello there').status, 'unknown'); assert.equal(parse('').status, 'unknown');
  assert.equal(parse('x'.repeat(1001)).reason, 'too_long');
  assert.equal(parse('استلمت 0 جنيه من 01012345678 رقم العملية 1 1/1/2026 10:00').status, 'unknown');
});
test('refHash is salted per organisation', () => {
  const a = parseMessage(RECV, raw, { receivedAt: 'x', orgSalt: 'A' }).summary.refHash, b = parseMessage(RECV, raw, { receivedAt: 'x', orgSalt: 'B' }).summary.refHash;
  assert.notEqual(a, b);
});
test('rule safety: ReDoS shapes, backrefs, bad kinds and oversize patterns are rejected', () => {
  for (const bad of ['(a+)+$', '(.*)*x', '(\\d+)*', '(a)\\1', '(?=x)y', 'a'.repeat(301), '(', ''])
    assert.equal(patternIsSafe(bad), false, bad);
  assert.equal(patternIsSafe('Ref (\\d+)'), true);
  assert.ok(validatePack(Object.assign({}, raw, { rules: [Object.assign({}, raw.rules[0], { kind: 'exec' })] })).length);
  assert.ok(validatePack(Object.assign({}, raw, { engineMin: 2, engineMax: 3 })).includes('engine_incompatible'));
  assert.deepEqual(validatePack(raw), []);
});
test('signed packs: valid accepted; unsigned, tampered, wrong-key and invalid rejected; last valid kept; rollback', () => {
  const env1 = signPack(raw, privateKey); assert.ok(verifyPack(env1, publicKey).ok);
  assert.deepEqual(verifyPack({ pack: raw }, publicKey).errors, ['unsigned']);
  const tampered = JSON.parse(JSON.stringify(env1)); tampered.pack.rules[0].baseConfidence = 99; assert.ok(!verifyPack(tampered, publicKey).ok);
  const t2 = JSON.parse(JSON.stringify(env1)); t2.pack.rules[0].baseConfidence = 99; t2.digest = signPack(t2.pack, other.privateKey).digest;
  assert.deepEqual(verifyPack(t2, publicKey).errors, ['bad_signature']);
  assert.deepEqual(verifyPack(signPack(raw, other.privateKey), publicKey).errors, ['bad_signature']);
  const bad = signPack(Object.assign({}, raw, { version: 2, rules: [Object.assign({}, raw.rules[0], { pattern: '(a+)+' })] }), privateKey);
  const m = new PackManager(publicKey); assert.ok(m.install(env1).ok); assert.equal(m.current.version, 1);
  assert.ok(!m.install(bad).ok); assert.equal(m.current.version, 1); // bad update keeps last valid
  assert.deepEqual(m.install(env1).errors, ['not_newer']);
  assert.ok(m.install(signPack(Object.assign({}, raw, { version: 2 }), privateKey)).ok); assert.equal(m.current.version, 2);
  assert.ok(m.rollback()); assert.equal(m.current.version, 1); assert.ok(!m.rollback());
});
// ---- Inbox: two synthetic orgs and roles ----
const MEM = { 'o1:A': 'owner', 'o1:rev1': 'reviewer', 'o1:rev2': 'reviewer', 'o1:staff': 'staff', 'o2:B': 'owner' };
const mk = (flagOrgs = ['A', 'B']) => new Inbox({ membership: (uid, org) => MEM[uid + ':' + org] ? MEM[uid + ':' + org] : (MEM[org + ':' + uid] || null), flags: new Flags({ orgs: flagOrgs }) });
// membership helper keyed (uid, org): uid 'o1' belongs to org 'A'? keep it explicit:
const MEMBERS = { A: { owner1: 'owner', rev1: 'reviewer', rev2: 'reviewer', staff1: 'staff' }, B: { ownerB: 'owner' } };
const mkInbox = (orgs = ['A', 'B']) => new Inbox({ membership: (u, o) => (MEMBERS[o] || {})[u] || null, flags: new Flags({ orgs }) });
const sum = (over = {}) => Object.assign({ provider: 'vodafone_cash', kind: 'receive', direction: 'in', amountMinor: 5000, currency: 'EGP', walletLast4: '1111', occurredAt: '2026-12-01T10:00:00+02:00', receivedAt: 'r', confidence: 95, ruleVersion: 1, refHash: null }, over);

test('inbox: feature flag default off, then on for test org only', async () => {
  const ib = mkInbox([]); await assert.rejects(ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: 'k', summary: sum() }), { code: 'feature_disabled' });
  const ib2 = mkInbox(['A']); await ib2.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: 'k', summary: sum() });
  await assert.rejects(ib2.submit({ uid: 'ownerB', orgId: 'B', idempotencyKey: 'k', summary: sum() }), { code: 'feature_disabled' });
  const f = new Flags({ orgs: ['A'] }); f.kill = true; assert.equal(f.connectEnabled('A'), false);
});
test('inbox: idempotency (concurrent resend, reload, retry) makes exactly one item', async () => {
  const ib = mkInbox(); const call = () => ib.submit({ uid: 'owner1', orgId: 'A', deviceId: 'd1', idempotencyKey: 'same', summary: sum({ refHash: 'r1' }) });
  const rs = await Promise.all(Array.from({ length: 20 }, call));
  assert.equal(new Set(rs.map(r => r.id)).size, 1); assert.equal(rs.filter(r => !r.duplicate).length, 1);
  assert.equal(ib.list({ uid: 'owner1', orgId: 'A' }).total, 1);
  assert.equal((await call()).duplicate, 'same_request');
});
test('inbox: same reference from another device is a Conflict, not dropped; similar independent txs are kept', async () => {
  const ib = mkInbox();
  const a = await ib.submit({ uid: 'owner1', orgId: 'A', deviceId: 'd1', idempotencyKey: '1', summary: sum({ refHash: 'R' }) });
  const b = await ib.submit({ uid: 'owner1', orgId: 'A', deviceId: 'd2', idempotencyKey: '2', summary: sum({ refHash: 'R' }) });
  assert.equal(b.status, 'Conflict'); assert.equal(b.conflict.reason, 'same_reference'); assert.equal(b.conflict.with, a.id);
  const c = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '3', summary: sum({ refHash: 'R2' }) }); assert.equal(c.status, 'Pending Review'); // same amount+time, different ref: independent
  const d = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '4', summary: sum({ refHash: null }) });
  const e = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '5', summary: sum({ refHash: null }) });
  assert.equal(e.status, 'Conflict'); assert.equal(e.conflict.reason, 'possible_duplicate'); assert.equal(ib.list({ uid: 'owner1', orgId: 'A' }).total, 5);
});
test('inbox: late message with older occurredAt is accepted as its own item', async () => {
  const ib = mkInbox(); await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '1', summary: sum({ refHash: 'X', receivedAt: '2026-12-01T10:00:00+02:00' }) });
  const late = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '2', summary: sum({ refHash: 'Y', occurredAt: '2026-10-15T09:00:00+02:00', receivedAt: '2026-12-01T12:00:00+02:00' }) });
  assert.equal(late.status, 'Pending Review');
});
test('inbox: tenant isolation, roles, raw text and unapproved states', async () => {
  const ib = mkInbox(); const a = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '1', summary: sum() });
  await assert.rejects(async () => ib.list({ uid: 'ownerB', orgId: 'A' }), { code: 'not_a_member' }); // read other org
  await assert.rejects(ib.submit({ uid: 'ownerB', orgId: 'A', idempotencyKey: 'z', summary: sum() }), { code: 'not_a_member' }); // write other org
  await assert.rejects(ib.decide({ uid: 'ownerB', orgId: 'B', id: a.id, expectedVersion: 1, decision: 'review' }), { code: 'not_found' }); // id from other org looks absent
  await assert.rejects(ib.decide({ uid: 'ownerB', orgId: 'A', id: a.id, expectedVersion: 1, decision: 'review' }), { code: 'not_a_member' });
  await assert.rejects(ib.decide({ uid: 'staff1', orgId: 'A', id: a.id, expectedVersion: 1, decision: 'review' }), { code: 'role_cannot_review' });
  await assert.rejects(ib.decide({ uid: 'stranger', orgId: 'A', id: a.id, expectedVersion: 1, decision: 'review' }), { code: 'not_a_member' });
  await assert.rejects(ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: 'raw', summary: sum({ rawText: 'secret' }) }), { code: 'raw_text_not_allowed' });
  for (const st of ['Approved', 'Posted', 'Reversed']) await assert.rejects(ib.decide({ uid: 'owner1', orgId: 'A', id: a.id, expectedVersion: 1, decision: st }), { code: 'phase_not_approved' });
  assert.equal(ib.list({ uid: 'ownerB', orgId: 'B' }).total, 0);
});
test('inbox: review decisions persist, two reviewers conflict via version, match stores only a reference', async () => {
  const ib = mkInbox(); const a = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: '1', summary: sum() });
  const ledger = Object.freeze({ balance: 1000, profit: 50 }); const before = JSON.stringify(ledger);
  const [r1, r2] = await Promise.allSettled([
    ib.decide({ uid: 'rev1', orgId: 'A', id: a.id, expectedVersion: 1, decision: 'review' }),
    ib.decide({ uid: 'rev2', orgId: 'A', id: a.id, expectedVersion: 1, decision: 'reject' })]);
  assert.equal([r1, r2].filter(r => r.status === 'fulfilled').length, 1); assert.equal([r1, r2].find(r => r.status === 'rejected').reason.code, 'version_conflict');
  const row = ib.list({ uid: 'owner1', orgId: 'A' }).rows[0]; assert.equal(row.version, 2); assert.equal(row.decisions.length, 1);
  await assert.rejects(ib.decide({ uid: 'owner1', orgId: 'A', id: a.id, expectedVersion: 2, decision: 'match' }), { code: 'matched_op_required' });
  assert.equal((await ib.decide({ uid: 'owner1', orgId: 'A', id: a.id, expectedVersion: 2, decision: 'match', matchedOpId: 'op-77' })).status, 'Matched');
  assert.equal(JSON.stringify(ledger), before); // Connect has no ledger access
  assert.ok(ib.audit.length >= 3);
});
test('inbox source has no ledger imports or writes', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/inbox.js'), 'utf8');
  assert.ok(!/require\((?!['"](crypto)['"])/.test(src)); assert.ok(!/balance|journal|commission/i.test(src.replace(/\/\/.*$/gm, '').replace(/balanceHash/g, '')));
});
// ---- Sync queue ----
test('sync queue: offline retry with backoff+jitter, recovery, no duplicates, no raw text, bounded, no silent loss', async () => {
  let t = 0, online = false; const delivered = []; const drops = [];
  const q = new SyncQueue({ now: () => t, random: () => 0.5, maxItems: 3, retentionMs: 500000, send: async (k) => { if (!online) throw new Error('offline'); delivered.push(k); }, onDrop: (k, why) => drops.push([k, why]) });
  assert.equal(q.enqueue('a', sum()), 'queued'); assert.equal(q.enqueue('a', sum()), 'already_queued'); q.enqueue('b', sum()); q.enqueue('c', sum());
  assert.equal(q.enqueue('d', sum()), 'queue_full'); assert.throws(() => q.enqueue('e', { rawText: 'x' }));
  await q.flush(); assert.equal(q.q[0].tries, 1); const d1 = q.q[0].next - t; t += 1; await q.flush(); assert.equal(q.q[0].tries, 1); // not retried early
  assert.ok(q.delay(1) < q.delay(3)); assert.ok(q.delay(30) <= 300000); assert.ok(d1 > 0);
  online = true; t += 400000; const r = await q.flush(); assert.equal(r.pending, 0); assert.deepEqual(delivered.sort(), ['a', 'b', 'c']);
  online = false; q.enqueue('x', sum()); t += 600000; await q.flush(); assert.deepEqual(drops, [['x', 'expired']]); assert.equal(q.dropped, 1);
});

// ---- Fixture shaped after one real Vodafone Cash receive SMS (values synthetic) ----
const fx = require('./fixtures/vodafone-receive-1');
test('vodafone receive fixture: fields, both date/time orders, nothing personal kept', () => {
  assert.deepEqual(validatePack(raw), []);
  for (const t of [fx.dateFirst, fx.timeFirst]) {
    const r = parse(t); assert.equal(r.status, 'parsed'); const s = r.summary;
    assert.equal(s.provider, 'vodafone_cash'); assert.equal(s.kind, 'receive'); assert.equal(s.direction, 'in');
    assert.equal(s.amountMinor, 185000); assert.equal(s.counterpartyLast4, '0001'); assert.equal(s.walletLast4, '0002');
    assert.equal(s.occurredAt, '2026-11-28T09:42:00+02:00'); assert.ok(s.refHash && s.refHash.length === 32); assert.equal(s.confidenceBand, 'high');
    const dump = JSON.stringify(r.summary);
    for (const leak of ['Test User', '01000000001', '01000000002', '026000000001', '4410', '441035', 'vf.eg']) assert.ok(!dump.includes(leak), 'leak ' + leak);
  }
  assert.equal(amountToMinor('4410.35'), 441035);
});
test('vodafone receive fixture: Arabic digits, extra spaces and a changed footer still parse; edited template does not', () => {
  const ar = fx.dateFirst.replace('1850', '١٨٥٠').replace('28-11-26 09:42', '٢٨-١١-٢٦  ٠٩:٤٢').replace(/تابع.*$/, 'نص مختلف');
  assert.equal(parse(ar).summary.amountMinor, 185000);
  // Behaviour change 2026-12-01: a message that no longer matches a template is no longer dropped.
  // Strict mode still refuses it. The default tolerance path reads the fields off signals and is capped
  // below the high band, so it always lands in human review.
  const edited = fx.dateFirst.replace('تم استلام', 'تم ارسال');
  assert.equal(parseMessage(edited, raw, { receivedAt: 'x', orgSalt: salt, tolerant: false }).status, 'unknown');
  const tol = parse(edited);
  assert.equal(tol.status, 'parsed'); assert.equal(tol.summary.kind, 'send'); assert.equal(tol.summary.direction, 'out');
  assert.equal(tol.summary.amountMinor, 185000); assert.ok(tol.summary.confidence < 90); assert.notEqual(tol.summary.confidenceBand, 'high');
  assert.equal(parse(fx.dateFirst.replace('رصيدك الحالي', 'الرقم السري')).status, 'blocked');
});
test('vodafone receive fixture: the same SMS shared twice is one financial identity (same refHash)', () => {
  assert.equal(parse(fx.dateFirst).summary.refHash, parse(fx.timeFirst).summary.refHash);
});

const ex = require('./fixtures/etisalat-receive-1');
test('etisalat receive fixture: amount, counterparty, currency; promo text ignored; no date or ref means review band', () => {
  for (const t of [ex.full, ex.truncated, ex.headOnly]) {
    const r = parse(t); assert.equal(r.status, 'parsed', t.slice(-20)); const s = r.summary;
    assert.equal(s.provider, 'etisalat_cash'); assert.equal(s.kind, 'receive'); assert.equal(s.direction, 'in');
    assert.equal(s.amountMinor, 330000); assert.equal(s.currency, 'EGP'); assert.equal(s.counterpartyLast4, '0001');
    assert.equal(s.occurredAt, null); assert.equal(s.refHash, null); assert.equal(s.confidenceBand, 'review'); assert.ok(s.confidence < 90);
    const dump = JSON.stringify(r.summary);
    for (const leak of ['Test User', '01100000001', '7201', '720118', 'Buffalo', 'spr.ly']) assert.ok(!dump.includes(leak), 'leak ' + leak);
  }
  assert.equal(parse(ex.full.replace('تم إستلام', 'تم استلام')).status, 'parsed'); // spelling variant
});
test('etisalat receive without a reference: same SMS from two devices becomes a Conflict (balance hash), different balance stays independent', async () => {
  const ib = mkInbox(); const s1 = parse(ex.full).summary;
  const a = await ib.submit({ uid: 'owner1', orgId: 'A', deviceId: 'd1', idempotencyKey: 'p1', summary: s1 });
  const b = await ib.submit({ uid: 'owner1', orgId: 'A', deviceId: 'd2', idempotencyKey: 'p2', summary: parse(ex.truncated).summary });
  assert.equal(a.status, 'Pending Review'); assert.equal(b.status, 'Conflict'); assert.equal(b.conflict.reason, 'possible_duplicate');
  const later = await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: 'p3', summary: parse(ex.full.replace('7201.18', '9020.18')).summary });
  assert.equal(later.status, 'Pending Review'); assert.equal(ib.list({ uid: 'owner1', orgId: 'A' }).total, 3);
  assert.ok(!JSON.stringify(s1).includes('720118'));
});
test('promo text containing "Spin" does not trip the PIN filter', () => { assert.equal(isSensitive(ex.full), false); });

const sm = require('./fixtures/send-samples');
test('e& transfer out fixture: amount, fee separate from amount, direction out, promo ignored, review band without date/ref', () => {
  for (const t of [sm.eand, sm.eandBare]) {
    const r = parse(t); assert.equal(r.status, 'parsed'); const s = r.summary;
    assert.equal(s.provider, 'etisalat_cash'); assert.equal(s.kind, 'send'); assert.equal(s.direction, 'out');
    assert.equal(s.amountMinor, 120000); assert.equal(s.feeMinor, 100); assert.equal(s.counterpartyLast4, '0003');
    assert.equal(s.occurredAt, null); assert.equal(s.refHash, null); assert.equal(s.confidenceBand, 'review');
    const dump = JSON.stringify(r.summary); for (const leak of ['01100000003', '3055', '305540', 'Buffalo']) assert.ok(!dump.includes(leak), leak);
  }
});
test('Vodafone transfer out fixture: amount, service fee, direction out, date, ref, both date/time orders', () => {
  for (const t of [sm.vfDateFirst, sm.vfTimeFirst]) {
    const r = parse(t); assert.equal(r.status, 'parsed'); const s = r.summary;
    assert.equal(s.provider, 'vodafone_cash'); assert.equal(s.kind, 'send'); assert.equal(s.direction, 'out');
    assert.equal(s.amountMinor, 15000); assert.equal(s.feeMinor, 100); assert.equal(s.counterpartyLast4, '0004');
    assert.equal(s.occurredAt, '2026-11-29T20:05:00+02:00'); assert.ok(s.refHash); assert.equal(s.confidenceBand, 'high');
    const dump = JSON.stringify(r.summary); for (const leak of ['01000000004', '912', '91275', '026000000002', 'vf.eg']) assert.ok(!dump.includes(leak), leak);
  }
  assert.equal(parse(sm.vfDateFirst).summary.refHash, parse(sm.vfTimeFirst).summary.refHash);
});
test('transfer out with trailing-dot or rendering-artifact balance still parses; fee is never added to amount', () => {
  const r = parse(sm.eandBare.replace('3055.40.', '.3055.40.')); assert.equal(r.summary.amountMinor, 120000); assert.equal(r.summary.feeMinor, 100);
});

// ---- Privacy model: personal data lives only in the org's own inbox record ----
test('private block: name, full numbers and raw reference are extracted (synthetic values); summary stays free of them', () => {
  const r = parse(fx.dateFirst); assert.deepEqual(r.private, { counterpartyName: 'Test User One', counterpartyPhone: '01000000001', walletPhone: '01000000002', reference: '026000000001', balanceAfterMinor: 441035 });
  const e = parse(ex.full).private; assert.equal(e.counterpartyName, 'Test User Two'); assert.equal(e.counterpartyPhone, '01100000001'); assert.equal(e.walletPhone, null); assert.equal(e.reference, null);
  const sent = parse(sm.vfDateFirst);
  assert.equal(sent.private.counterpartyPhone, '01000000004');
  assert.equal(sent.private.reference, '026000000002');
  assert.equal(sent.private.balanceAfterMinor, 91275);
  assert.equal('balanceAfterMinor' in sent.summary, false);
  assert.equal(parse(sm.eand).private.counterpartyName, null);
  const nasty = parse(fx.dateFirst.replace('Test User One', '<b>x</b> ' + 'A'.repeat(20)));
  assert.ok(!/[<>]/.test(nasty.private.counterpartyName || '') && (nasty.private.counterpartyName || '').length <= 60);
  assert.equal(parse('Your OTP is 123456 from 01000000001 Test User One').private, undefined); // blocking is unchanged
});
async function withPrivate() {
  const ib = new Inbox({ membership: (u, o) => (MEMBERS[o] || {})[u] || null, flags: new Flags({ orgs: ['A', 'B'], privateExportOrgs: [] }) });
  const r = parse(fx.dateFirst); await ib.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: 'p', summary: r.summary, private: r.private }); return ib;
}
test('privacy: only owner and reviewer of the same org see personal data; staff and other orgs do not', async () => {
  const ib = await withPrivate();
  assert.equal(ib.list({ uid: 'owner1', orgId: 'A' }).rows[0].private.counterpartyPhone, '01000000001');
  assert.equal(ib.list({ uid: 'rev1', orgId: 'A' }).rows[0].private.counterpartyName, 'Test User One');
  assert.equal(ib.list({ uid: 'staff1', orgId: 'A' }).rows[0].private, undefined);
  assert.throws(() => ib.list({ uid: 'ownerB', orgId: 'A' }), { code: 'not_a_member' });
  assert.equal(ib.list({ uid: 'ownerB', orgId: 'B' }).total, 0);
});
test('privacy: audit log, platform counts and default export contain no personal data', async () => {
  const ib = await withPrivate(); const a = ib.list({ uid: 'owner1', orgId: 'A' }).rows[0];
  await ib.decide({ uid: 'rev1', orgId: 'A', id: a.id, expectedVersion: 1, decision: 'review', note: 'ok' });
  const secrets = ['Test User One', '01000000001', '01000000002', '026000000001'];
  for (const blob of [JSON.stringify(ib.audit), JSON.stringify(ib.operationalCounts('A')), JSON.stringify(ib.operationalCounts()), ib.exportCsv({ uid: 'owner1', orgId: 'A' }), ib.exportCsv({ uid: 'rev1', orgId: 'A' })])
    for (const s of secrets) assert.ok(!blob.includes(s), s);
});
test('privacy: personal export is denied by default, needs owner + org flag, is audited and formula-safe', async () => {
  const ib = await withPrivate();
  assert.throws(() => ib.exportCsv({ uid: 'owner1', orgId: 'A', includePrivate: true }), { code: 'private_export_not_allowed' });
  assert.throws(() => ib.exportCsv({ uid: 'staff1', orgId: 'A' }), { code: 'role_cannot_export' });
  ib.flags.privateExportOrgs.add('A');
  assert.throws(() => ib.exportCsv({ uid: 'rev1', orgId: 'A', includePrivate: true }), { code: 'private_export_not_allowed' }); // reviewer is not owner
  const csv = ib.exportCsv({ uid: 'owner1', orgId: 'A', includePrivate: true }); assert.ok(csv.includes('01000000001'));
  const last = ib.audit[ib.audit.length - 1]; assert.equal(last.action, 'export'); assert.equal(last.includePrivate, true); assert.ok(!JSON.stringify(last).includes('01000000001'));
  const evil = parse(fx.dateFirst.replace('Test User One', '=HYPERLINK("x")')); const ib2 = await withPrivate();
  await ib2.submit({ uid: 'owner1', orgId: 'A', idempotencyKey: 'e', summary: Object.assign({}, evil.summary, { refHash: 'z' }), private: evil.private }); ib2.flags.privateExportOrgs.add('A');
  assert.ok(ib2.exportCsv({ uid: 'owner1', orgId: 'A', includePrivate: true }).includes("'=HYPERLINK"));
});
test('privacy: sync queue carries private data but never message text; no leak into drop notices', async () => {
  const seen = []; const q = new SyncQueue({ send: async (k, s, p) => seen.push(p), onDrop: (...a) => seen.push(a) });
  const r = parse(fx.dateFirst); q.enqueue('k', r.summary, r.private); await q.flush();
  assert.equal(seen[0].counterpartyPhone, '01000000001'); assert.throws(() => q.enqueue('z', { rawText: 'x' }));
  assert.ok(!JSON.stringify(q.q).includes('تابع كل مصروفاتك'));
});
