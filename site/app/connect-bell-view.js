'use strict';
(function (root) {
function connectBellChip({state, getCurrentUser, connectBellCount}) {
  const linked = Boolean(state.connect.source);
  if (!linked && getCurrentUser().role === 'cashier') return '';
  const n = linked ? connectBellCount().count : 0;
  const route = linked ? 'data-act="bell"' : 'data-act="tab" data-tab="connect"';
  const icon = '<svg class="wallet-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path class="glyph-fill" d="M6 10a6 6 0 1 1 12 0v3l2 3H4l2-3Z"/><path d="M6 10a6 6 0 1 1 12 0v3l2 3H4l2-3Zm4 9a2 2 0 0 0 4 0"/></svg>';
  return '<button type="button" class="wallet-shortcut wallet-shortcut--bell" ' + route +
    (state.tab === (linked ? 'bell' : 'connect') ? ' aria-current="page"' : '') + '><span class="wallet-shortcut-icon">' + icon +
    (linked ? '<span id="bellBadge" class="wallet-bell-badge"' + (n ? '' : ' hidden') + '>' + (n > 99 ? '99+' : n) + '</span>' : '') +
    '</span><span class="wallet-shortcut-copy"><strong>الإشعارات</strong><small>' +
    (linked ? 'صندوق الوارد' : 'ربط الاستقبال') + '</small></span></button>';
}

function receiptDetails(fields, esc) {
  if (!fields.length) return '';
  return '<dl class="connect-receipt">' + fields.map(([label,value,dir,placeholder]) => '<div><dt>' + esc(label) +
    '</dt><dd>' + (value ? '<bdi dir="' + dir + '">' + esc(value) + '</bdi>' : esc(placeholder)) + '</dd></div>').join('') + '</dl>';
}
function viewBell({state, connectBellCount, getWallets, esc, fmt, CUR, ConnectLedger, connectReceiptFields, connectDraftFor, getCurrentUser, active, canAddReceiptWallet = () => false}) {
  const manual = getCurrentUser().role === 'cashier' ? '' : '<div class="card"><button type="button" class="btn-save" data-act="bellManual">إضافة تحويل يدويًا</button></div>';
  const heading = '<h3 id="wallet-inbox-start" tabindex="-1">صندوق الوارد من الإشعارات</h3>';
  if (!state.connect.source) return '<div class="card">' + heading + '<p>اربط حساب الاستقبال عشان تظهر المعاملات الواردة هنا.</p><button class="btn-save" data-act="tab" data-tab="connect">إعداد الاستقبال</button></div>' + manual;
  const feed = state.connect.feed;
  if (feed === 'denied' || feed === 'unavailable') {
    const reason = feed === 'denied' ? 'السيرفر رفض قراءة صندوق الوارد. تأكد إن حساب الاستقبال تابع للمحل وله دور مالك أو مراجع.' : 'تعذّر تحميل صندوق الوارد. تأكد من الاتصال وحاول مرة أخرى.';
    return '<div class="card">' + heading + '<p role="status">' + reason + '</p><button class="btn-save" data-act="connectRetry">إعادة تحميل صندوق الوارد</button></div>' + manual;
  }
  if (feed === 'loading' || feed === 'offline') {
    return '<div class="card">' + heading + '<p role="status">' +
      (feed === 'offline' ? 'مستني اتصال بصندوق الوارد عشان أتأكد من حالة المعاملات.' : 'جارِ تحميل صندوق الوارد…') + '</p></div>' + manual;
  }
  const c = connectBellCount();
  const wallets = getWallets();
  const txns = state.txns || [];
  const activeTxns = active();
  const seen = new Set();
  const rows = [].concat(
    c.held.map(x => ({item:x.item, kind:'held', plan:x.plan})),
    c.refused.map(x => ({item:x.item, kind:'refused', plan:ConnectLedger.plan(x.item, wallets, txns)})),
    c.pending.map(x => ({item:x, kind:x.status === 'Conflict' ? 'conflict' : 'pending', plan:ConnectLedger.preview(x, wallets, txns)}))
  ).filter(({item}) => {
    if (!item?.id || seen.has(item.id) || ['Rejected', 'Matched'].includes(item.status) ||
        item.autoReversedAt || ConnectLedger.alreadyPosted(txns, item)) return false;
    seen.add(item.id);
    return true;
  });
  const wOpts = '<option value="">اختار الخط</option>' + wallets.map(w => ({ id: w.id, label: w.label + ' (' + w.phone + ')' })).map(w => '<option value="' + esc(w.id) + '">' + esc(w.label) + '</option>').join('');
  const typeOpts = '<option value="">اختار النوع</option><option value="سحب">استلام فلوس (سحب)</option><option value="ايداع">تحويل فلوس (ايداع)</option>';
  const cards = rows.map(r => {
    const it = r.item, s = it.summary || {}, d = connectDraftFor(it, r.plan), key = 'connect.drafts.' + it.id;
    const sel = (opts, val) => opts.replace('value="' + esc(val) + '"', 'value="' + esc(val) + '" selected');
    const when = ConnectLedger.cairoDate(s.occurredAt) || ConnectLedger.cairoDate(s.receivedAt) || '';
    const who = [s.senderLabel, s.provider].filter(Boolean).join(' · ');
    const manualMatch = ConnectLedger.possibleManualMatches(it, wallets, activeTxns).length > 0;
    const match = manualMatch
      ? '<button class="btn-save" data-act="bellMatch" data-id="' + esc(it.id) + '">اربط بتحويل يدوي متسجّل</button>' : '';
    const addWallet = canAddReceiptWallet(it, r.plan)
      ? '<button type="button" class="btn-save" data-act="addReceiptWallet" data-id="' + esc(it.id) + '">إضافة المحفظة</button>' : '';
    const reasons = [];
    if (r.kind === 'conflict') reasons.push('ممكن تكون مكررة. راجع العملية قبل التأكيد.');
    if (s.amountMinor > 0 && !/^[a-f0-9]{32}$/i.test(s.refHash || '')) {
      reasons.push('رقم العملية مش موجود. اتأكد من تفاصيلها في تطبيق المحفظة قبل التسجيل.');
    }
    if (r.plan?.message) reasons.push(r.plan.message);
    if (manualMatch && !r.plan?.message?.includes('تحويل يدوي مشابه')) reasons.push('في تحويل يدوي مشابه. راجع القيد قبل التسجيل.');
    if (r.kind === 'refused') reasons.push(state.connect.refused[it.id] || 'التسجيل ما تمّش. راجع البيانات وجرّب تاني.');
    if (!reasons.length) reasons.push('راجع البيانات وأكّد العملية.');
    const tone = r.kind === 'pending' ? 'var(--brass)' : 'var(--debit)';
    return '<div class="card review-item" role="listitem" tabindex="-1" data-receipt-id="' + esc(it.id) + '" style="border-inline-start:4px solid ' + tone + ';"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;"><strong>' + esc(who || 'رسالة وصلت') + '</strong><span class="num">' + (s.amountMinor > 0 ? fmt(s.amountMinor / 100) + ' ' + CUR : 'المبلغ غير محدد') + '</span></div>' +
      '<div style="font-size:12px;color:var(--ink-soft);margin:6px 0 8px;">' + esc(when) + '</div>' +
      receiptDetails(connectReceiptFields(it, true), esc) +
      '<div style="font-size:12.5px;margin-bottom:8px;color:' + (r.kind === 'pending' ? 'var(--ink-soft)' : 'var(--debit)') + ';">' + [...new Set(reasons)].map(esc).join('<br>') + '</div>' +
      '<div class="field-row"><div class="field"><label>النوع</label><select data-bind="' + esc(key) + '.type">' + sel(typeOpts, d.type) + '</select></div>' +
      '<div class="field"><label>خط المحفظة للعملية</label><select data-bind="' + esc(key) + '.walletId">' + sel(wOpts, d.walletId) + '</select></div>' +
      '<div class="field"><label>المبلغ</label><input type="number" min="0" step="0.01" inputmode="decimal" data-bind="' + esc(key) + '.amount" value="' + esc(d.amount) + '"></div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;"><button class="btn-save green" data-act="bellConfirm" data-id="' + esc(it.id) + '">تأكيد وتسجيل في الدفتر</button><button class="btn-save danger" style="background:#8C2F2B" data-act="bellReject" data-id="' + esc(it.id) + '">مش عملية / رفض</button>' + addWallet + match + '</div></div>';
  }).join('');
  const note = state.connect.justPosted ? '<div class="banner noprint"><span>✅ اترحّل ' + state.connect.justPosted + ' عملية للدفتر أوتوماتيك من وقت ما فتحت التطبيق.</span></div>' : '';
  return '<div class="card">' + heading + '<p style="margin:0;color:var(--ink-soft);font-size:13px;">راجع البيانات قبل تسجيل العملية في الدفتر.</p></div>' + manual + note +
    '<section aria-labelledby="wallet-review-title"><h4 id="wallet-review-title" class="sec-title">محتاج مراجعة <span class="num">(' +
    rows.length + ')</span></h4>' + (cards ? '<div role="list">' + cards + '</div>'
      : '<div class="card" style="text-align:center;color:var(--ink-soft)">مفيش عمليات محتاجة مراجعة في القائمة الحالية.</div>') + '</section>';
}

root.ConnectBellView = {connectBellChip, viewBell};
})(typeof self !== 'undefined' ? self : globalThis);
