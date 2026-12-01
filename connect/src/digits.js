'use strict';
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
