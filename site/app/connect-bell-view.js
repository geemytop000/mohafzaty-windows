'use strict';
(function (root) {
function connectBellChip({state, getCurrentUser, connectBellCount}) {
  const linked = Boolean(state.connect.source);
  if (!linked && getCurrentUser().role === 'cashier') return '';
  const n = linked ? connectBellCount().count : 0;
  const route = linked ? 'data-act="bell"' : 'data-act="tab" data-tab="connect"';
  const icon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/></svg>';
  return '<button type="button" class="wallet-shortcut wallet-shortcut--bell" ' + route +
    '><span class="wallet-shortcut-icon">' + icon +
    (linked ? '<span id="bellBadge" class="wallet-bell-badge"' + (n ? '' : ' hidden') + '>' + (n > 99 ? '99+' : n) + '</span>' : '') +
    '</span><span class="wallet-shortcut-copy"><strong>الإشعارات</strong><small>' +
    (linked ? 'صندوق الوارد' : 'ربط الاستقبال') + '</small></span></button>';
}

function receiptDetails(item, receipt, esc, fmt, currency) {
  if (!item.hasPrivate || item.privateErasedAt || !receipt) return '';
  const direction = item.summary?.direction;
  const walletLabel = direction === 'in' ? 'رقم محفظتك المستقبِلة' : direction === 'out' ? 'رقم محفظتك المُرسِلة' : 'رقم محفظتك';
  const partyLabel = direction === 'in' ? 'رقم المُرسِل' : direction === 'out' ? 'رقم المستلِم' : 'رقم الطرف الآخر';
  const balance = receipt.balanceAfterMinor;
  const rows = [
    ...(direction === 'in' ? [['اسم الراسل', receipt.name]] : []),
    [partyLabel, receipt.phone], [walletLabel, receipt.walletPhone], ['رقم العملية', receipt.reference],
    ['رصيد المحفظة بعد العملية', Number.isSafeInteger(balance) ? fmt(balance / 100) + ' ' + currency : '']
  ];
  return '<dl class="connect-receipt">' + rows.map(([label, value]) => '<div><dt>' + esc(label) +
    '</dt><dd>' + (value ? '<bdi>' + esc(value) + '</bdi>' : 'غير متاح في الرسالة') + '</dd></div>').join('') + '</dl>';
}
function viewBell({state, connectBellCount, getWallets, esc, fmt, CUR, ConnectLedger, connectWho, connectDraftFor, getCurrentUser, active}) {
  const manual = getCurrentUser().role === 'cashier' ? '' : '<div class="card"><button type="button" class="btn-save" data-act="bellManual">إضافة تحويل يدويًا</button></div>';
  if (!state.connect.source) return manual + '<div class="card"><h3>عمليات من الإشعارات</h3><p>اربط حساب الاستقبال عشان تظهر المعاملات الواردة هنا.</p><button class="btn-save" data-act="tab" data-tab="connect">إعداد الاستقبال</button></div>';
  const feed = state.connect.feed;
  if (feed === 'denied' || feed === 'unavailable') {
    const reason = feed === 'denied' ? 'السيرفر رفض قراءة صندوق الوارد. تأكد إن حساب الاستقبال تابع للمحل وله دور مالك أو مراجع.' : 'تعذّر تحميل صندوق الوارد. تأكد من الاتصال وحاول مرة أخرى.';
    return manual + '<div class="card"><h3>عمليات من الإشعارات</h3><p role="status">' + reason + '</p><button class="btn-save" data-act="connectRetry">إعادة تحميل صندوق الوارد</button></div>';
  }
  if (feed === 'loading' || feed === 'offline') {
    return manual + '<div class="card"><h3>عمليات من الإشعارات</h3><p role="status">' +
      (feed === 'offline' ? 'مستني اتصال بصندوق الوارد عشان أتأكد من حالة المعاملات.' : 'جارِ تحميل صندوق الوارد…') + '</p></div>';
  }
  const c = connectBellCount();
  const rows = [].concat(
    c.held.map(x => ({ item: x.item, msg: x.plan.message, kind: 'held', plan: x.plan })),
    c.refused.map(x => ({ item: x.item, msg: state.connect.refused[x.item.id], kind: 'refused', plan: ConnectLedger.plan(x.item, getWallets(), []) })),
    c.pending.map(x => ({ item: x, msg: x.status === 'Conflict' ? 'ممكن تكون مكررة، راجعها' : 'مستنية تأكيدك', kind: x.status === 'Conflict' ? 'conflict' : 'pending', plan: ConnectLedger.preview(x, getWallets(), []) }))
  );
  const wOpts = '<option value="">اختار الخط</option>' + getWallets().map(w => ({ id: w.id, label: w.label + ' (' + w.phone + ')' })).map(w => '<option value="' + esc(w.id) + '">' + esc(w.label) + '</option>').join('');
  const typeOpts = '<option value="">اختار النوع</option><option value="سحب">استلام فلوس (سحب)</option><option value="ايداع">تحويل فلوس (ايداع)</option>';
  const cards = rows.map(r => {
    const it = r.item, s = it.summary || {}, d = connectDraftFor(it, r.plan), key = 'connect.drafts.' + it.id;
    const sel = (opts, val) => opts.replace('value="' + val + '"', 'value="' + val + '" selected');
    const when = ConnectLedger.cairoDate(s.occurredAt) || ConnectLedger.cairoDate(s.receivedAt) || '';
    const who = [s.senderLabel, s.provider].filter(Boolean).join(' · ');
    const counterparty = s.direction === 'in' ? '' : connectWho(it);
    const match = ConnectLedger.possibleManualMatches(it, getWallets(), active()).length
      ? '<button class="btn-save" data-act="bellMatch" data-id="' + esc(it.id) + '">اربط بتحويل يدوي متسجّل</button>' : '';
    const tone = r.kind === 'pending' ? 'var(--brass)' : 'var(--debit)';
    return '<div class="card review-item" style="border-inline-start:4px solid ' + tone + ';"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;"><strong>' + esc(who || 'رسالة وصلت') + '</strong><span class="num">' + (s.amountMinor > 0 ? fmt(s.amountMinor / 100) + ' ' + CUR : 'المبلغ غير محدد') + '</span></div>' +
      (counterparty ? '<div dir="auto" style="font-size:13.5px;margin-top:4px">' + esc(counterparty) + '</div>' : '') + '<div style="font-size:12px;color:var(--ink-soft);margin:6px 0 8px;">' + esc(when) + (s.walletLast4 ? ' · خط ينتهي بـ ' + esc(s.walletLast4) : '') + '</div>' +
      receiptDetails(it, state.connect.priv?.[it.id], esc, fmt, CUR) +
      '<div style="font-size:12.5px;margin-bottom:8px;color:' + (r.kind === 'pending' ? 'var(--ink-soft)' : 'var(--debit)') + ';">' + esc(r.msg || '') + '</div>' +
      '<div class="field-row"><div class="field"><label>النوع</label><select data-bind="' + key + '.type">' + sel(typeOpts, d.type) + '</select></div>' +
      '<div class="field"><label>خط المحفظة للعملية</label><select data-bind="' + key + '.walletId">' + sel(wOpts, d.walletId) + '</select></div>' +
      '<div class="field"><label>المبلغ</label><input type="number" min="0" step="0.01" inputmode="decimal" data-bind="' + key + '.amount" value="' + esc(d.amount) + '"></div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;"><button class="btn-save green" data-act="bellConfirm" data-id="' + esc(it.id) + '">تأكيد وتسجيل في الدفتر</button><button class="btn-save danger" style="background:#8C2F2B" data-act="bellReject" data-id="' + esc(it.id) + '">مش عملية / رفض</button>' + match + '</div></div>';
  }).join('');
  const note = state.connect.justPosted ? '<div class="banner noprint"><span>✅ اترحّل ' + state.connect.justPosted + ' عملية للدفتر أوتوماتيك من وقت ما فتحت التطبيق.</span></div>' : '';
  return manual + '<div class="card"><h3 style="margin:0 0 4px">🔔 عمليات من الإشعارات</h3><p style="margin:0;color:var(--ink-soft);font-size:13px;">العمليات المؤكدة بتتسجل في الدفتر لوحدها. اللي هنا محتاج منك خط أو تأكيد.</p></div>' + note +
    (cards || '<div class="card" style="text-align:center;color:var(--ink-soft)">مفيش عمليات محتاجة مراجعة في القائمة الحالية.</div>');
}

root.ConnectBellView = {connectBellChip, viewBell};
})(typeof self !== 'undefined' ? self : globalThis);
