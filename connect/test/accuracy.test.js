'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { parseMessage } = require('../src/parse');
const { positives, negatives } = require('./corpus/synthetic-corpus');

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete raw._note;
const opts = { receivedAt: '2026-12-01T10:00:00+02:00', orgSalt: 'corpus-salt' };
const parse = t => parseMessage(t, raw, opts);
const FIELDS = ['provider', 'kind', 'direction', 'amountMinor', 'occurredAt'];

// Accuracy is measured on a labelled synthetic corpus, not asserted from a handful of examples.
// The numbers below are the gate: a rule or engine change that lowers them fails the build.
test('accuracy: field-by-field on the labelled corpus', () => {
  const tally = {}; const misses = [];
  const hit = (f, ok, id, exp, got) => { tally[f] = tally[f] || [0, 0]; tally[f][1]++; if (ok) tally[f][0]++; else misses.push(`${id}.${f}: expected ${exp} got ${got}`); };
  for (const p of positives) {
    const r = parse(p.text); const s = r.summary || {};
    assert.equal(r.status, 'parsed', p.id);
    for (const f of FIELDS) hit(f, s[f] === p[f], p.id, p[f], s[f]);
    hit('band', s.confidenceBand === p.band, p.id, p.band, s.confidenceBand);
    if (p.feeMinor !== null) hit('fee', s.feeMinor === p.feeMinor, p.id, p.feeMinor, s.feeMinor);
  }
  const rows = Object.keys(tally).map(f => `${f} ${tally[f][0]}/${tally[f][1]} ${(100 * tally[f][0] / tally[f][1]).toFixed(1)}%`);
  console.log('accuracy on ' + positives.length + ' labelled synthetic cases: ' + rows.join(' | '));
  assert.deepEqual(misses, [], 'field mismatches');
  for (const f of Object.keys(tally)) assert.equal(tally[f][0], tally[f][1], f + ' accuracy below 100%');
});

test('accuracy: a tolerant parse never reaches the high band', () => {
  for (const p of positives) {
    const r = parse(p.text);
    if (r.summary.ruleId !== 'tolerant') continue;
    assert.ok(r.summary.confidence < 90 && r.summary.confidenceBand !== 'high', p.id);
  }
});

test('accuracy: no false positives on non-transaction messages', () => {
  for (const n of negatives) assert.equal(parse(n.text).status, n.status, n.id);
});

test('accuracy: parsing is deterministic and carries no message text', () => {
  for (const p of positives) {
    const a = parse(p.text), b = parse(p.text);
    assert.deepEqual(a.summary, b.summary, p.id);
    const blob = JSON.stringify(a.summary); // the summary never carries personal data; only the private block may
    for (const word of p.text.split(/\s+/).filter(w => w.length > 8)) assert.ok(!blob.includes(word), p.id + ' leaked ' + word);
  }
});
