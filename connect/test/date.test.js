'use strict';
// The date on a record comes from the message, and every shape a wallet SMS uses has to land on the right
// day. The failure this guards against: a year-month-day date (26-12-01) read as day-month-year became
// 2001-12-26 and showed on every record in the inbox. All names, numbers and references here are invented.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { parseMessage } = require('../src/parse');
const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
const RECEIVED = '2026-12-01T09:20:00+02:00';
const msg = d => 'تم استلام مبلغ 5.00 جنيه من رقم 01011112222 المسجل بإسم Test Person على رقم محفظتك 01099998888. رصيدك الحالي: 19.10 جنيه تاريخ العملية: ' + d + ' رقم العملية: 026000000001';
const at = d => { const r = parseMessage(msg(d), pack, { receivedAt: RECEIVED, orgSalt: 'date-salt', sender: 'VF-Cash' }); return r.status === 'parsed' ? r.summary.occurredAt : null; };

test('date: day-month-year with a two-digit year', () => {
  assert.equal(at('09:18 01-12-26'), '2026-12-01T09:18:00+02:00');
  assert.equal(at('01-12-26 09:18'), '2026-12-01T09:18:00+02:00');
});

test('date: day-month-year with a four-digit year', () => {
  assert.equal(at('09:18 01-12-2026'), '2026-12-01T09:18:00+02:00');
  assert.equal(at('01/12/2026 09:18'), '2026-12-01T09:18:00+02:00');
});

test('date: year-month-day with a two-digit year (the live Vodafone shape that produced 2001)', () => {
  assert.equal(at('09:18 26-12-01'), '2026-12-01T09:18:00+02:00');
  assert.equal(at('26-12-01 09:18'), '2026-12-01T09:18:00+02:00');
});

test('date: year-month-day with a four-digit year', () => {
  assert.equal(at('09:18 2026-12-01'), '2026-12-01T09:18:00+02:00');
});

test('date: a day past the 19th is a day, not a year', () => {
  assert.equal(at('20:05 29-11-26'), '2026-11-29T20:05:00+02:00');
});

test('date: a date years away is refused, never stored', () => {
  assert.equal(at('09:18 01-12-2001'), null);
  assert.equal(at('09:18 01-12-19'), null);
});

test('date: a future date beyond the window is refused', () => {
  assert.equal(at('09:18 20-12-26'), null);
});

test('date: a day the month does not have is refused', () => {
  assert.equal(at('09:18 31-02-26'), null);
});
