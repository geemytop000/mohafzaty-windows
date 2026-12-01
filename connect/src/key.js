'use strict';
// The idempotency key for one parsed record, computed from financial identity only: never from the text.
// The notification path and the manual share path both compute it, so one message captured twice is one record.
const { hmacHex } = require('./sha256');
function summaryKey(s, orgSalt) {
  if (!s) return null;
  const parts = [
    String(s.provider || ''), String(s.kind || ''), String(s.direction || ''),
    String(s.amountMinor == null ? '' : s.amountMinor),
    String(s.refHash || s.balanceHash || ''),
    String(s.counterpartyLast4 || ''), String(s.occurredAt || ''),
  ];
  return hmacHex(String(orgSalt || ''), parts.join('|')).slice(0, 32);
}
module.exports = { summaryKey };
