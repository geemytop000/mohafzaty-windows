'use strict';
// Prototype UI for the review screen. All data comes from ui/data.js, which is produced by the real
// parser and inbox on synthetic messages. Nothing here talks to a server and nothing shows message text.
let M = window.MOCK || { items: [], counts: {} };
let API = null; // set when the page is opened from the server with a token
const PROVIDERS = { vodafone_cash: 'فودافون كاش', etisalat_cash: 'e& money', orange_cash: 'أورنج كاش', we_pay: 'WE Pay', unknown: 'غير معروف' };
const KINDS = { receive: 'استلام', send: 'تحويل صادر', withdraw: 'سحب', deposit: 'إيداع', refund: 'استرداد', unknown: 'غير محدد' };
const DIRS = { in: 'وارد', out: 'صادر', none: 'غير محدد' };
const BANDS = { high: 'ثقة عالية', review: 'للمراجعة', low: 'ثقة منخفضة' };
const STATUS = { New: 'جديد', 'Pending Review': 'للمراجعة', Conflict: 'تعارض', Reviewed: 'تمت مراجعته', Matched: 'مربوط', Rejected: 'مرفوض' };
// Why a record was not saved automatically, in the owner's words. The gate name comes from the engine.
const AUTO_GATES = {
  setting_disabled: 'الحفظ التلقائي مقفول لهذا المحل',
  org_flag_off: 'الخاصية غير مفعّلة للمحل',
  conflict: 'تعارض مع رسالة أخرى',
  no_summary: 'لا يوجد ملخص',
  tolerant_rule: 'قراءة بلا قالب معروف',
  unknown_kind: 'نوع الحركة غير محدد',
  low_confidence: 'الثقة أقل من 90',
  unknown_provider: 'المزود غير معروف',
  amount_not_positive: 'المبلغ غير صالح',
  scam_guard: 'إشارات نصب في الرسالة',
  direction_not_allowed: 'اتجاه الحركة غير مسموح في الإعداد',
  amount_above_cap: 'المبلغ أكبر من الحد',
  unknown_counterparty: 'رقم لسه ما اتعاملتش معاه',
  daily_count_cap: 'وصل سقف العدد اليومي',
  daily_amount_cap: 'وصل سقف المبلغ اليومي',
  allowed: 'تم',
};
// The one-line reason a row shows, from the same gate codes. Short on purpose: it is a chip, not a sentence.
const SHORT_GATES = {
  tolerant_rule: 'قالب جديد', unknown_provider: 'مرسل غير معروف', low_confidence: 'ثقة منخفضة',
  unknown_kind: 'نوع غير واضح', unknown_counterparty: 'رقم جديد', amount_above_cap: 'فوق الحد',
  daily_count_cap: 'سقف العدد', daily_amount_cap: 'سقف المبلغ', scam_guard: 'إشارات نصب',
  direction_not_allowed: 'اتجاه غير مسموح', setting_disabled: 'التلقائي مقفول', conflict: 'تعارض',
};
const unparsed = it => String((it.summary || {}).ruleId || '').indexOf('unparsed:') === 0;
const REASONS = {
  same_reference: 'نفس رقم العملية وصل من جهازين. الأرجح نسخة مكررة من نفس التحويل.',
  possible_duplicate: 'نفس المبلغ ونفس آخر 4 أرقام لنفس الطرف. لا يوجد رقم عملية، فالقرار لك.',
};
// Numbers and dates stay LTR inside the RTL page, otherwise bidi reorders them around the unit.
const num = n => `<span dir="ltr">${n}</span>`;
const money = m => (m == null || m === 0 ? '—' : num((m / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + ' جنيه');
const when = iso => (iso ? num(iso.slice(0, 16).replace('T', ' ')) : 'غير مذكور في الرسالة');
const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
const byId = id => M.items.find(i => i.id === id);
let state = { tab: 'review', sel: null, mode: 'owner' };

const tabs = document.getElementById('tabs');
const rowsEl = document.getElementById('rows');
const detailEl = document.getElementById('detail');
const inboxView = document.getElementById('view-inbox');

function listFor(tab) {
  if (tab === 'auto') return M.items.filter(i => i.autoCommitted);
  if (tab === 'conflict') return M.items.filter(i => i.status === 'Conflict');
  if (tab === 'all') return M.items;
  return M.items.filter(i => i.status === 'Pending Review');
}
function renderCounts() {
  document.getElementById('c-review').textContent = M.items.filter(i => i.status === 'Pending Review').length;
  document.getElementById('c-conflict').textContent = M.items.filter(i => i.status === 'Conflict').length;
  document.getElementById('c-all').textContent = M.items.length;
  const ca = document.getElementById('c-auto');
  if (ca) ca.textContent = M.items.filter(i => i.autoCommitted).length;
  const h = document.getElementById('health');
  h.textContent = 'المزامنة متصلة · ' + M.items.length + ' رسائل';
}
function renderRows() {
  rowsEl.innerHTML = '';
  const rows = listFor(state.tab);
  if (!rows.length) { rowsEl.appendChild(el('li', '', '<span class="meta">لا شيء هنا.</span>')); return; }
  if (!state.sel || !rows.some(r => r.id === state.sel)) state.sel = rows[0].id;
  for (const it of rows) {
    const li = el('li', it.id === state.sel ? 'sel' : '');
    const s = it.summary;
    const dir = s.direction === 'in' ? '↓' : s.direction === 'out' ? '↑' : '•';
    const who = s.senderLabel ? String(s.senderLabel).replace(/</g, '&lt;') : (PROVIDERS[s.provider] || s.provider);
    li.appendChild(el('div', '', `<div class="amt">${money(s.amountMinor)}<small>${who}</small></div>
      <div class="meta"><span>${dir} ${KINDS[s.kind] || s.kind}</span><span>${when(s.occurredAt || s.receivedAt)}</span></div>`));
    const side = el('div', 'side');
    side.appendChild(el('span', 'pill ' + s.confidenceBand, 'الثقة ' + s.confidence));
    // Two states, said plainly: saved by itself, or waiting for a person.
    if (it.autoCommitted) side.appendChild(el('span', 'pill auto', 'مؤكدة تلقائيًا'));
    else if (unparsed(it)) side.appendChild(el('span', 'pill reason', 'رسالة مش متعرفة'));
    else if (it.status === 'Pending Review' && SHORT_GATES[it.autoGate]) side.appendChild(el('span', 'pill reason', SHORT_GATES[it.autoGate]));
    side.appendChild(el('span', 'pill ' + it.status, STATUS[it.status] || it.status));
    li.appendChild(side);
    li.onclick = () => { state.sel = it.id; renderRows(); renderDetail(); inboxView.classList.add('picking'); };
    rowsEl.appendChild(li);
  }
}
// Every value a human may need to correct is editable in place. A correction is stored as a field diff
// only (which field, old value, new value) and never as message text, so it can improve the rules later.
function field(label, value, cls, edit) {
  return `<div class="f ${cls || ''}"><span>${label}</span><b>${value}${edit ? ` <button class="edit" data-edit="${edit}">تعديل</button>` : ''}</b></div>`;
}
function renderDetail() {
  const it = byId(state.sel);
  detailEl.innerHTML = '';
  if (!it) { detailEl.appendChild(el('p', 'muted', 'اختر رسالة من القائمة.')); return; }
  const s = it.summary, p = it.private || {};
  const head = el('div', 'dhead');
  head.innerHTML = `<button class="back" id="back">→ القائمة</button>
    <div><div class="big">${money(s.amountMinor)}</div>
    <div class="sub">${PROVIDERS[s.provider] || s.provider} · ${KINDS[s.kind] || s.kind} · ${DIRS[s.direction] || s.direction}</div></div>
    <div class="spacer"><span class="pill ${s.confidenceBand}">الثقة ${num(s.confidence)}</span><span class="pill ${it.status}">${STATUS[it.status]}</span></div>`;
  detailEl.appendChild(head);
  if (unparsed(it)) detailEl.appendChild(el('div', 'note', 'رسالة مالية وصلت من مصدر معروف، لكن القارئ ما قدرش يكمل التحليل ( قالب جديد، أو مبلغ ناقص). مفيش مبلغ ولا نص رسالة محفوظ. اكتب المعاملة بإيدك أو تجاهلها.'));
  else if (it.autoCommitted) detailEl.appendChild(el('div', 'note auto', 'حُفظ تلقائيًا حسب إعداد المحل، بلا مراجعة يدوية. تقدر تراجعه وتلغيه في أي وقت، والإلغاء بيتسجل باسمك في سجل التدقيق.'));
  else if (it.autoGate && it.autoGate !== 'setting_disabled') detailEl.appendChild(el('div', 'note', 'لم يُحفظ تلقائيًا: ' + (AUTO_GATES[it.autoGate] || it.autoGate) + '. راجعه كالمعتاد.'));

  detailEl.appendChild(el('h2', 'sec', 'ما سيُسجل'));
  const g = el('div', 'fields');
  g.innerHTML = [
    field('المزود', PROVIDERS[s.provider] || s.provider),
    field('النوع', KINDS[s.kind] || s.kind),
    field('الاتجاه', DIRS[s.direction] || s.direction),
    field('المبلغ', money(s.amountMinor), '', 'amount'),
    field('الرسوم', s.feeMinor == null ? 'لا توجد' : money(s.feeMinor)),
    field('وقت العملية', when(s.occurredAt), '', 'occurredAt'),
    field('آخر 4 أرقام للطرف الآخر', s.counterpartyLast4 || '—'),
    field('آخر 4 أرقام للمحفظة', s.walletLast4 || '—'),
    field('مصدر القراءة', s.ruleId === 'tolerant' ? 'قراءة تسامحية (بلا قالب)' : 'قالب موقّع'),
    field('الثقة', `${num(s.confidence)} / 100`),
    `<div class="f wide"><span>مؤشر الثقة</span><b style="flex:1;margin-inline-start:12px"><span class="bar"><i style="width:${s.confidence}%"></i></span></b></div>`,
  ].join('');
  detailEl.appendChild(g);

  detailEl.appendChild(el('h2', 'sec', 'من يرى البيانات الشخصية'));
  const seg = el('div', 'seg');
  for (const [k, label] of [['owner', 'المالك والمراجع'], ['staff', 'الموظف']]) {
    const b = el('button', state.mode === k ? 'on' : '', label);
    b.onclick = () => { state.mode = k; renderDetail(); };
    seg.appendChild(b);
  }
  detailEl.appendChild(seg);
  if (state.mode === 'owner') {
    const pg = el('div', 'fields');
    pg.style.marginTop = '10px';
    pg.innerHTML = [
      field('اسم المرسل', p.counterpartyName || 'غير مذكور', 'private', 'name'),
      field('رقم هاتف المرسل', p.counterpartyPhone || 'غير مذكور', 'private', 'phone'),
      field('رقم المحفظة', p.walletPhone || 'غير مذكور', 'private'),
      field('الرقم المرجعي', p.reference || 'غير مذكور', 'private', 'reference'),
    ].join('');
    detailEl.appendChild(pg);
    detailEl.appendChild(el('div', 'note', 'هذه الحقول لا تظهر للموظف، ولا تُصدَّر افتراضيًا، ولا تصل إلى لوحة إدارة المنصة.'));
  } else {
    detailEl.appendChild(el('div', 'note', 'الموظف يرى الملخص فقط: بلا اسم، بلا رقم هاتف، بلا رقم مرجعي. العدّادات على مستوى المنصة أعداد فقط.'));
  }

  if (it.status === 'Conflict' && it.conflict) {
    const other = byId(it.conflict.with);
    const c = el('div', 'conflict');
    c.appendChild(el('h3', '', 'تعارض مع رسالة أخرى'));
    c.appendChild(el('p', '', REASONS[it.conflict.reason] || 'تشابه في بيانات المعاملة.'));
    const cmp = el('div', 'cmp');
    for (const [title, x] of [['هذه الرسالة', it], ['الرسالة الأخرى', other]]) {
      if (!x) continue;
      const diffs = other ? [
        ['المبلغ', x.summary.amountMinor === other.summary.amountMinor, money(x.summary.amountMinor)],
        ['المزود', x.summary.provider === other.summary.provider, PROVIDERS[x.summary.provider]],
        ['النوع', x.summary.kind === other.summary.kind, KINDS[x.summary.kind]],
        ['وقت العملية', x.summary.occurredAt === other.summary.occurredAt, when(x.summary.occurredAt)],
        ['آخر 4 أرقام', x.summary.counterpartyLast4 === other.summary.counterpartyLast4, x.summary.counterpartyLast4 || '—'],
      ] : [];
      const box = el('div', '', `<h4>${title}</h4><ul>${diffs.map(([l, same, v]) => `<li class="${same ? '' : 'diff'}">${l}: ${v}</li>`).join('')}</ul>`);
      cmp.appendChild(box);
    }
    c.appendChild(cmp);
    detailEl.appendChild(c);
  }

  const acts = el('div', 'actions');
  const mk = (label, cls, fn) => { const b = el('button', cls, label); b.onclick = fn; return b; };
  const act = async (payload, done) => {
    if (!API) { toast(done + ' (نموذج تجريبي، بلا خادم)'); return; }
    try { await API.decide(it.id, payload); toast(done); await reload(); }
    catch (e) { toast(e.message === 'version_conflict' ? 'سبقك مراجع آخر. حُدّثت القائمة.' : 'تعذر التنفيذ: ' + e.message); if (e.message === 'version_conflict') await reload(); }
  };
  acts.appendChild(mk('اعتماد ومراجعة', 'primary', () => act({ decision: 'review', expectedVersion: it.version }, 'تم الاعتماد')));
  if (it.status === 'Conflict') acts.appendChild(mk('تكرار للأصل، أغلق النسخة', 'ghost', () => act({ decision: 'duplicate', duplicateOf: it.conflict.with, expectedVersion: it.version }, 'أُغلقت النسخة كتكرار، والسجل باقٍ')));
  acts.appendChild(mk('رفض', 'danger', () => act({ decision: 'reject', expectedVersion: it.version }, 'تم الرفض')));
  if (it.autoCommitted) {
    acts.appendChild(mk('لم تكن معاملة', 'ghost', () => act({ decision: 'reject', reasonCode: 'not_a_transaction', expectedVersion: it.version }, 'أُلغيت المعاملة، والإلغاء مسجل')));
    acts.appendChild(mk('رسالة نصب', 'danger', () => act({ decision: 'reject', reasonCode: 'scam_suspected', expectedVersion: it.version }, 'سُجلت كرسالة نصب')));
  }
  const link = mk('ربط بقيد محاسبي', 'ghost', () => {});
  link.disabled = true; link.title = 'مرحلة غير معتمدة بعد';
  acts.appendChild(link);
  detailEl.appendChild(acts);
  detailEl.appendChild(el('div', 'note', 'النص الكامل للرسالة غير محفوظ وغير معروض. كل ما في هذه الشاشة مستخرج من الحقول.'));

  const back = document.getElementById('back');
  if (back) back.onclick = () => inboxView.classList.remove('picking');
}

detailEl.addEventListener('click', e => {
  const btn = e.target.closest('button.edit'); if (!btn) return;
  const cell = btn.closest('.f').querySelector('b');
  const current = cell.textContent.replace('تعديل', '').trim();
  cell.innerHTML = `<input class="editin" value="${current.replace(/"/g, '&quot;')}">`;
  const inp = cell.querySelector('input'); inp.focus(); inp.select();
  inp.onkeydown = ev => {
    if (ev.key === 'Enter') { cell.innerHTML = inp.value + ' <span class="edited">معدّل</span>'; toast('حُفظ التعديل كفرق حقلي فقط، بلا نص الرسالة.'); }
    if (ev.key === 'Escape') renderDetail();
  };
});

// --- Auto-save setting: the wording and the policy version come from the engine, never from this file -----
async function loadAutoSettings() {
  if (!API) return;
  try { state.auto = await API.autoSaveSettings(); renderAutoSettings(); } catch (e) { /* flag off: leave the card */ }
}
function renderAutoSettings() {
  const card = document.getElementById('autosave-card'); if (!card || !state.auto) return;
  const settings = state.auto.settings, copy = state.auto.copy;
  document.getElementById('as-title').textContent = copy.title;
  const esc = t => String(t).replace(/</g, '&lt;');
  document.getElementById('as-body').innerHTML =
    copy.body.map(p => '<p>' + esc(p) + '</p>').join('') +
    '<div class="as-sub">' + esc(copy.subLine) + '</div>' +
    '<div class="as-controls">' +
      '<label>الحد الأقصى للمبلغ (جنيه)<input id="as-cap" type="number" min="1" step="100" value="' + Math.round(settings.amountCapMinor / 100) + '"></label>' +
      '<label>الحركة المسموحة<select id="as-dir"><option value="in"' + (settings.directions.length === 1 ? ' selected' : '') + '>استلام فقط</option><option value="in,out"' + (settings.directions.length === 2 ? ' selected' : '') + '>استلام وصادر</option></select></label>' +
      '<label class="chk"><input id="as-known" type="checkbox"' + (settings.knownNumbersOnly ? ' checked' : '') + '> من الأرقام المعروفة فقط</label>' +
      '<label>سقف العدد في اليوم<input id="as-dcount" type="number" min="1" value="' + settings.dailyCountCap + '"></label>' +
      '<label>سقف المبلغ في اليوم (جنيه)<input id="as-damount" type="number" min="1" step="500" value="' + Math.round(settings.dailyAmountCapMinor / 100) + '"></label>' +
    '</div>' +
    '<div class="as-actions"><button class="primary" id="as-accept">' + esc(copy.accept) + '</button><button class="ghost" id="as-off">إيقاف الحفظ التلقائي</button></div>' +
    '<div class="as-state' + (settings.enabled ? ' on' : '') + '" id="as-state"></div>';
  document.getElementById('as-state').textContent = settings.enabled
    ? 'مفعّل · قبله ' + settings.acceptedBy + ' في ' + new Date(settings.acceptedAt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) + ' · إصدار النص ' + settings.policyVersion
    : 'مقفول. لا يُحفظ أي سجل تلقائيًا قبل الموافقة.';
  document.getElementById('as-accept').onclick = async () => {
    try {
      await API.saveAutoSave({ enabled: true, accepted: true, policyVersion: copy.version,
        amountCapMinor: Math.round(Number(document.getElementById('as-cap').value) * 100),
        directions: document.getElementById('as-dir').value === 'in' ? ['in'] : ['in', 'out'],
        knownNumbersOnly: document.getElementById('as-known').checked,
        dailyCountCap: Number(document.getElementById('as-dcount').value),
        dailyAmountCapMinor: Math.round(Number(document.getElementById('as-damount').value) * 100) });
      toast('تم تشغيل الحفظ التلقائي، والموافقة مسجلة في سجل التدقيق.');
      await loadAutoSettings(); await reload();
    } catch (e) { toast('تعذر التشغيل: ' + e.message); }
  };
  document.getElementById('as-off').onclick = async () => {
    try { await API.saveAutoSave({ enabled: false }); toast('تم إيقاف الحفظ التلقائي.'); await loadAutoSettings(); await reload(); }
    catch (e) { toast('تعذر الإيقاف: ' + e.message); }
  };
}

let toastTimer;
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = el('div', 'toast'); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2200);
}

tabs.addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]'); if (!b) return;
  state.tab = b.dataset.tab;
  [...tabs.querySelectorAll('button')].forEach(x => x.classList.toggle('on', x === b));
  renderRows(); renderDetail();
});
document.querySelectorAll('.views button').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.views button').forEach(x => x.classList.toggle('on', x === b));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === 'view-' + b.dataset.view));
  };
});
function setMode(kind) {
  const chip = document.getElementById('mode');
  if (!chip) return;
  chip.textContent = kind === 'live' ? 'متصل بمشروع محفظتي برو (بيانات حقيقية)' : kind === 'server' ? 'متصل بالخادم' : 'بيانات اصطناعية للتجربة';
  chip.className = 'chip ' + (kind === 'live' || kind === 'server' ? 'live' : 'demo');
}
async function reload() {
  const data = await API.list(state.tab === 'all' ? {} : {});
  M = { items: data.rows || [], counts: data }; renderCounts(); renderRows(); renderDetail();
}

// QR pairing, shop side. The code is rendered locally from the payload the server returns; nothing but
// the code travels in the QR, and the countdown runs against the server's expiry, not a local guess.
let pairTimer = null;
function renderPairIdle(msg) {
  const box = document.getElementById('qrbox');
  const st = document.getElementById('pstate');
  const cnt = document.getElementById('pcount');
  if (!box) return;
  box.innerHTML = '<div class="qrhint">' + (msg || 'اضغط «اعرض كود ربط» لعرض الكود هنا') + '</div>';
  if (st) st.textContent = msg || 'لا يوجد كود نشط';
  if (cnt) cnt.textContent = '';
  const mb = document.getElementById('pairmanualbody');
  if (mb) mb.textContent = 'اعرض كود ربط الأول، وهيظهر هنا رقم المتجر والكود للكتابة اليدوية.';
  clearInterval(pairTimer);
}
function drawQr(payload) {
  const box = document.getElementById('qrbox');
  try {
    const qr = qrcode(0, 'M');
    qr.addData(payload);
    qr.make();
    box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
  } catch (e) {
    box.innerHTML = '<div class="qrhint">تعذر رسم الكود</div>';
  }
}
async function showPairingCode() {
  if (!API) { toast('الربط يحتاج اتصال بالخادم.'); return; }
  try {
    const out = await API.createPairing();
    drawQr(out.payload);
    const mb = document.getElementById('pairmanualbody');
    if (mb && out.orgId && out.code) mb.innerHTML = 'رقم المتجر: <b dir="ltr">' + out.orgId + '</b><br>كود الربط: <b dir="ltr" class="paircode">' + out.code + '</b>';
    const st = document.getElementById('pstate');
    if (st) st.textContent = 'كود نشط · صالح لعشر دقايق واستخدام واحد';
    clearInterval(pairTimer);
    const tick = () => {
      const left = Math.max(0, out.expiresAt - Date.now());
      const cnt = document.getElementById('pcount');
      if (cnt) cnt.textContent = left ? ('باقي ' + Math.floor(left / 60000) + ':' + String(Math.floor(left / 1000) % 60).padStart(2, '0') + ' دقيقة') : '';
      if (!left) { clearInterval(pairTimer); renderPairIdle('انتهت صلاحية الكود. اعرض كود جديد.'); }
    };
    tick(); pairTimer = setInterval(tick, 1000);
    loadDevices();
  } catch (e) { toast('تعذر إنشاء كود الربط' + (e && e.code ? ' (' + e.code + ')' : '')); }
}
async function loadDevices() {
  const list = document.getElementById('devicelist');
  if (!list || !API) return;
  try {
    const out = await API.devices();
    const devices = out.devices || [];
    if (!devices.length) { list.innerHTML = '<li class="muted">لا يوجد جهاز مربوط بعد.</li>'; return; }
    list.innerHTML = '';
    for (const d of devices) {
      const li = el('li', d.revokedAt ? 'revoked' : '');
      li.innerHTML = '<div class="dmain"><strong>' + (d.label || 'هاتف') + '</strong><small>' +
        (d.revokedAt ? 'اتفصل من المحل' : 'مربوط في ' + new Date(d.pairedAt).toISOString().slice(0, 16).replace('T', ' ')) + '</small></div>';
      if (!d.revokedAt) {
        const b = el('button', 'ghost', 'افصل الجهاز');
        b.onclick = async () => {
          try { await API.revokeDevice(d.deviceId); toast('تم فصل الجهاز.'); loadDevices(); } catch (e) { toast('تعذر الفصل'); }
        };
        li.appendChild(b);
      }
      list.appendChild(li);
    }
  } catch (e) { /* pairing flag off */ }
}
const pairBtn = document.getElementById('pairgen');
if (pairBtn) pairBtn.onclick = showPairingCode;

// A token in the query string signs the page in for this session. It is removed from the address bar and
// from history immediately, so it is never left behind in the browser.
const params = new URLSearchParams(location.search);
const token = params.get('token');
// Starts server mode with any adapter that has the api.js interface (the pilot server client, or the live
// Firebase adapter from web-live.mjs). Nothing here knows which one it has.
function startLive(adapter, opts) {
  API = adapter;
  if (opts && opts.role) state.mode = (opts.role === 'owner' || opts.role === 'reviewer') ? 'owner' : 'staff';
  const foot = document.querySelector('.foot');
  if (foot && opts && opts.live) foot.textContent = 'نص الرسالة الكامل لا يُحفظ ولا يُرسل ولا يظهر في هذه الشاشة.';
  return API.list().then(data => { M = { items: data.rows || [], counts: data }; setMode(opts && opts.live ? 'live' : 'server'); renderCounts(); renderRows(); renderDetail(); loadAutoSettings(); loadDevices(); })
    .catch(() => { API = null; setMode('mock'); toast('تعذر الاتصال بالخادم، عرض بيانات اصطناعية'); });
}
window.startLive = startLive;
if (token) {
  history.replaceState(null, '', location.pathname);
  startLive(window.ConnectApi.create(token));
} else setMode('mock');
renderCounts(); renderRows(); renderDetail();
