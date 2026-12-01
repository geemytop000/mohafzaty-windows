'use strict';
// Shaped after ONE real e& transfer-out SMS and ONE real Vodafone Cash transfer-out SMS the owner shared (screenshots, 2026-12-01).
// Names, numbers, amounts, balances, dates and references are all synthetic. One sample per provider does NOT prove support.
// e& real sample had no date and no reference. Vodafone real sample: date and time order is not certain from the screenshot.
const eandPromo = ' استخدم etisalat money هتكسب و العب هتكسب هدايا تانية كتير http://spr.ly/ Spin_The_Wheel وكمان تقدر تستمتع بخصم 30%على وجبة كومبو من Buffalo Burger ب 160 جنيه بدل225 لما تدفع ب http://etisalat money';
const vfPromo = ' حول فلوس لأي محفظة وزود فرصك تكسب قسيمة شراء بقيمة 1000ج! وكمان ممكن يجيلك لحد 100ج كاش باك. http://vf.eg/vfcash?id=money_transfer';
const eand = 'تم تحويل مبلغ 1200.00 ج.م الى رقم 01100000003 بنجاح. رسوم التحويل 1.00 جنيه. رصيد محفظتك الحالى 3055.40.';
const vf = (dt) => 'تم تحويل 150 جنيه لرقم 01000000004 مصاريف الخدمة 1 جنيه رصيد حسابك فى فودافون كاش الحالي 912.75. تاريخ العملية : ' + dt + ' : رقم العملية : 026000000002' + vfPromo;
module.exports = { eand: eand + eandPromo, eandBare: eand, vfDateFirst: vf('29-11-26 20:05'), vfTimeFirst: vf('20:05 29-11-26') };
