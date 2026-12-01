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
