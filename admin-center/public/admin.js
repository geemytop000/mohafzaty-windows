'use strict';
// All values are inserted with textContent. No innerHTML with data, so no XSS from customer fields.
let TOKEN = '';
const main = document.getElementById('main');
const el = (t, props, ...kids) => { const e = document.createElement(t); Object.assign(e, props || {}); kids.flat().forEach(k => e.append(k)); return e; };
async function api(path, opts = {}) {
  const r = await fetch(path, { method: opts.method || 'GET', headers: Object.assign({ Authorization: 'Bearer ' + TOKEN }, opts.body ? { 'Content-Type': 'application/json' } : {}), body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
  if (opts.raw) return r; const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.status), { status: r.status }); return j;
}
const card = (label, v) => el('div', { className: 'card' }, el('b', { textContent: v === null || v === undefined ? 'غير متاح' : String(v) }), el('span', { textContent: label }));
const show = (...n) => { main.replaceChildren(...n); };
const fmt = t => t ? new Date(t).toLocaleDateString('ar-EG') : '-';
const views = {
  async stats() {
    const { accounts: a, subscriptions: s } = await api('/api/stats');
    show(el('h2', { textContent: 'الحسابات' }), el('div', { className: 'grid' },
      card('إجمالي الحسابات (UID فريد)', a.totalAccounts), card('بريد فريد', a.uniqueEmails), card('بريد مؤكد', a.verifiedEmails), card('هواتف فريدة', a.uniquePhones),
      card('تسجيلات اليوم', a.signupsToday), card('الأسبوع', a.signupsWeek), card('الشهر', a.signupsMonth), card('معطلة', a.disabled), card('غير مكتملة', a.incomplete),
      card('إكمال الإعداد %', a.onboardingRatePct), card('تأكيد البريد %', a.emailVerifiedRatePct)),
      el('h2', { textContent: 'مزودو التسجيل' }), el('div', { className: 'grid' }, ...Object.entries(a.providers.byProvider).map(([k, v]) => card(k, v)), card('حسابات بأكتر من مزود', a.providers.multiProviderAccounts)),
      el('p', { className: 'mut', textContent: a.providers.note }),
      el('h2', { textContent: 'النشاط (تقدير)' }), el('div', { className: 'grid' }, card('DAU', a.activity.dauProxy), card('WAU', a.activity.wauProxy), card('MAU', a.activity.mauProxy)),
      el('p', { className: 'mut', textContent: a.activity.definition }),
      el('h2', { textContent: 'الاشتراكات والإيرادات' }), el('p', { className: 'mut', textContent: s.reason || 'متاح' }),
      el('p', { className: 'mut', textContent: 'غير متاح حاليًا: ' + a.unavailable.join('، ') }));
  },
  async customers(state = { page: 1, q: '', status: '' }) {
    const j = await api(`/api/customers?page=${state.page}&q=${encodeURIComponent(state.q)}&status=${state.status}`);
    const q = el('input', { value: state.q, placeholder: 'بحث' }); const st = el('select', {}, ...[['', 'الكل'], ['active', 'نشط'], ['disabled', 'معطل'], ['incomplete', 'غير مكتمل']].map(([v, t]) => el('option', { value: v, textContent: t, selected: v === state.status })));
    const redo = () => views.customers({ page: 1, q: q.value, status: st.value });
    q.onchange = redo; st.onchange = redo;
    const csv = el('button', { textContent: 'تصدير CSV' }); csv.onclick = async () => {
      const r = await api('/api/customers.csv?q=' + encodeURIComponent(state.q), { raw: true }); if (!r.ok) return alert('محتاج تسجيل دخول حديث');
      const u = URL.createObjectURL(await r.blob()); const a = el('a', { href: u, download: 'customers.csv' }); a.click(); URL.revokeObjectURL(u); };
    const rows = j.rows.map(u => { const b = el('button', { textContent: u.disabled ? 'تفعيل' : 'تعطيل', className: u.disabled ? '' : 'danger' });
      b.onclick = async () => { const reason = prompt('السبب (مطلوب)'); if (!reason) return; try { const r = await api(`/api/customers/${u.uid}/${u.disabled ? 'enable' : 'disable'}`, { method: 'POST', body: { reason } }); if (r.note) alert(r.note); views.customers(state); } catch (e) { alert(e.message); } };
      return el('tr', {}, ...[u.name, u.email || '-', u.phone || '-', u.providers.join(' + '), fmt(u.createdAt), fmt(u.lastSignIn), u.disabled ? 'معطل' : 'نشط'].map(t => el('td', { textContent: t })), el('td', {}, b)); });
    const pages = Math.ceil(j.total / j.pageSize) || 1;
    const prev = el('button', { textContent: 'السابق', disabled: state.page <= 1 }); prev.onclick = () => views.customers(Object.assign({}, state, { page: state.page - 1 }));
    const next = el('button', { textContent: 'التالي', disabled: state.page >= pages }); next.onclick = () => views.customers(Object.assign({}, state, { page: state.page + 1 }));
    show(el('h2', { textContent: `العملاء (${j.total})` }), el('div', {}, q, st, csv),
      el('table', {}, el('thead', {}, el('tr', {}, ...['الاسم', 'البريد', 'الهاتف', 'المزودون', 'التسجيل', 'آخر دخول', 'الحالة', ''].map(t => el('th', { textContent: t })))), el('tbody', {}, ...rows)),
      el('div', {}, prev, el('span', { textContent: ` ${state.page} / ${pages} ` }), next), el('p', { className: 'mut', textContent: 'مفيش حذف نهائي، ومفيش عرض لأرصدة أو دفاتر.' }));
  },
  async flags() {
    const { flags } = await api('/api/flags'); const kill = el('button', { className: 'danger', textContent: 'إيقاف طارئ لكل الميزات' });
    kill.onclick = async () => { if (confirm('إيقاف كل الميزات؟')) { await api('/api/kill-switch', { method: 'POST' }); views.flags(); } };
    show(el('h2', { textContent: 'التحكم في الميزات' }), kill, el('div', { className: 'grid' }, ...Object.entries(flags).map(([k, f]) => {
      const b = el('button', { textContent: f.enabled ? 'إيقاف' : 'تشغيل', disabled: !f.approved && !f.enabled });
      b.onclick = async () => { try { await api('/api/flags/' + k, { method: 'POST', body: { enabled: !f.enabled, rollout: f.enabled ? 0 : 100 } }); } catch (e) { alert(e.message); } views.flags(); };
      return el('div', { className: 'card' }, el('b', { textContent: f.label }), el('span', { textContent: (f.enabled ? 'شغال ' + f.rollout + '%' : 'متوقف') + (f.approved ? '' : ' | مرحلة غير معتمدة') }), el('div', {}, b)); })));
  },
  async connect() { const j = await api('/api/connect'); show(el('h2', { textContent: 'مراقبة Wallet Pro Connect' }), el('p', { textContent: j.note || '' }), el('span', { className: 'pill', textContent: j.status || '' })); },
  async health() { const j = await api('/api/health'); show(el('h2', { textContent: 'صحة النظام' }), el('div', { className: 'grid' }, ...Object.entries(j).map(([k, v]) => el('div', { className: 'card' }, el('b', { className: v.status, textContent: v.status }), el('span', { textContent: k + ' | ' + v.note }))))); },
  async alerts() { const j = await api('/api/alerts'); show(el('h2', { textContent: 'التنبيهات' }), ...j.alerts.map(a => el('div', { className: 'card' }, el('b', { textContent: a.text }), el('span', { textContent: a.severity + ' | ' + fmt(a.at) }))), el('p', { className: 'mut', textContent: 'مصادر غير متاحة: ' + j.unavailable.join('، ') })); },
  async audit() { const j = await api('/api/audit'); show(el('h2', { textContent: 'سجل التدقيق (للقراءة فقط)' }), el('table', {}, el('tbody', {}, ...j.entries.map(e => el('tr', {}, ...[e.at, e.action, e.targetUid || '-', e.result, e.reason || ''].map(t => el('td', { textContent: t }))))))); },
};
document.getElementById('nav').addEventListener('click', e => { const t = e.target.dataset && e.target.dataset.t; if (!t || !TOKEN) return;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b === e.target)); views[t]().catch(x => show(el('p', { className: 'err', textContent: x.status === 404 ? 'غير مصرح' : 'خطأ: ' + x.message }))); });
document.getElementById('go').onclick = () => { TOKEN = document.getElementById('tok').value.trim(); views.stats().catch(() => { TOKEN = ''; document.getElementById('err').textContent = 'غير مصرح'; }); };
