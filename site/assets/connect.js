'use strict';
/* الشاشات التفاعلية لصفحة «رسائل المحفظة».
   نفس تسميات الحقول والقرارات المستخدمة في connect/ui/app.js، ونفس بنية السجلات
   اللي يخرجها المحلل على رسائل اصطناعية. كل شيء محلي: لا خادم، لا حفظ، لا نص رسالة. */
(function () {
  const DEMO = window.MP_DEMO || { items: [] };
  const PROVIDERS = { vodafone_cash: 'فودافون كاش', etisalat_cash: 'e& money', orange_cash: 'أورنج كاش', we_pay: 'WE Pay', unknown: 'غير معروف' };
  const KINDS = { receive: 'استلام', send: 'تحويل صادر', withdraw: 'سحب', deposit: 'إيداع', refund: 'استرداد', unknown: 'غير محدد' };
  const DIRS = { in: 'وارد', out: 'صادر', none: 'غير محدد' };
  const STATUS = { New: 'جديد', 'Pending Review': 'للمراجعة', Conflict: 'تعارض', Reviewed: 'تمت مراجعته', Matched: 'مربوط', Rejected: 'مرفوض' };
  const REASONS = {
    same_reference: 'نفس رقم العملية وصل من جهازين. الأرجح نسخة مكررة من نفس التحويل.',
    possible_duplicate: 'نفس المبلغ ونفس آخر 4 أرقام لنفس الطرف. مفيش رقم عملية، فالقرار لك.'
  };

  // الأرقام والتواريخ تبقى LTR داخل صفحة RTL، وإلا انقلبت حول الوحدة.
  const num = n => '<span dir="ltr">' + n + '</span>';
  const money = m => (m == null ? '—' : num((m / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + ' جنيه');
  const when = iso => (iso ? num(iso.slice(0, 16).replace('T', ' ')) : 'غير مذكور في الرسالة');
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let items = DEMO.items.map(i => JSON.parse(JSON.stringify(i)));
  const byId = id => items.find(i => i.id === id);

  /* ---------------- toast ---------------- */
  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-toast]');
    if (b) toast(b.dataset.toast);
  });

  /* ---------------- shared field markup ---------------- */
  function field(label, value, cls) {
    return '<div class="f ' + (cls || '') + '"><span>' + label + '</span><b>' + value + '</b></div>';
  }
  function fieldsBlock(s) {
    return [
      field('المزود', PROVIDERS[s.provider] || s.provider),
      field('النوع', KINDS[s.kind] || s.kind),
      field('الاتجاه', DIRS[s.direction] || s.direction),
      field('المبلغ', money(s.amountMinor)),
      field('الرسوم', s.feeMinor == null ? 'لا توجد' : money(s.feeMinor)),
      field('وقت العملية', when(s.occurredAt)),
      field('آخر 4 أرقام للطرف الآخر', s.counterpartyLast4 || '—'),
      field('آخر 4 أرقام للمحفظة', s.walletLast4 || '—'),
      field('مصدر القراءة', s.ruleId === 'tolerant' ? 'قراءة تسامحية' : 'قالب موقّع'),
      field('الثقة', num(s.confidence) + ' / 100')
    ].join('') + '<div class="f wide"><span>مؤشر الثقة</span><b style="flex:1;margin-inline-start:10px"><span class="bar"><i style="width:' + s.confidence + '%"></i></span></b></div>';
  }
  function privacyBlock(p, mode) {
    if (mode === 'staff') {
      return '<div class="note">الموظف يشوف الملخص بس: بلا اسم، بلا رقم هاتف، بلا رقم مرجعي. العدّادات على مستوى المنصة أعداد فقط.</div>';
    }
    return '<div class="fields" style="margin-top:8px">' + [
      field('اسم المرسل', p.counterpartyName || 'غير مذكور', 'private'),
      field('رقم هاتف المرسل', p.counterpartyPhone || 'غير مذكور', 'private'),
      field('رقم المحفظة', p.walletPhone || 'غير مذكور', 'private'),
      field('الرقم المرجعي', p.reference || 'غير مذكور', 'private')
    ].join('') + '</div><div class="note">الحقول دي ما تظهرش للموظف، وما تتصدرش افتراضيًا، وما توصلش لوحة إدارة المنصة.</div>';
  }
  function headBlock(it, opts) {
    const s = it.summary;
    return '<div class="dhead">' + (opts && opts.back ? '<button class="back" type="button" data-back="1">→ القائمة</button>' : '') +
      '<div><div class="big">' + money(s.amountMinor) + '</div>' +
      '<div class="sub">' + (PROVIDERS[s.provider] || s.provider) + ' · ' + (KINDS[s.kind] || s.kind) + ' · ' + (DIRS[s.direction] || s.direction) + '</div></div>' +
      '<div class="spacer"><span class="pill ' + s.confidenceBand + '">الثقة ' + num(s.confidence) + '</span><span class="pill ' + it.status + '">' + (STATUS[it.status] || it.status) + '</span></div></div>';
  }

  /* ---------------- 1. inbox (hero) ---------------- */
  const app = document.getElementById('app-inbox');
  const state = { tab: 'review', sel: null, mode: 'owner' };

  function listFor(tab) {
    if (tab === 'conflict') return items.filter(i => i.status === 'Conflict');
    if (tab === 'all') return items.filter(i => i.status !== 'Rejected');
    return items.filter(i => i.status === 'Pending Review');
  }
  function renderCounts() {
    const set = (id, v) => { const n = document.getElementById(id); if (n) n.textContent = v; };
    set('c-review', items.filter(i => i.status === 'Pending Review').length);
    set('c-conflict', items.filter(i => i.status === 'Conflict').length);
    set('c-all', items.filter(i => i.status !== 'Rejected').length);
    const chip = document.getElementById('sync-chip');
    if (chip) chip.textContent = 'المزامنة متصلة · ' + items.length + ' رسائل';
  }
  function renderRows() {
    const ul = document.getElementById('rows');
    if (!ul) return;
    ul.innerHTML = '';
    const rows = listFor(state.tab);
    if (!rows.length) {
      ul.appendChild(el('li', '', '<span class="meta">مفيش حاجة هنا. جرّب تبويب «الكل».</span>'));
      state.sel = null;
      return;
    }
    if (!state.sel || !rows.some(r => r.id === state.sel)) state.sel = rows[0].id;
    for (const it of rows) {
      const s = it.summary;
      const dir = s.direction === 'in' ? '↓' : s.direction === 'out' ? '↑' : '•';
      const li = el('li', it.id === state.sel ? 'sel' : '');
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.dataset.id = it.id;
      li.innerHTML = '<div><div class="amt">' + money(s.amountMinor) + '<small>' + (PROVIDERS[s.provider] || s.provider) + '</small></div>' +
        '<div class="meta"><span>' + dir + ' ' + (KINDS[s.kind] || s.kind) + '</span><span>' + when(s.occurredAt || s.receivedAt) + '</span></div></div>' +
        '<div class="side"><span class="pill ' + s.confidenceBand + '">الثقة ' + num(s.confidence) + '</span><span class="pill ' + it.status + '">' + (STATUS[it.status] || it.status) + '</span></div>';
      const pick = () => { state.sel = it.id; renderRows(); renderDetail(); app.classList.add('picking'); };
      li.addEventListener('click', pick);
      li.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
      ul.appendChild(li);
    }
  }
  function renderDetail() {
    const box = document.getElementById('detail');
    if (!box) return;
    const it = byId(state.sel);
    box.innerHTML = '';
    if (!it) { box.appendChild(el('p', 'muted', 'اختر رسالة من القائمة.')); return; }
    const s = it.summary, p = it.private || {};
    const wrap = el('div', '');
    wrap.innerHTML = headBlock(it, { back: true }) +
      (it.status === 'Conflict' ? '' : '<h2 class="sec">ما سيُسجل</h2><div class="fields">' + fieldsBlock(s) + '</div>') +
      (s.ruleId === 'tolerant' ? '<div class="note">قراءة بلا قالب معروف: الحقول اتقريت من إشارات الرسالة، والثقة أقل من 90، فالسجل يستنى مراجعتك.</div>' : '') +
      (it.status === 'Conflict' ? conflictBlock(it) : '') +
      (it.status === 'Reviewed' ? '<div class="note auto">تمت مراجعة السجل واعتماده. تقدر ترجع له من تبويب «الكل».</div>' : '');
    box.appendChild(wrap);

    const acts = el('div', 'actions');
    if (it.status !== 'Reviewed') {
      const ok = el('button', 'primary', 'اعتماد ومراجعة'); ok.type = 'button';
      ok.onclick = () => {
        it.status = 'Reviewed'; it.version++;
        toast('تم الاعتماد. في البرنامج يتسجل باسم المراجع في سجل التدقيق.');
        renderCounts(); renderRows(); renderDetail();
      };
      acts.appendChild(ok);
      const no = el('button', 'danger', 'رفض'); no.type = 'button';
      no.onclick = () => { it.status = 'Rejected'; toast('تم الرفض. السجل باقٍ بسبب الرفض.'); renderCounts(); renderRows(); renderDetail(); };
      acts.appendChild(no);
    }
    const link = el('button', 'ghost', 'ربط بقيد محاسبي');
    link.type = 'button'; link.disabled = true; link.title = 'مرحلة تحتاج موافقة مستقلة';
    acts.appendChild(link);
    box.appendChild(acts);
    box.appendChild(el('div', 'note', 'النص الكامل للرسالة غير محفوظ وغير معروض. كل اللي في الشاشة مستخرج من الحقول.') );

    const back = box.querySelector('[data-back]');
    if (back) back.onclick = () => app.classList.remove('picking');
  }

  /* ---------------- conflict block (shared) ---------------- */
  const DEVICES = { 'phone-1': 'هاتف ١', 'phone-2': 'هاتف ٢' };
  const deviceName = d => DEVICES[d] || d || '—';
  const STRENGTH = { strong: 'قوي', weak: 'ضعيف' };

  function conflictBlock(it) {
    const other = byId(it.conflict.with);
    const reason = REASONS[it.conflict.reason] || 'تشابه في بيانات المعاملة.';
    let cmp = '';
    if (other) {
      const rows = [
        ['المبلغ', i => money(i.summary.amountMinor)],
        ['المزود', i => PROVIDERS[i.summary.provider] || i.summary.provider],
        ['النوع', i => KINDS[i.summary.kind] || i.summary.kind],
        ['وقت العملية', i => when(i.summary.occurredAt)],
        ['آخر 4 أرقام', i => i.summary.counterpartyLast4 || '—'],
        ['الجهاز', i => deviceName(i.deviceId)]
      ];
      const col = (title, i) => '<div><h4>' + title + '</h4><ul>' + rows.map(r => {
        const differs = r[1](it) !== r[1](other);
        return '<li class="' + (differs ? 'diff' : '') + '">' + r[0] + ': ' + r[1](i) + '</li>';
      }).join('') + '</ul></div>';
      const same = rows.filter(r => r[1](it) === r[1](other)).length;
      const ev = it.conflict.evidence || {};
      const win = ev.windowMs ? (ev.windowMs / 60000) + ' دقائق' : null;
      cmp = '<div class="cmp">' + col('هذه الرسالة', it) + col('الرسالة الأخرى', other) + '</div>' +
        '<div class="note" style="background:transparent">حقول متطابقة: ' + num(same) + ' من ' + num(rows.length) +
        ' · قوة الدليل: ' + (STRENGTH[it.conflict.strength] || it.conflict.strength) +
        (win ? ' · نافذة المقارنة: ' + num(win) : '') + '</div>';
    }
    return '<div class="conflict"><h3>تعارض مع رسالة أخرى</h3><p>' + reason + '</p>' + cmp + '</div>';
  }

  /* ---------------- 2. conflict screen ---------------- */
  function renderConflict() {
    const box = document.getElementById('app-conflict');
    if (!box) return;
    const it = items.find(i => i.id === 'tx7') || items.find(i => i.status === 'Conflict');
    if (!it) { box.appendChild(el('p', 'muted', 'لا يوجد تعارض في البيانات التجريبية.')); return; }
    const wrap = el('div', '');
    wrap.innerHTML = '<div class="top"><div class="brand"><span class="logo" aria-hidden="true">و</span><div class="brandtext"><strong>محفظتي برو</strong><small>مراجعة التعارض</small></div></div><div class="chips"><span class="chip demo">معاينة توضيحية</span></div></div>' +
      '<div class="detailpane">' + headBlock(it) +
      '<h2 class="sec">ما سيُسجل</h2><div class="fields">' + fieldsBlock(it.summary) + '</div>' +
      conflictBlock(it) + '</div>';
    box.appendChild(wrap);
    const acts = el('div', 'actions');
    acts.style.marginInline = '14px';
    acts.style.marginBottom = '14px';
    const dup = el('button', 'ghost', 'تكرار للأصل، اقفل النسخة'); dup.type = 'button';
    dup.onclick = () => toast('اتقفلت كنسخة مكررة وفضلت مرتبطة بالأصل. مفيش حذف.');
    const ok = el('button', 'primary', 'اعتماد كسجل مستقل'); ok.type = 'button';
    ok.onclick = () => toast('اتعتمدت كسجل مستقل. الاثنين باقيين في السجل.');
    acts.appendChild(dup); acts.appendChild(ok);
    box.appendChild(acts);
  }

  /* ---------------- 3. privacy screen ---------------- */
  let privacyMode = 'owner';
  function renderPrivacy() {
    const box = document.getElementById('app-privacy');
    if (!box) return;
    const it = byId('tx1');
    box.innerHTML = '';
    const wrap = el('div', '');
    wrap.innerHTML = '<div class="top"><div class="brand"><span class="logo" aria-hidden="true">و</span><div class="brandtext"><strong>محفظتي برو</strong><small>من يرى ماذا</small></div></div><div class="chips"><span class="chip demo">معاينة توضيحية</span></div></div>' +
      '<div class="detailpane">' + headBlock(it) +
      '<h2 class="sec">من يرى البيانات الشخصية</h2>' +
      '<div class="seg" id="privacySeg">' +
      '<button type="button" data-mode="owner" class="' + (privacyMode === 'owner' ? 'on' : '') + '">المالك والمراجع</button>' +
      '<button type="button" data-mode="staff" class="' + (privacyMode === 'staff' ? 'on' : '') + '">الموظف</button>' +
      '</div>' + privacyBlock(it.private || {}, privacyMode) + '</div>';
    box.appendChild(wrap);
    box.querySelectorAll('#privacySeg button').forEach(b => {
      b.onclick = () => { privacyMode = b.dataset.mode; renderPrivacy(); };
    });
  }

  /* ---------------- boot ---------------- */
  if (app) {
    app.classList.add('mp-app--inbox');
    document.querySelectorAll('#tabs button').forEach(b => {
      b.addEventListener('click', () => {
        state.tab = b.dataset.tab;
        document.querySelectorAll('#tabs button').forEach(x => {
          const on = x === b;
          x.classList.toggle('on', on);
          x.setAttribute('aria-selected', String(on));
        });
        renderRows(); renderDetail();
      });
    });
    renderCounts(); renderRows(); renderDetail();
  }
  renderConflict();
  renderPrivacy();

  /* deep links, so a screenshot or a shared link can open one record or one view */
  const qs = new URLSearchParams(location.search);
  const rec = qs.get('record');
  if (app && rec && byId(rec)) {
    state.tab = 'all'; state.sel = rec;
    document.querySelectorAll('#tabs button').forEach(x => {
      const on = x.dataset.tab === 'all';
      x.classList.toggle('on', on); x.setAttribute('aria-selected', String(on));
    });
    app.classList.add('picking');
    renderRows(); renderDetail();
  }
  if (qs.get('privacy') === 'staff') { privacyMode = 'staff'; renderPrivacy(); }

  /* ---------------- chrome: theme + menu ---------------- */
  const root = document.documentElement;
  const themeBtn = document.getElementById('themeToggle');
  const THEME_KEY = 'mohafzaty-marketing-theme';
  const isEmbed = root.classList.contains('embed');
  function readTheme() {
    let saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) { }
    if (saved === 'dark' || saved === 'light') return saved;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function setTheme(t, persist) {
    root.setAttribute('data-theme', t);
    if (themeBtn) themeBtn.textContent = t === 'dark' ? '\u2600' : '\u25D0';
    if (persist) { try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* keep session only */ } }
  }
  setTheme(readTheme(), false);
  if (themeBtn) themeBtn.onclick = () => setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
  /* the embedded screen follows the host page: same-origin storage event + system change */
  addEventListener('storage', e => { if (e.key === THEME_KEY) setTheme(readTheme(), false); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener && matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTheme(readTheme(), false));
  const menu = document.getElementById('menuToggle'), links = document.getElementById('primaryLinks');
  if (menu && links) {
    menu.onclick = () => {
      const open = menu.getAttribute('aria-expanded') !== 'true';
      menu.setAttribute('aria-expanded', String(open));
      links.classList.toggle('is-open', open);
      menu.setAttribute('aria-label', open ? 'إغلاق قائمة التنقل' : 'فتح قائمة التنقل');
    };
    links.addEventListener('click', e => { if (e.target.closest('a')) { menu.setAttribute('aria-expanded', 'false'); links.classList.remove('is-open'); } });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') { menu.setAttribute('aria-expanded', 'false'); links.classList.remove('is-open'); menu.focus(); }
    });
  }
})();
