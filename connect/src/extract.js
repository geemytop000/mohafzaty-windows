'use strict';
// Signal-based field extraction. Used when no exact template matches, so a changed wording,
// a missing segment or a truncated SMS still yields fields instead of nothing.
// Never returns the message text: only the fields.
const { normalizeDigits, amountToMinor } = require('./digits');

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
