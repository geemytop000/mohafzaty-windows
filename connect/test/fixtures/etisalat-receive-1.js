'use strict';
// Shaped after ONE real e& (etisalat money) "receive" SMS the owner shared (screenshot, 2026-12-01).
// Names, numbers and the balance value are synthetic. The real message had NO date and NO transaction reference,
// and the screenshot was cut off after the promo text. One sample does NOT prove provider support.
const head = 'تم إستلام مبلغ 2525.00 ج.م. من رقم 01100000001 المسجل بإسم Test User Two بنجاح. رصيد محفظتك الحالى 6119.54 ج.م. ';
const promo = 'استخدم etisalat money هتكسب و العب هتكسب هدايا تانية كتير http://spr.ly/ Spin_The_Wheel وكمان تقدر تستمتع بخصم 30%على وجبة كومبو من Buffalo Burger ب 160 جنيه بدل225 لما تدفع ب http://etisalat money';
module.exports = { full: head + promo, truncated: head + 'استخدم etisalat', headOnly: head };
