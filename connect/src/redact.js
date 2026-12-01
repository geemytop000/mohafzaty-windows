'use strict';
const { normalizeDigits } = require('./digits');
// Messages that look like OTP / PIN / password / activation codes are dropped locally. Nothing is parsed or kept.
const SECRET = [
  /\botp\b/i, /\bpin\b/i, /\bcvv\b/i, /password/i, /verification code/i, /one[- ]?time/i,
  /كود\s*(?:التحقق|التفعيل|الامان|الأمان|سري)/, /رمز\s*(?:التحقق|التفعيل|سري|الامان|الأمان)/, /الرقم\s*السري/, /كلمة\s*(?:المرور|السر)/, /الباسورد/,
];
function isSensitive(text) {
  const t = normalizeDigits(text);
  return SECRET.some(r => r.test(t));
}
module.exports = { isSensitive };
