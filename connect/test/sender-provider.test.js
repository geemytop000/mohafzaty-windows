'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const X = require('../src/extract');
const { parseMessage } = require('../src/parse');
const { PROVIDERS } = require('../src/rules');
const list = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/trusted-senders.json'), 'utf8')).senders;
const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));

test('every allowlisted sender ID resolves to its own provider (InstaPay stays unknown)', () => {
  for (const [group, ids] of Object.entries(list)) {
    for (const id of ids) {
      const want = PROVIDERS.includes(group) ? group : null;
      assert.strictEqual(X.providerFromSender(id), want, group + ' / ' + id);
    }
  }
});

test('common live variants resolve', () => {
  for (const v of ['VF-Cash', 'vf cash', 'Vodafone Cash', 'VodafoneCash', 'vodafone']) assert.strictEqual(X.providerFromSender(v), 'vodafone_cash', v);
  for (const v of ['E&', 'e& money', 'ET MONEY', 'Etisalat-Cash']) assert.strictEqual(X.providerFromSender(v), 'etisalat_cash', v);
  assert.strictEqual(X.providerFromSender('Orange Cash'), 'orange_cash');
  assert.strictEqual(X.providerFromSender('WE Pay'), 'we_pay');
});

test('notification titles and look-alikes never resolve to a provider', () => {
  for (const v of ['Messages', 'Message', 'رسائل', 'Google Messages', 'Samsung Messages', 'We are here', 'Mohamed', 'Orange Juice', 'Vodafone Egypt Offers', 'Weekend', 'VFCASHX', '01012345678', '', null, undefined]) {
    assert.strictEqual(X.providerFromSender(v), null, String(v));
  }
});

test('end to end: unbranded transfer text from VF-Cash is vodafone_cash, from "Messages" stays unknown', () => {
  const t = 'تم استلام مبلغ 500.00 جنيه من رقم 01012345678 بتاريخ 01/12/2026 رقم العملية 123456789';
  const o = { receivedAt: '2026-12-01T10:00:00Z', orgSalt: '' };
  assert.strictEqual(parseMessage(t, pack, { ...o, sender: 'VF-Cash' }).summary.provider, 'vodafone_cash');
  assert.strictEqual(parseMessage(t, pack, { ...o, sender: 'Messages' }).summary.provider, 'unknown');
});

// Live Vodafone Cash received-transfer SMS shape (synthetic numbers and name). The real message puts a full stop after
// the wallet number and the time before the date; the old template needed a bare space there and fell to the tolerant read.
const LIVE_RECEIVE = 'تم استلام مبلغ 5 جنيه من رقم 01000000001 المسجل بإسم Test Person على رقم محفظتك 01000000002. رصيدك الحالي: 19.10 جنيه تاريخ العملية: 08:36 01-12-26 رقم العملية: 026000000001 تابع كل مصروفاتك من تاريخ المعاملات على أبليكشن أنا فودافون http://vf.eg/ vfcash';
test('live VF-Cash received-transfer SMS matches the signed template (high band), not the tolerant read', () => {
  const o = { receivedAt: '2026-12-01T07:00:00Z', orgSalt: 's', sender: 'VF-Cash' };
  for (const text of [LIVE_RECEIVE, LIVE_RECEIVE.replace(/ /g, '\u00a0'), LIVE_RECEIVE.replace(/ (?=رصيدك|تاريخ العملية:|رقم العملية:|تابع)/g, '\n')]) {
    const r = parseMessage(text, pack, o);
    assert.strictEqual(r.status, 'parsed');
    assert.strictEqual(r.summary.ruleId, 'vf-receive-sms-1-timefirst');
    assert.strictEqual(r.summary.provider, 'vodafone_cash');
    assert.strictEqual(r.summary.kind, 'receive');
    assert.strictEqual(r.summary.direction, 'in');
    assert.strictEqual(r.summary.amountMinor, 500);
    assert.strictEqual(r.summary.confidenceBand, 'high');
    assert.strictEqual(r.summary.occurredAt, '2026-12-01T08:36:00+02:00');
    assert.strictEqual(r.summary.walletLast4, '0002');
    assert.strictEqual(r.summary.counterpartyLast4, '0001');
  }
});
test('the same SMS without the full stop (older wording) still matches the template', () => {
  const r = parseMessage(LIVE_RECEIVE.replace('01000000002.', '01000000002'), pack, { receivedAt: '2026-12-01T07:00:00Z', orgSalt: 's', sender: 'VF-Cash' });
  assert.strictEqual(r.summary.ruleId, 'vf-receive-sms-1-timefirst');
});
