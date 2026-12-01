'use strict';
const DAY = 86400000;
// Definitions are returned with the numbers so the UI can show them.
function accountStats(users, now = Date.now()) {
  users = [...new Map(users.filter(u => u.uid).map(u => [u.uid, u])).values()];
  const uniq = a => new Set(a.filter(Boolean)).size;
  const since = d => users.filter(u => u.createdAt >= now - d * DAY).length;
  const active = d => users.filter(u => u.lastSignIn >= now - d * DAY && !u.disabled).length;
  const byProvider = {};
  users.forEach(u => [...new Set(u.providers)].filter(p => ['password', 'google.com', 'phone', 'apple.com'].includes(p)).forEach(p => { byProvider[p] = (byProvider[p] || 0) + 1; }));
  const total = users.length;
  const pct = (n) => total ? Math.round(n / total * 1000) / 10 : null;
  return {
    updatedAt: new Date(now).toISOString(),
    registrations: [7, 30].map(days => ({
      days,
      current: since(days),
      previous: users.filter(u => u.createdAt >= now - days * 2 * DAY && u.createdAt < now - days * DAY).length
    })),
    totalAccounts: total, uniqueUids: uniq(users.map(u => u.uid)),
    uniqueEmails: uniq(users.map(u => (u.email || '').toLowerCase())),
    verifiedEmails: uniq(users.filter(u => u.emailVerified).map(u => (u.email || '').toLowerCase())),
    uniquePhones: uniq(users.map(u => u.phone)),
    signupsToday: since(1), signupsWeek: since(7), signupsMonth: since(30),
    disabled: users.filter(u => u.disabled).length,
    incomplete: users.filter(u => !u.onboarded).length,
    onboardingRatePct: pct(users.filter(u => u.onboarded).length),
    emailVerifiedRatePct: pct(users.filter(u => u.emailVerified).length),
    providers: { byProvider, multiProviderAccounts: users.filter(u => u.providers.length > 1).length,
      note: 'عدد المزودين لا يساوي عدد المستخدمين: الحساب الواحد ممكن يرتبط بأكتر من مزود.' },
    // Last sign-in is only a proxy for activity (Firebase metadata), not real usage.
    activity: { dauProxy: active(1), wauProxy: active(7), mauProxy: active(30),
      definition: 'تقدير من آخر تسجيل دخول، مش استخدام فعلي. الاستخدام الفعلي محتاج حدث موثوق بدون بيانات مالية.' },
    unavailable: ['visitToSignupConversion', 'firstTransactionEvent', 'retention', 'signupMethodOrigin'],
  };
}
module.exports = { accountStats };
