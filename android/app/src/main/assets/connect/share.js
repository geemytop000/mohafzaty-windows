'use strict';
// The share screen. The message text arrives from the activity in memory, is parsed here, and is never
// written to a URL, to storage, to the clipboard or to a log. Only the parsed fields leave this page,
// and only when the owner taps save.
(function () {
  var PROVIDERS = { vodafone_cash: 'فودافون كاش', etisalat_cash: 'e& money', orange_cash: 'أورنج كاش', we_pay: 'WE Pay', unknown: 'غير معروف' };
  var KINDS = { receive: 'استلام', send: 'تحويل صادر', withdraw: 'سحب', deposit: 'إيداع', refund: 'استرداد', unknown: 'غير محدد' };
  var DIRS = { in: 'وارد', out: 'صادر', none: 'غير محدد' };
  var content = document.getElementById('content');
  var last = null;

  function num(n) { return '<span dir="ltr">' + n + '</span>'; }
  function money(m) { return m == null ? '—' : num((m / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + ' جنيه'; }
  function when(iso) { return iso ? num(iso.slice(0, 16).replace('T', ' ')) : 'غير مذكور في الرسالة'; }
  function row(label, value, cls) { return '<div class="row ' + (cls || '') + '"><span>' + label + '</span><b>' + value + '</b></div>'; }
  function bridge() { return (typeof AndroidBridge !== 'undefined') ? AndroidBridge : null; }

  function renderBlocked() {
    content.innerHTML = '<div class="stopbox"><h3>رسالة تحتوي رمز تحقق أو رقمًا سريًا</h3>' +
      '<p class="muted">لم نقرأها ولم نحفظها. أُغلقت هنا.</p></div>' +
      '<div class="actions"><button class="btn ghost" id="close">إغلاق</button></div>';
    document.getElementById('close').onclick = function () { var b = bridge(); if (b) b.cancel(); };
  }
  function renderUnknown() {
    content.innerHTML = '<div class="warnbox"><h3>لم نتعرف على هذه الرسالة كتحويل</h3>' +
      '<p class="muted">لم نجد مبلغًا وحركة واضحة. لن يُحفظ أي شيء، ولن يظهر في صندوق الوارد.</p></div>' +
      '<div class="actions"><button class="btn ghost" id="close">إغلاق</button></div>';
    document.getElementById('close').onclick = function () { var b = bridge(); if (b) b.cancel(); };
  }
  function renderParsed(r) {
    var s = r.summary, p = r.private || {};
    var band = s.confidenceBand;
    var bandText = band === 'high' ? 'ثقة عالية' : band === 'review' ? 'تحتاج مراجعتك' : 'ثقة منخفضة';
    content.innerHTML =
      '<div class="card"><div class="amount">' + money(s.amountMinor) + '</div>' +
      '<div class="sub">' + (PROVIDERS[s.provider] || s.provider) + ' · ' + (KINDS[s.kind] || s.kind) + ' · ' + (DIRS[s.direction] || s.direction) + '</div>' +
      '<div class="pills"><span class="pill ' + band + '">' + bandText + ' ' + num(s.confidence) + '</span>' +
      (s.ruleId === 'tolerant' ? '<span class="pill">قراءة بلا قالب</span>' : '<span class="pill">قالب معروف</span>') + '</div></div>' +
      '<h2>ما سيُحفظ</h2><div class="kv">' +
      row('المزود', PROVIDERS[s.provider] || s.provider) +
      row('النوع', KINDS[s.kind] || s.kind) +
      row('الاتجاه', DIRS[s.direction] || s.direction) +
      row('المبلغ', money(s.amountMinor)) +
      row('الرسوم', s.feeMinor == null ? 'لا توجد' : money(s.feeMinor)) +
      row('وقت العملية', when(s.occurredAt)) +
      row('آخر 4 أرقام', s.counterpartyLast4 || '—') +
      row('اسم المرسل', p.counterpartyName || 'غير مذكور', 'private') +
      row('رقم هاتف المرسل', p.counterpartyPhone || 'غير مذكور', 'private') +
      row('الرقم المرجعي', p.reference || 'غير مذكور', 'private') +
      '</div>' +
      '<p class="note" style="padding:10px 0 0">الحقول الفاتحة يراها المالك والمراجع فقط، ولا تُصدَّر افتراضيًا.</p>' +
      '<div class="actions"><button class="btn primary" id="save">احفظ في صندوق الوارد</button><button class="btn ghost" id="cancel">إلغاء</button></div>';
    document.getElementById('save').onclick = function () {
      var b = bridge();
      if (!b) { return; }
      // The key is computed from the financial fields only, by the same engine automatic capture uses.
      var key = window.WalletParse.key ? window.WalletParse.key(s, orgSaltOf()) : '';
      b.save(JSON.stringify(s), JSON.stringify(p), key); // parsed fields only, never the message
    };
    document.getElementById('cancel').onclick = function () { var b = bridge(); if (b) b.cancel(); };
  }

  // Called by the activity with the shared text. Returns a tiny status string, never the text.
  var lastSalt = '';
  function orgSaltOf() { return lastSalt; }

  window.__parse = function (text, sender, orgSalt) {
    lastSalt = orgSalt || '';
    var r = window.WalletParse.parse(text, { receivedAt: new Date().toISOString(), orgSalt: orgSalt || '', sender: sender || null });
    last = r;
    if (r.status === 'blocked') { renderBlocked(); return 'blocked'; }
    if (r.status !== 'parsed') { renderUnknown(); return 'unknown'; }
    renderParsed(r);
    return 'parsed';
  };
  window.__lastStatus = function () { return last ? last.status : 'none'; };
})();
