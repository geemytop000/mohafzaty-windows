'use strict';
// Shaped after ONE real Vodafone Cash "receive" SMS the owner shared (screenshot, 2026-12-01).
// All personal values are synthetic: names and 11-digit numbers are invented, the reference number is invented.
// Amount, balance and date are kept in the real shape. This is a single sample: it does NOT prove provider support.
const body = (date) => 'تم استلام مبلغ 2050 جنيه من رقم 01000000001 المسجل بإسم Test User One على رقم محفظتك 01000000002 ' +
  'رصيدك الحالي: 3972.29 جنيه تاريخ العملية: ' + date + ' رقم العملية: 026000000001 ' +
  'تابع كل مصروفاتك من تاريخ المعاملات على أبليكشن أنا فودافون http://vf.eg/ vfcash';
module.exports = { dateFirst: body('30-11-26 11:15'), timeFirst: body('11:15 30-11-26') };
