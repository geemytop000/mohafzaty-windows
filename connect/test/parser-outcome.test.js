'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {parseMessage} = require('../src/parse');
const pack = require('../rules/synthetic-test-pack.json');
const parse = (text, sender) => parseMessage(text,pack,{sender,orgSalt:'fixture',receivedAt:'2026-12-01T10:00:00+02:00'});
test('failed, pending and cancelled messages cannot parse as completed transfers', () => {
  for (const text of ['فشل تحويل ٥٠ جنيه رقم العملية 123', 'قيد التنفيذ تحويل ٥٠ جنيه', 'Transfer failed: EGP 50', 'تم إلغاء تحويل ٥٠ جنيه رقم العملية 123']) {
    assert.deepEqual(parse(text,'VF-Cash'),{status:'blocked',reason:'not_completed'});
  }
});
test('unknown alerts require an allowlisted sender and transaction evidence', () => {
  const text='تم استلام مبلغ غير واضح رقم العملية 1234';
  assert.equal(parse(text,'VF-Cash').reviewProvider,'vodafone_cash');
  for(const sample of [parse(text,'Messages'),parse('كود التحقق 123456','VF-Cash'),parse('خصم 50 جنيه على الوجبة','VF-Cash')]) {
    assert.equal(sample.reviewProvider,undefined);
  }
});
