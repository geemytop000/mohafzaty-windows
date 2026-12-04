'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../../site/app/connect-ledger.js');

// Synthetic data only: invented line numbers and amounts.
const wallets = [
  { id: 'w1', phone: '01000001111', label: 'خط أ' },
  { id: 'w2', phone: '01100002222', label: 'خط ب' },
  { id: 'w3', phone: '01200001111', label: 'خط ج' }
];
const item = (o) => Object.assign({ id: 'i1', status: 'Reviewed', summary: { direction: 'in', amountMinor: 25050, walletLast4: '2222', occurredAt: '2026-12-01T08:00:00Z', receivedAt: '2026-12-01T08:00:05Z' } }, o);
const withSummary = (s, o) => item(Object.assign({ summary: Object.assign({}, item().summary, s) }, o));

test('money received posts as سحب, amount in pounds, matched wallet', () => {
  const p = L.plan(item(), wallets, []);
  assert.equal(p.action, 'post');
  assert.deepEqual(p.draft, { type: 'سحب', amount: 250.5, date: '2026-12-01', walletId: 'w2', sourceImportId: 'connect:i1' });
});
test('money sent posts as ايداع', () => {
  const p = L.plan(withSummary({ direction: 'out' }), wallets, []);
  assert.equal(p.draft.type, 'ايداع');
});
test('no matching wallet holds with a reason, never guesses', () => {
  const p = L.plan(withSummary({ walletLast4: '9999' }), wallets, []);
  assert.equal(p.action, 'hold'); assert.equal(p.reason, 'no_wallet_match');
  assert.equal(p.message, 'مفيش محفظة عندك مطابقة لرقم الاستلام. اختار المحفظة.');
  const outgoing = L.plan(withSummary({ direction: 'out', walletLast4: '9999' }), wallets, []);
  assert.deepEqual([outgoing.action, outgoing.reason], ['hold','no_wallet_match']);
  assert.equal(outgoing.message, 'مفيش محفظة عندك مطابقة لرقم التحويل. اختار المحفظة.');
  assert.equal(p.draft.walletId, '');
});
test('two wallets with the same last 4 hold as ambiguous', () => {
  const p = L.plan(withSummary({ walletLast4: '1111' }), wallets, []);
  assert.equal(p.action, 'hold'); assert.equal(p.reason, 'ambiguous_wallet');
});
test('missing last4 holds', () => {
  const p = L.plan(withSummary({ walletLast4: null }), wallets, []);
  assert.equal(p.reason, 'no_wallet_last4');
});
test('Arabic-Indic digits in the wallet phone still match', () => {
  const w = [{ id: 'wa', phone: '٠١٠٠٠٠٠٣٣٣٣' }];
  assert.equal(L.plan(withSummary({ walletLast4: '3333' }), w, []).draft.walletId, 'wa');
});
test('posts once: an existing record with the same source blocks a second post', () => {
  const p = L.plan(item(), wallets, [{ id: 't', sourceImportId: 'connect:i1' }]);
  assert.deepEqual([p.action, p.reason], ['skip', 'already_posted']);
});
test('only Reviewed posts; pending, rejected, matched, auto-reversed do not', () => {
  assert.equal(L.plan(item({ status: 'Pending Review' }), wallets, []).reason, 'not_reviewed');
  assert.equal(L.plan(item({ status: 'Rejected' }), wallets, []).reason, 'rejected');
  assert.equal(L.plan(item({ status: 'Matched' }), wallets, []).reason, 'matched_existing');
  assert.equal(L.plan(item({ autoReversedAt: 123 }), wallets, []).reason, 'auto_reversed');
});
test('unparsed item holds until the reviewer supplies amount and type', () => {
  const u = withSummary({ ruleId: 'unparsed:x', amountMinor: 0, direction: 'none' });
  assert.equal(L.plan(u, wallets, []).reason, 'unparsed');
  const ok = L.plan(u, wallets, [], { amount: 40, type: 'سحب', walletId: 'w1' });
  assert.equal(ok.action, 'post'); assert.equal(ok.draft.amount, 40);
});
test('edit overrides replace wallet, type, amount and date', () => {
  const p = L.plan(withSummary({ walletLast4: '9999' }), wallets, [], { walletId: 'w1', type: 'ايداع', amount: 10, date: '2026-11-30' });
  assert.deepEqual(p.draft, { type: 'ايداع', amount: 10, date: '2026-11-30', walletId: 'w1', sourceImportId: 'connect:i1' });
});
test('override with an unknown wallet id holds', () => {
  assert.equal(L.plan(item(), wallets, [], { walletId: 'nope' }).reason, 'no_wallet_match');
});
test('late-evening UTC is the next day in Cairo', () => {
  const p = L.plan(withSummary({ occurredAt: '2026-12-01T22:30:00Z' }), wallets, []);
  assert.equal(p.draft.date, '2026-12-02');
});
test('classify: bell count = pending + held; reviewed and matched go to toPost', () => {
  const items = [
    item({ id: 'a' }),
    item({ id: 'b', status: 'Pending Review' }),
    item({ id: 'c', status: 'Conflict' }),
    withSummary({ walletLast4: '9999' }, { id: 'd' }),
    item({ id: 'e', status: 'Rejected' }),
    item({ id: 'f' })
  ];
  const c = L.classify(items, wallets, [{ sourceImportId: 'connect:f' }]);
  assert.deepEqual(c.toPost.map(x => x.item.id), ['a']);
  assert.deepEqual(c.pending.map(x => x.id), ['b', 'c']);
  assert.deepEqual(c.held.map(x => x.item.id), ['d']);
  assert.equal(c.count, 3);
});
test('the plan carries no message text, reference or full number', () => {
  const p = L.plan(item(), wallets, []);
  assert.deepEqual(Object.keys(p.draft).sort(), ['amount', 'date', 'sourceImportId', 'type', 'walletId']);
});

test('manual overrides cannot bypass Reviewed state', () => {
  const overrides = {force: true, amount: 25, walletId: 'w2', type: 'سحب'};
  for (const status of ['Pending Review', 'Conflict', 'Draft']) {
    assert.deepEqual(L.plan(item({status}), wallets, [], overrides), {action: 'skip', reason: 'not_reviewed'});
  }
});

test('legacy recovery is scoped, read-only and keeps only one unposted summary per fingerprint', () => {
  const key = 'wallet:pending-imports:main:account-a';
  const pending = {id: 'x', fingerprint: 'old-a', createdAt: 1796120000000, amount: 10, type: 'سحب', walletId: 'w2'};
  const raw = JSON.stringify([
    {...pending, raw: 'synthetic secret'}, {...pending, id: 'copy'},
    {...pending, id: 'y', fingerprint: 'old-b'}, {id: 'bad'}
  ]);
  const storage = {getItem: name => name === key ? raw : null};
  const expected = {items: [{amount: 10, createdAt: pending.createdAt, type: 'سحب', walletId: 'w2'}], unavailable: true};
  assert.deepEqual(L.legacyPending(storage, 'main', 'account-a', [{sourceImportId: 'old-b'}]), expected);
  assert.deepEqual(L.legacyPending(storage, 'main', 'account-a', [{sourceImportId: 'old-b'}]), expected);
  assert.deepEqual(L.legacyPending(storage, 'main', 'account-b', []), {items: [], unavailable: false});
  assert.deepEqual(L.legacyPending(storage, 'other', 'account-a', []), {items: [], unavailable: false});
  assert.deepEqual(L.legacyPending({getItem: () => '{'}, 'main', 'account-a', []), {items: [], unavailable: true});
});

test('pending preview selects only a uniquely matching wallet, without allowing a post', () => {
  const pending = withSummary({walletLast4: '۲۲۲۲'}, {status: 'Pending Review'});
  assert.equal(L.preview(pending, wallets, []).draft.walletId, 'w2');
  assert.equal(L.plan(pending, wallets, []).reason, 'not_reviewed');
  const ambiguous = L.preview(withSummary({walletLast4: '1111'}, {status: 'Pending Review'}), wallets, []);
  assert.equal(ambiguous.reason, 'ambiguous_wallet');
  assert.equal(ambiguous.draft.walletId, '');
});

test('manual lookalike is held rather than merged or posted', () => {
  const tx = {id:'manual',notes:L.MANUAL_NOTE,type:'سحب',amount:250.5,date:'2026-12-01',walletId:'w2'};
  assert.deepEqual(L.possibleManualMatches(item(),wallets,[tx]),[tx]);
  assert.equal(L.classify([item()],wallets,[tx]).held.length,1);
  assert.equal(L.classify([item()],wallets,[tx]).toPost.length,0);
  assert.equal(L.classify([item({status:'Matched'})],wallets,[tx]).count,0);
  assert.equal(L.possibleManualMatches(item(),wallets,[{...tx,amount:5}]).length,0);
});

test('the same message reference posts once across inbox IDs, scoped by provider and direction', () => {
  const summary = {provider: 'vodafone', refHash: 'a'.repeat(32)};
  const original = withSummary(summary);
  const duplicate = withSummary(summary, {id: 'another-inbox-id'});
  const first = L.plan(original, wallets, []);
  assert.equal(first.draft.sourceImportId, L.plan(duplicate, wallets, []).draft.sourceImportId);
  const txns = [{sourceImportId: first.draft.sourceImportId}];
  assert.equal(L.plan(duplicate, wallets, txns).reason, 'already_posted');
  assert.equal(L.classify([Object.assign({}, duplicate, {status: 'Conflict'})], wallets, txns).count, 0);
  assert.equal(L.plan(withSummary({...summary, provider: 'orange'}), wallets, txns).action, 'post');
  assert.equal(L.plan(withSummary({...summary, direction: 'out'}), wallets, txns).action, 'post');
  assert.equal(L.plan(original, wallets, [{sourceImportId: 'connect:i1'}]).reason, 'already_posted');
});

test('adding a wallet from an inbox receipt does not automatically post previously reviewed receipts', () => {
  const w = [{id:'new-line',phone:'01000002222', manualInboxBefore:200}];
  const older = item({id:'older',createdAt:199});
  const tracked = item({id:'tracked',createdAt:200});
  const later = item({id:'later',createdAt:201});
  const uncertain = item({id:'unknown-date'});
  const result = L.classify([older,tracked,later,uncertain],w,[]);
  assert.deepEqual(result.held.map(x=>x.plan.reason),['line_added_after_receipt','line_added_after_receipt','line_added_after_receipt']);
  assert.deepEqual(result.toPost.map(x=>x.item.id),['later']);
  assert.equal(L.plan(older,w,[]).action,'post','the explicit confirm path still works');
});
