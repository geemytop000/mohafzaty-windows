'use strict';
// Entry point used by the notification listener. Same bundled engine as the share screen, no second parser.
// Returns JSON: {status, reason?} or {status:'parsed', summary, private, key}. The message text is not echoed.
// It never throws: a script error comes back as {status:'error', reason:'js:<name>'} so the phone can show why.
function __errReason(e) {
  var name = (e && e.name) ? String(e.name) : 'Error';
  var msg = (e && e.message) ? String(e.message).replace(/[\u0000-\u001f]/g, ' ').slice(0, 80) : '';
  return 'js:' + name + (msg ? ': ' + msg : '');
}
window.__parseForCapture = function (text, receivedAt, orgSalt, sender) {
  try {
    if (!window.WalletParse) return JSON.stringify({ status: 'error', reason: 'js:WalletParse missing' });
    var r = window.WalletParse.parse(text, { receivedAt: receivedAt || new Date().toISOString(), orgSalt: orgSalt || '', sender: sender || null });
    if (r.status !== 'parsed') return JSON.stringify({ status: r.status, reason: r.reason || null, reviewProvider: r.reviewProvider || null });
    return JSON.stringify({ status: 'parsed', summary: r.summary, private: r.private,
      key: window.WalletParse.key(r.summary, orgSalt || '') });
  } catch (e) {
    return JSON.stringify({ status: 'error', reason: __errReason(e) });
  }
};
// Built-in synthetic sample (invented numbers and name) for the setup-screen self test. It is run through the
// same engine the live messages use and returns only a verdict: never saved, counted or sent anywhere.
window.__selfTest = function () {
  try {
    if (!window.WalletParse) return JSON.stringify({ ok: false, reason: 'js:WalletParse missing' });
    var t = 'تم استلام مبلغ 5 جنيه من رقم 01000000001 المسجل بإسم Test Person على رقم محفظتك 01000000002. ' +
      'رصيدك الحالي: 19.10 جنيه تاريخ العملية: 08:36 01-12-26 رقم العملية: 026000000001 ' +
      'تابع كل مصروفاتك من تاريخ المعاملات على أبليكشن أنا فودافون http://vf.eg/ vfcash';
    var r = window.WalletParse.parse(t, { receivedAt: new Date().toISOString(), orgSalt: '', sender: 'VF-Cash' });
    if (r.status !== 'parsed') return JSON.stringify({ ok: false, reason: r.status + ':' + (r.reason || '') });
    var s = r.summary, good = s.provider === 'vodafone_cash' && s.amountMinor === 500 && s.direction === 'in';
    return JSON.stringify({ ok: good, reason: good ? 'rule ' + s.ruleId : 'wrong_fields:' + s.provider + '/' + s.amountMinor + '/' + s.direction });
  } catch (e) {
    return JSON.stringify({ ok: false, reason: __errReason(e) });
  }
};
window.__ready = true;
