(function(){
var __m={},__c={};
function req(id){if(__c[id])return __c[id].exports;var m={exports:{}};__c[id]=m;__m[id](m,m.exports,req);return m.exports;}
__m["sha256"]=function(module,exports,require){
// Minimal SHA-256 and HMAC-SHA-256 so the same parser runs where node's crypto is not available
// (the Android WebView). Only used for the salted reference and balance hashes.
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}
function sha256Bytes(bytes) {
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const bitLen = bytes.length * 8;
  const msg = bytes.slice();
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  for (let i = 7; i >= 0; i--) msg.push((bitLen / Math.pow(2, 8 * i)) & 0xff);
  const w = new Array(64);
  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = (msg[off + 4 * i] << 24) | (msg[off + 4 * i + 1] << 16) | (msg[off + 4 * i + 2] << 8) | msg[off + 4 * i + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3));
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10));
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }
  return h;
}
const rotr = (x, n) => (x >>> n) | (x << (32 - n));
const hex = h => h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
function hashHex(str) { return hex(sha256Bytes(utf8Bytes(String(str)))); }
function hmacHex(key, msg) {
  let k = utf8Bytes(String(key)); if (k.length > 64) k = sha256Bytes(k).flatMap(x => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
  while (k.length < 64) k.push(0);
  const ipad = k.map(b => b ^ 0x36), opad = k.map(b => b ^ 0x5c);
  const inner = sha256Bytes(ipad.concat(utf8Bytes(String(msg)))).flatMap(x => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
  return hex(sha256Bytes(opad.concat(inner)));
}
module.exports = { hashHex, hmacHex };

};
__m["digits"]=function(module,exports,require){
// Normalises Arabic-Indic and Persian digits and separators to ASCII.
const AR = '٠١٢٣٤٥٦٧٨٩', FA = '۰۱۲۳۴۵۶۷۸۹';
function normalizeDigits(s) {
  return String(s).replace(/[٠-٩]/g, c => AR.indexOf(c)).replace(/[۰-۹]/g, c => FA.indexOf(c))
    .replace(/٫/g, '.').replace(/٬/g, ',').replace(/،/g, ',');
}
// "1,234.50" | "1.234,50" | "1234" -> integer minor units (piastres) as a Number. No floats used.
function amountToMinor(str) {
  let s = normalizeDigits(str).replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(s) || /[.,]$/.test(s)) return null;
  const dots = (s.match(/\./g) || []).length, commas = (s.match(/,/g) || []).length;
  let dec = '';
  if (dots && commas) { // the last separator is the decimal mark
    const i = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    dec = s.slice(i + 1); s = s.slice(0, i);
  } else if (dots + commas === 1) {
    const i = s.search(/[.,]/); const tail = s.slice(i + 1);
    if (tail.length > 3) return null;
    if (tail.length <= 2) { dec = tail; s = s.slice(0, i); } // 3 digits after a single mark = thousands ("1,234")
  }
  if (dec.length > 2) return null;
  const whole = s.replace(/[.,]/g, '');
  if (!/^\d+$/.test(whole) || whole.length > 12) return null;
  const minor = Number(whole) * 100 + Number((dec + '00').slice(0, 2));
  return Number.isSafeInteger(minor) ? minor : null;
}
module.exports = { normalizeDigits, amountToMinor };

};
__m["redact"]=function(module,exports,require){
const { normalizeDigits } = req('digits');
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

};
__m["extract"]=function(module,exports,require){
// Signal-based field extraction. Used when no exact template matches, so a changed wording,
// a missing segment or a truncated SMS still yields fields instead of nothing.
// Never returns the message text: only the fields.
const { normalizeDigits, amountToMinor } = req('digits');

const CUR = '(?:جنيه|جنية|ج\\.م\\.?|جم|EGP|LE|L\\.E\\.?)';

function normalizeText(s) {
  return normalizeDigits(String(s == null ? '' : s))
    .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function all(text, re) {
  const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
  const r = new RegExp(re.source, flags);
  const out = []; let m;
  while ((m = r.exec(text))) { out.push({ m, start: m.index, end: m.index + m[0].length }); if (m.index === r.lastIndex) r.lastIndex++; }
  return out;
}

// An amount must sit next to a currency token; a bare number is never taken as money.
const AMOUNT_AFTER = new RegExp('([0-9][0-9.,]*)\\s*' + CUR, 'gi');
const AMOUNT_BEFORE = new RegExp(CUR + '\\s*([0-9][0-9.,]*)', 'gi');
function amounts(text) {
  const found = [];
  for (const h of all(text, AMOUNT_AFTER)) { const v = amountToMinor(h.m[1]); if (v !== null) found.push({ minor: v, start: h.start, end: h.end }); }
  for (const h of all(text, AMOUNT_BEFORE)) { const v = amountToMinor(h.m[1]); if (v !== null) found.push({ minor: v, start: h.start, end: h.end }); }
  return found.sort((a, b) => a.start - b.start);
}

// Marketing clauses carry amounts too ("قسيمة 1000ج", "بدل 225"). Amounts inside them are ignored.
const PROMO = /(قسيمة|كاش\s*باك|cash\s*back|cashback|خصم|discount|هدايا|هدية|كوبون|coupon|spin|سبين|بدل\s*[0-9]|off\s*[0-9])/gi;
function promoMask(text) { return all(text, PROMO).map(h => [h.start, Math.min(text.length, h.end + 60)]); }
const masked = (pos, mask) => mask.some(([a, b]) => pos >= a && pos < b);

// A wallet sender can send promotions too. Strip only a marketing tail following an
// independently complete receipt; otherwise the entire message is non-transactional.
const MARKETING = /(?<![\p{L}\p{N}])(?:(?:مبروك|(?:ما\s*)?متنساش|(?:ما\s*)?تنساش|فاضلك|باقيلك)(?=.{0,65}(?:كسبت|تكسب|هتكسب|هدية|مكافأة|عرض\s+التحويل))|ك?هدي[ةه]|هداي[اى]|هديتك|قسيم[ةه]|كوبون|جوائز|جائز[ةه]|مكاف[أا]?[ةه]|مكافآت|كاش[ -]*باك|هتكسب|اكسب|اكسبوا|تكسب|كسبت|فزت|احصل\s+عل[ىي]|استمتع\s+ب|عروض(?:نا|ك)?|عرض\s+(?:جديد|خاص|حصري|لفترة|لعملاء)|خصم\s*\d+[.,]?\d*\s*%|cash[ -]*back|gift(?:s|\s+card)?|prize|reward(?:s)?|bonus|voucher|coupon|special\s+offer|limited[ -]time\s+offer|spin[_ -]the[_ -]wheel)(?![\p{L}\p{N}])/iu;
const COMPLETE_AR = /(?:^|[:：]\s*)(?:تم\s+(?:بنجاح\s+)?(?:[اإ]ستلام|تحويل|[اإ]رسال|سحب|[اإ]يداع|دفع|استرداد)|استلمت|حوّ?لت|[اأ]رسلت|سحبت|[اأ]ودعت|دفعت)\s+(?:(?:مبلغ|مبلغا|قيمة)\s+)?$/iu;
const COMPLETE_EN = /(?:^|[:：]\s*)(?:(?:you\s+)?(?:received|sent|transferred|paid|withdrew|deposited)|(?:transfer|withdrawal|deposit|payment|refund)\s+of)\s*$/i;
function beforeMarketing(text) {
  const match = MARKETING.exec(text);
  if (!match) return {text, marketing:false};
  const head = text.slice(0, match.index).trim();
  for (const amount of amounts(head)) {
    if (!(amount.minor > 0)) continue;
    const lead = head.slice(0, amount.start);
    const details = head.slice(amount.end);
    const complete = COMPLETE_AR.test(lead) || (COMPLETE_EN.test(lead) &&
      (!/\bof\s*$/i.test(lead) || /\b(?:completed|successful|received|credited)\b/i.test(details)));
    if (!complete) continue;
    const endpoint = labeledPhone(details, COUNTERPARTY_LABELS);
    const balance = amountAfterLabel(details, /(?:رصيد(?:ك|\s+محفظتك|\s+حسابك|\s+الحالي)|(?:current|available)\s+balance)/gi);
    if (endpoint || refNumber(details) || balance !== null) return {text:head, marketing:true};
  }
  return {text:'', marketing:true};
}


// Money-flow verbs. Direction is about money movement only, never an accounting category.
const VERBS = [
  { re: /(?:تم\s+)?(?:إستلام|استلام|استلمت|received|receive)/gi, direction: 'in', kind: 'receive' },
  { re: /(?:تم\s+)?(?:تحويل|حولت|transfer(?:red)?|sent|إرسال|ارسال|أرسلت|ارسلت)/gi, direction: 'out', kind: 'send' },
  { re: /(?:تم\s+)?(?:سحب|withdraw(?:al)?)/gi, direction: 'out', kind: 'withdraw' },
  { re: /(?:تم\s+)?(?:إيداع|ايداع|deposit)/gi, direction: 'in', kind: 'deposit' },
  { re: /(?:استرداد|مرتجع|refund)/gi, direction: 'in', kind: 'refund' },
  { re: /(?:تم\s+)?(?:دفع|payment|paid)/gi, direction: 'out', kind: 'send' },
];
function verbs(text) {
  const out = [];
  for (const v of VERBS) for (const h of all(text, v.re)) out.push({ direction: v.direction, kind: v.kind, start: h.start, end: h.end });
  return out.sort((a, b) => a.start - b.start);
}

const PHONE = /(?<![0-9])(?:\+?20)?(01[0125][0-9]{8})(?![0-9])/g;
function phones(text) { return all(text, PHONE).map(h => ({ value: h.m[1], start: h.start, end: h.end })); }
function labeledPhone(text, labels) {
  for (const p of phones(text)) {
    const before = text.slice(Math.max(0, p.start - 30), p.start);
    if (labels.some(l => l.test(before))) return p.value;
  }
  return null;
}
const WALLET_LABELS = [/محفظتك/, /محفظة/, /wallet/i];
const COUNTERPARTY_LABELS = [/من\s+رقم/, /الى\s+رقم/, /إلى\s+رقم/, /لرقم/, /من\s+محفظة/, /\bfrom\s/i, /\bto\s/i];

const REF = /(?:رقم\s+العملية|رقم\s+المرجع|المرجع|reference|ref|transaction\s*(?:id|no|number)?|رقم\s+التحويل)[\s:：.\-]*([0-9]{2,20})/i;
function refNumber(text) { const m = text.match(REF); return m ? m[1] : null; }

const BALANCE_LABEL = /(?:رصيد|balance)/gi;
const FEE_LABEL = /(?:رسوم|مصاريف|\bfees?\b)/gi;

// A balance is private evidence and never the transaction amount. Read only the
// number immediately following a balance label; don't jump to a reference, date or later price.
const REPORTED_BALANCE = /(?:رصيدك(?:\s+(?:الحال[ىي]|المتاح))?|رصيد\s+(?:محفظتك|حسابك)(?:\s+ف[يى]\s+(?:فودافون\s+كاش|أورنج\s+كاش|وي\s+باي|اتصالات\s+كاش))?(?:\s+(?:الحال[ىي]|المتاح))?|الرصيد\s+(?:الحال[ىي]|المتاح)|(?:available|current|remaining)\s+balance|(?:wallet|account)\s+balance)/giu;
function reportedBalance(text) {
  for (const label of all(text, REPORTED_BALANCE)) {
    const after = text.slice(label.end);
    const match = /^\s*(?:[:：=]\s*)?(?:هو\s+|is\s+)?\.?\s*(?:EGP\s*)?(\d(?:[\d.,]*\d)?)(?![\d.,]+\d)(?=$|[\s.,؛،]|جنيه|جنية|ج\.م|EGP\b)/iu.exec(after);
    if (!match || /^01\d{9}$/.test(match[1])) continue;
    const tail = after.slice(match[0].length);
    if (/^[.,]?\s*[:/\-]\s*\d/.test(tail)) continue; // time, date or number range
    const value = amountToMinor(match[1]);
    if (value !== null && value >= 0 && value <= 100000000000) return value;
  }
  return null;
}

function amountAfterLabel(text, labelRe, mask = [], window = 70) {
  for (const h of all(text, labelRe)) {
    const seg = text.slice(h.end, h.end + window);
    const hit = amounts(seg)[0];
    if (!hit) continue;
    if (masked(h.end + hit.start, mask)) continue;
    return hit.minor;
  }
  return null;
}

// ISO first: a year-first date must not be read as day-month with the year cut to two digits.
const DATE_ISO = /(?<![0-9])(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?![0-9])/;
const DATE = /(?<![0-9])([0-9]{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?![0-9])/;
const TIME = /(?<![0-9])([0-9]{1,2}):([0-9]{2})(?::[0-9]{2})?(?![0-9])/;
function dateTime(text) {
  const d = text.match(DATE_ISO) || text.match(DATE); const t = text.match(TIME);
  if (!d) return { date: null, time: t ? [t[1], t[2]] : null };
  return { date: [d[1], d[2], d[3]], time: t ? [t[1], t[2]] : null };
}

const NAME_LABEL = /(?:بإسم|باسم|المسجل\s+بإسم|المسجل\s+باسم|name\s*:|اسم\s+المستلم)[\s:：]*/i;
function nameAfterLabel(text) {
  const h = all(text, NAME_LABEL)[0];
  if (!h) return null;
  const seg = text.slice(h.end, h.end + 80);
  const stop = seg.search(/\s(?:على|علي|رقم|رصيد|تاريخ|بنجاح|فى|في)(?=\s)|[.,،\n]/);
  const raw = (stop === -1 ? seg.slice(0, 60) : seg.slice(0, stop)).trim();
  return raw || null;
}

const PROVIDER_HINTS = [
  { re: /vodafone|فودافون/i, provider: 'vodafone_cash' },
  { re: /etisalat|ايتصالات|اتصالات|\be&/i, provider: 'etisalat_cash' },
  { re: /orange|اورنج|أورنج/i, provider: 'orange_cash' },
  { re: /\bwe\s*(?:pay)?\b|وي\s*باي/i, provider: 'we_pay' },
];
function providerFromText(text) { for (const p of PROVIDER_HINTS) if (p.re.test(text)) return p.provider; return null; }
// The sender is matched against the known sender IDs (rules/trusted-senders.json), exactly, after dropping case and
// separators: "VF-Cash", "vf cash" and "VFCASH" are one ID. No substring matching, so a notification title such as
// "Messages" or a contact name can never be read as a provider. InstaPay is a bank rail, not one of the four wallet
// providers, so it stays unknown (a review item) on purpose.
const SENDER_PROVIDERS = {
  VODAFONECASH: 'vodafone_cash', VFCASH: 'vodafone_cash', VODAFONE: 'vodafone_cash',
  ETISALATCASH: 'etisalat_cash', ECASH: 'etisalat_cash', ETISALAT: 'etisalat_cash', ETMONEY: 'etisalat_cash', EMONEY: 'etisalat_cash',
  ORANGECASH: 'orange_cash', ORANGE: 'orange_cash',
  WEPAY: 'we_pay', WE: 'we_pay',
};
const senderKey = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
function providerFromSender(sender) {
  if (!sender) return null;
  const raw = String(sender).trim();
  if (raw.toUpperCase() === 'E&') return 'etisalat_cash';
  return SENDER_PROVIDERS[senderKey(raw)] || null;
}


// Scam signals. These never change what is extracted and never block a message on their own: they force a
// record to a human review even when the read is confident. Codes only, never text.
const LINK = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|me|ly|app|info|xyz|shop|link|top)\b)/i;
const CLICK = /(?:اضغط|اضغطي|اضغطوا|ادخل|دخول|سجل|سجّل|فعّل|فعل|استلم|اقبل|click|verify|login|log\s*in|sign\s*in|claim|confirm)/i;
const ASKS_DATA = /(?:بياناتك|بيانات\s*البطاقة|رقم\s*البطاقة|كلمة\s*السر|كلمة\s*المرور|الرقم\s*السري|رمز\s*التحقق|كود\s*التحقق|الرقم\s*القومي|\botp\b|password|card\s*number|\bcvv\b|\bpin\b)/i;
const PRIZE = /(?:مبروك|جائزة|فزت|كسبت|هدية|قسيمة|كاش\s*باك|cashback|coupon|prize|winner|reward|استرداد\s*مبلغ|refund\s*your)/i;
const URGENT = /(?:خلال\s*24|فورًا|فورا|بسرعة|آخر\s*فرصة|سيتم\s*(?:إغلاق|ايقاف|إيقاف)|\burgent\b|immediately|within\s*24)/i;
function scamSignals(text) {
  const out = [];
  const link = LINK.test(text), click = CLICK.test(text), data = ASKS_DATA.test(text), urgent = URGENT.test(text);
  if (link && click) out.push('link_with_click');
  if (data) out.push('asks_for_credentials');
  if (PRIZE.test(text) && (link || click || urgent)) out.push('prize_bait');
  if (urgent && (link || data)) out.push('urgency_pressure');
  return out;
}

module.exports = { normalizeText, amounts, promoMask, masked, beforeMarketing, verbs, phones, labeledPhone, refNumber, amountAfterLabel, reportedBalance,
  dateTime, nameAfterLabel, providerFromText, providerFromSender, scamSignals, WALLET_LABELS, COUNTERPARTY_LABELS, BALANCE_LABEL, FEE_LABEL };

};
__m["rules"]=function(module,exports,require){
// Declarative rule packs. Rules are data only: regex source strings with limits, never code.
const ENGINE_VERSION = 1;
const LIMITS = { maxInput: 1000, maxPatternLen: 300, maxRules: 200, maxPackBytes: 100000 };
const KINDS = ['receive', 'send', 'withdraw', 'deposit', 'fee', 'cancel', 'refund'];
const DIRECTIONS = ['in', 'out', 'none'];
const PROVIDERS = ['vodafone_cash', 'orange_cash', 'etisalat_cash', 'we_pay'];
// Reject patterns with nested quantifiers or backreferences (ReDoS shapes).
function patternIsSafe(src) {
  if (typeof src !== 'string' || src.length === 0 || src.length > LIMITS.maxPatternLen) return false;
  if (/\\[1-9]/.test(src)) return false;
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/.test(src)) return false;
  if (/\(\?[=!<]/.test(src)) return false;
  try { new RegExp(src, 'u'); } catch (e) { return false; }
  return true;
}
function validatePack(pack) {
  const errs = [];
  if (!pack || typeof pack !== 'object') return ['not_object'];
  if (!Number.isInteger(pack.version) || pack.version < 1) errs.push('bad_version');
  if (!(pack.engineMin <= ENGINE_VERSION && ENGINE_VERSION <= pack.engineMax)) errs.push('engine_incompatible');
  if (!Array.isArray(pack.rules) || pack.rules.length === 0 || pack.rules.length > LIMITS.maxRules) errs.push('bad_rules');
  else pack.rules.forEach((r, i) => {
    if (!PROVIDERS.includes(r.provider)) errs.push(`rule${i}:provider`);
    if (!KINDS.includes(r.kind)) errs.push(`rule${i}:kind`);
    if (!DIRECTIONS.includes(r.direction)) errs.push(`rule${i}:direction`);
    if (!patternIsSafe(r.pattern)) errs.push(`rule${i}:pattern`);
    if (!r.id || typeof r.id !== 'string') errs.push(`rule${i}:id`);
    const allowed = ['amount', 'fee', 'wallet', 'counterparty', 'balance', 'name', 'ref', 'date', 'time'];
    if (!r.groups || Object.keys(r.groups).some(k => !allowed.includes(k))) errs.push(`rule${i}:groups`);
  });
  return errs;
}
module.exports = { ENGINE_VERSION, LIMITS, KINDS, PROVIDERS, patternIsSafe, validatePack };

};
__m["key"]=function(module,exports,require){
// The idempotency key for one parsed record, computed from financial identity only: never from the text.
// The notification path and the manual share path both compute it, so one message captured twice is one record.
const { hmacHex } = req('sha256');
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

};
__m["parse"]=function(module,exports,require){
const crypto = req('crypto-shim');
const { normalizeDigits, amountToMinor } = req('digits');
const { isSensitive } = req('redact');
const { LIMITS } = req('rules');
const X = req('extract');
const compiled = new WeakMap();
function compile(pack) {
  if (!compiled.has(pack)) compiled.set(pack, pack.rules.map(r => ({ r, re: new RegExp(r.pattern, 'u') })));
  return compiled.get(pack);
}
const CAIRO_OFFSET = '+02:00'; // Egypt has used DST since 2023; the fixed offset is a known simplification, see docs.
const p2 = n => String(n).padStart(2, '0');
/**
 * A date from a message, worked out instead of assumed. The parts are tried in the two orders a wallet SMS
 * really uses — day-month-year (01-12-26) and year-month-day (26-12-01) — and a four-digit part decides it:
 * first is ISO, last is day-month-year. Whichever reading lands near the moment the message arrived wins;
 * a reading that would put the record years away is refused. A wrong date on a record is worse than no date.
 */
function toIso(date, time, receivedAt) {
  if (!date) return null;
  const m = normalizeDigits(date).match(/^(\d{1,4})[\/-](\d{1,2})[\/-](\d{1,4})$/);
  if (!m) return null;
  const a = m[1], b = m[2], c = m[3];
  const cands = a.length === 4 ? [[a, b, c]]
    : c.length === 4 ? [[c, b, a]]
    : [['20' + c, b, a], ['20' + a, b, c]];
  const t = time ? normalizeDigits(time).match(/^(\d{1,2}):(\d{2})/) : null;
  if (t && (Number(t[1]) > 23 || Number(t[2]) > 59)) return null;
  const hhmm = t ? p2(t[1]) + ':' + t[2] : '00:00';
  const DAY = 24 * 60 * 60 * 1000;
  const ref = receivedAt ? Date.parse(receivedAt) : NaN;
  let best = null, bestGap = Infinity;
  for (const [y, mo, d] of cands) {
    if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) continue;
    if (Number(y) < 2000 || Number(y) > 2100) continue;
    if (Number(d) > new Date(Date.UTC(Number(y), Number(mo), 0)).getUTCDate()) continue;   // 31 February is not a date
    const iso = `${y}-${p2(mo)}-${p2(d)}T${hhmm}:00${CAIRO_OFFSET}`;
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) continue;                                   // a day the month does not have
    if (Number.isFinite(ref) && (at < ref - 400 * DAY || at > ref + 7 * DAY)) continue;
    const gap = Number.isFinite(ref) ? Math.abs(at - ref) : 0;
    if (gap < bestGap) { best = iso; bestGap = gap; }
  }
  return best;
}
const last4 = s => { const d = normalizeDigits(s || '').replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : null; };
// refHash: salted per organisation so the raw reference number is never stored or logged.
function refHash(ref, salt) { return ref ? crypto.createHmac('sha256', salt).update(normalizeDigits(ref).replace(/\s/g, '')).digest('hex').slice(0, 32) : null; }

const salt2 = s => s + ':balance';
// The counterparty number is compared across records as a salted hash, so "known number" checks never need
// the number itself. Same key contract as refHash: the salt is the HMAC key.
const cpHash = (p, salt) => (p ? refHash(p, salt + ':counterparty') : null);
const clean = (v, max) => (v == null ? null : String(v).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || null);
const phone = v => { const d = normalizeDigits(v || '').replace(/\D/g, ''); return d.length >= 8 && d.length <= 15 ? d : null; };
const band = c => (c >= 90 ? 'high' : c >= 60 ? 'review' : 'low');

// Exact template path: signed rule packs. Highest confidence, never tolerant.
function templateParse(t, pack, { receivedAt, orgSalt }) {
  for (const { r, re } of compile(pack)) {
    const m = t.match(re); if (!m) continue;
    const g = {}; for (const [k, i] of Object.entries(r.groups)) g[k] = m[i];
    const amountMinor = amountToMinor(g.amount || '');
    if (amountMinor === null || amountMinor <= 0) continue;
    const feeMinor = g.fee ? amountToMinor(g.fee) : null;
    const occurredAt = toIso(g.date, g.time, receivedAt);
    const balanceOk = g.balance ? amountToMinor(g.balance) !== null : false;
    let conf = r.baseConfidence || 70;
    if (occurredAt) conf += 10; if (g.ref) conf += 10; if (g.wallet) conf += 5; if (balanceOk) conf += 0;
    if (!occurredAt) conf -= 10;
    conf = Math.max(0, Math.min(100, conf));
    return { status: 'parsed', summary: {
      provider: r.provider, kind: r.kind, direction: r.direction, // direction (money flow) is separate from any accounting category
      amountMinor, feeMinor, currency: 'EGP', walletLast4: last4(g.wallet), counterpartyLast4: last4(g.counterparty),
      occurredAt, receivedAt, confidence: conf, confidenceBand: band(conf),
      balanceHash: g.balance && balanceOk ? refHash(String(amountToMinor(g.balance)), salt2(orgSalt)) : null,
      ruleId: r.id, ruleVersion: pack.version, refHash: refHash(g.ref, orgSign(orgSalt)),
      counterpartyHash: cpHash(phone(g.counterparty), orgSign(orgSalt)), scamFlags: X.scamSignals(t) },
      private: { counterpartyName: clean(g.name, 60), counterpartyPhone: phone(g.counterparty), walletPhone: phone(g.wallet),
        reference: g.ref ? normalizeDigits(g.ref).replace(/\s/g, '').slice(0, 40) : null } };
  }
  return null;
}

// Tolerance path: no template matched, so read the fields off signals instead of dropping the message.
// Capped at 89 confidence: a tolerant parse can never reach the high band and can never post anything by itself.
function tolerantParse(t, pack, { receivedAt, orgSalt, sender }) {
  const mask = X.promoMask(t);
  const verb = X.verbs(t)[0] || null;
  let amountMinor = null, amountFromVerb = false;
  if (verb) {
    const seg = t.slice(verb.end, verb.end + 70);
    for (const a of X.amounts(seg)) if (!X.masked(verb.end + a.start, mask)) { amountMinor = a.minor; amountFromVerb = true; break; }
  }
  if (!amountMinor) {
    const cands = X.amounts(t).filter(a => !X.masked(a.start, mask));
    if (cands.length === 1) amountMinor = cands[0].minor;
  }
  if (!amountMinor || amountMinor <= 0) return { status: 'unknown', reason: 'no_amount' };
  const provider = X.providerFromSender(sender) || X.providerFromText(t);
  const ref = X.refNumber(t);
  const dt = X.dateTime(t);
  const occurredAt = dt.date ? toIso(dt.date[0] + '-' + dt.date[1] + '-' + dt.date[2], dt.time ? dt.time[0] + ':' + dt.time[1] : null, receivedAt) : null;
  const balance = X.amountAfterLabel(t, X.BALANCE_LABEL, mask);
  const fee = X.amountAfterLabel(t, X.FEE_LABEL, mask);
  const counterparty = X.labeledPhone(t, X.COUNTERPARTY_LABELS);
  const wallet = X.labeledPhone(t, X.WALLET_LABELS);
  // Two independent signals before we call it a transaction; one alone is a guess.
  const signals = [!!provider, !!verb, !!ref, balance !== null, !!counterparty || !!wallet, !!occurredAt].filter(Boolean).length;
  // An amount that sits right after a money verb is itself strong evidence; anything weaker needs a second signal.
  if (signals < 2 && !(verb && amountFromVerb)) return { status: 'unknown', reason: 'weak_signals' };
  const kind = verb ? verb.kind : 'unknown';
  const direction = verb ? verb.direction : 'none';
  let conf = 45 + (provider ? 15 : 0) + (verb ? 10 : 0) + (ref ? 10 : 0) + (occurredAt ? 10 : 0) + (counterparty || wallet ? 5 : 0) + (balance !== null ? 5 : 0);
  conf = Math.min(89, conf); if (kind === 'unknown' || direction === 'none') conf = Math.min(55, conf);
  return { status: 'parsed', summary: {
    provider: provider || 'unknown', kind, direction, amountMinor, feeMinor: fee, currency: 'EGP',
    walletLast4: last4(wallet), counterpartyLast4: last4(counterparty), occurredAt, receivedAt,
    confidence: conf, confidenceBand: band(conf),
    balanceHash: balance !== null ? refHash(String(balance), salt2(orgSalt)) : null,
    ruleId: 'tolerant', ruleVersion: pack.version, refHash: refHash(ref, orgSign(orgSalt)),
    counterpartyHash: cpHash(phone(counterparty), orgSign(orgSalt)), scamFlags: X.scamSignals(t) },
    private: { counterpartyName: clean(X.nameAfterLabel(t), 60), counterpartyPhone: phone(counterparty), walletPhone: phone(wallet),
      reference: ref ? String(ref).slice(0, 40) : null } };
}
const orgSign = s => s; // keeps the salt contract explicit at both call sites

// Returns { status: 'blocked'|'unknown'|'parsed', summary?, private? }.
// summary: non-identifying fields, safe for counts and the shop's list for staff.
// private: customer personal data (name, full numbers, raw reference). It belongs ONLY in the shop's own inbox record.
// The whole message text is never returned or stored.
function parseMessage(text, pack, opts) {
  const { receivedAt, orgSalt, tolerant = true, sender = null } = opts || {};
  if (typeof text !== 'string' || !text.trim()) return { status: 'unknown', reason: 'empty' };
  if (text.length > LIMITS.maxInput) return { status: 'unknown', reason: 'too_long' };
  if (isSensitive(text)) return { status: 'blocked', reason: 'sensitive' };
  const t = X.normalizeText(text);
  // A failed, cancelled or pending event is not a completed movement, even if an amount matches a rule.
  const outcome = t.slice(0, 140);
  if (/^(?:فشل|تعذر|لم يتم|جاري|جار |قيد التنفيذ|تم إلغاء|تم الغاء|pending|failed|cancelled|canceled)\s|(?:العملية|التحويل|transaction|transfer)\s+(?:فشلت|فشل|معلق|ملغى|قيد التنفيذ|failed|pending|cancelled|canceled)/iu.test(outcome)) {
    return {status:'blocked', reason:'not_completed'};
  }
  const receipt = X.beforeMarketing(t);
  if (!receipt.text) return {status:'unknown', reason:'promotional'};
  const finishReceipt = parsed => {
    if (receipt.marketing) parsed.summary.scamFlags = X.scamSignals(t);
    const reported = X.reportedBalance(receipt.text);
    if (reported !== null && ['in','out'].includes(parsed.summary.direction)) {
      parsed.private.balanceAfterMinor = reported;
    }
    return parsed;
  };
  const exact = templateParse(receipt.text, pack, { receivedAt, orgSalt });
  if (exact) return finishReceipt(exact);
  if (!tolerant) return { status: 'unknown', reason: 'no_template' };
  const result = tolerantParse(receipt.text, pack, { receivedAt, orgSalt, sender });
  if (result.status === 'parsed') return finishReceipt(result);
  if (receipt.marketing) return {status:'unknown', reason:'promotional'};
  const verifiedProvider = X.providerFromSender(sender);
  const verb = X.verbs(t)[0];
  const financialContext = verb && verb.start < 36 && (X.refNumber(t) || X.BALANCE_LABEL.test(t));
  if (verifiedProvider && financialContext && !X.promoMask(t).length) {
    return {status:'unknown', reason:'financial_template', reviewProvider:verifiedProvider};
  }
  return result;
}
module.exports = { parseMessage, refHash };

};
__m["crypto-shim"]=function(module,exports,require){var s=req("sha256");function stream(fn){var parts=[];return{update:function(d){parts.push(String(d));return this;},digest:function(){return fn(parts.join(""));}};}module.exports={createHmac:function(alg,key){return stream(function(msg){return s.hmacHex(String(key),msg);});},createHash:function(){return stream(function(msg){return s.hashHex(msg);});}};};
var P=req("parse");
var DEVICE_PACK={"version":1,"engineMin":1,"engineMax":1,"rules":[{"id":"vf-receive-synth","provider":"vodafone_cash","kind":"receive","direction":"in","baseConfidence":75,"pattern":"استلمت ([\\d.,]+) جنيه من (\\d{11}) .*?رقم العملية (\\d+) .*?(\\d{1,2}/\\d{1,2}/\\d{4}) (\\d{1,2}:\\d{2})","groups":{"amount":1,"wallet":2,"ref":3,"date":4,"time":5}},{"id":"vf-send-synth","provider":"vodafone_cash","kind":"send","direction":"out","baseConfidence":75,"pattern":"تم تحويل ([\\d.,]+) جنيه الى (\\d{11}) .*?رسوم ([\\d.,]+) .*?رقم العملية (\\d+) .*?(\\d{1,2}/\\d{1,2}/\\d{4}) (\\d{1,2}:\\d{2})","groups":{"amount":1,"wallet":2,"fee":3,"ref":4,"date":5,"time":6}},{"id":"or-withdraw-synth","provider":"orange_cash","kind":"withdraw","direction":"out","baseConfidence":75,"pattern":"Withdrawal of EGP ([\\d.,]+) completed\\. Ref (\\d+)\\. (\\d{1,2}/\\d{1,2}/\\d{4}) (\\d{1,2}:\\d{2})","groups":{"amount":1,"ref":2,"date":3,"time":4}},{"id":"or-refund-synth","provider":"orange_cash","kind":"refund","direction":"in","baseConfidence":70,"pattern":"Refund of EGP ([\\d.,]+) received\\. Ref (\\d+)","groups":{"amount":1,"ref":2}},{"id":"vf-receive-sms-1","provider":"vodafone_cash","kind":"receive","direction":"in","baseConfidence":75,"pattern":"تم استلام مبلغ ([\\d.,]+) جنيه من رقم (\\d{11}) المسجل بإسم (.{1,60}?) على رقم محفظتك (\\d{11})\\.? رصيدك الحالي: ([\\d.,]+) جنيه تاريخ العملية: (\\d{1,2}-\\d{1,2}-\\d{2,4}) (\\d{1,2}:\\d{2}) رقم العملية: (\\d+)","groups":{"amount":1,"counterparty":2,"name":3,"wallet":4,"balance":5,"date":6,"time":7,"ref":8}},{"id":"vf-receive-sms-1-timefirst","provider":"vodafone_cash","kind":"receive","direction":"in","baseConfidence":75,"pattern":"تم استلام مبلغ ([\\d.,]+) جنيه من رقم (\\d{11}) المسجل بإسم (.{1,60}?) على رقم محفظتك (\\d{11})\\.? رصيدك الحالي: ([\\d.,]+) جنيه تاريخ العملية: (\\d{1,2}:\\d{2}) (\\d{1,2}-\\d{1,2}-\\d{2,4}) رقم العملية: (\\d+)","groups":{"amount":1,"counterparty":2,"name":3,"wallet":4,"balance":5,"time":6,"date":7,"ref":8}},{"id":"et-receive-sms-1","provider":"etisalat_cash","kind":"receive","direction":"in","baseConfidence":75,"pattern":"تم [إا]ستلام مبلغ ([\\d.,]+) ج\\.م\\.? من رقم (\\d{11}) المسجل بإسم (.{1,60}?) بنجاح\\.? رصيد محفظتك الحال[ىي] ([\\d.,]+) ج\\.م","groups":{"amount":1,"counterparty":2,"name":3,"balance":4}},{"id":"et-send-sms-1","provider":"etisalat_cash","kind":"send","direction":"out","baseConfidence":75,"pattern":"تم تحويل مبلغ ([\\d.,]+) ج\\.م\\.? الى رقم (\\d{11}) بنجاح\\.? رسوم التحويل ([\\d.,]+) جنيه\\.? رصيد محفظتك الحال[ىي] \\.?(\\d[\\d.,]*\\d)","groups":{"amount":1,"counterparty":2,"fee":3,"balance":4}},{"id":"vf-send-sms-1","provider":"vodafone_cash","kind":"send","direction":"out","baseConfidence":75,"pattern":"تم تحويل ([\\d.,]+) جنيه لرقم (\\d{11}) مصاريف الخدمة ([\\d.,]+) جنيه رصيد حسابك ف[يى] فودافون كاش الحالي \\.?(\\d[\\d.,]*\\d)\\.? ?تاريخ العملية ?:? ?(\\d{1,2}-\\d{1,2}-\\d{2,4}) (\\d{1,2}:\\d{2}) ?:? ?رقم العملية ?:? ?(\\d+)","groups":{"amount":1,"counterparty":2,"fee":3,"balance":4,"date":5,"time":6,"ref":7}},{"id":"vf-send-sms-1-timefirst","provider":"vodafone_cash","kind":"send","direction":"out","baseConfidence":75,"pattern":"تم تحويل ([\\d.,]+) جنيه لرقم (\\d{11}) مصاريف الخدمة ([\\d.,]+) جنيه رصيد حسابك ف[يى] فودافون كاش الحالي \\.?(\\d[\\d.,]*\\d)\\.? ?تاريخ العملية ?:? ?(\\d{1,2}:\\d{2}) (\\d{1,2}-\\d{1,2}-\\d{2,4}) ?:? ?رقم العملية ?:? ?(\\d+)","groups":{"amount":1,"counterparty":2,"fee":3,"balance":4,"time":5,"date":6,"ref":7}}]};
var KEY=req("key");
window.WalletParse={parse:function(text,opts){opts=opts||{};return P.parseMessage(text,DEVICE_PACK,{receivedAt:opts.receivedAt||new Date().toISOString(),orgSalt:opts.orgSalt||"",sender:opts.sender||null});},key:function(summary,orgSalt){return KEY.summaryKey(summary,orgSalt||"");},version:2};
})();