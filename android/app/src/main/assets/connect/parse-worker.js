'use strict';
// Entry point used by the notification listener. Same bundled engine as the share screen, no second parser.
// Returns JSON: {status, reason?} or {status:'parsed', summary, private, key}. The message text is not echoed.
window.__parseForCapture = function (text, receivedAt, orgSalt, sender) {
  var r = window.WalletParse.parse(text, { receivedAt: receivedAt || new Date().toISOString(), orgSalt: orgSalt || '', sender: sender || null });
  if (r.status !== 'parsed') return JSON.stringify({ status: r.status, reason: r.reason || null });
  return JSON.stringify({ status: 'parsed', summary: r.summary, private: r.private,
    key: window.WalletParse.key(r.summary, orgSalt || '') });
};
window.__ready = true;
