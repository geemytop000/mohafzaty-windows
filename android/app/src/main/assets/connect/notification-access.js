'use strict';
// Setup screen for automatic capture. It shows state and counts only: the page never receives message text.
(function () {
  var bridge = (typeof AndroidBridge !== 'undefined') ? AndroidBridge : null;
  var updateCard = window.UpdateCard ? UpdateCard.mount('updcard', {
    guide: true,
    status: function () { return JSON.parse(bridge.status()); }
  }) : { render: function () {} };
  var el = function (id) { return document.getElementById(id); };
  function when(ms) {
    if (!ms) return '—';
    var d = new Date(ms);
    return '<span dir="ltr">' + d.toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) + '</span>';
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  // The built-in sample is invented; the verdict is a code, never a message.
  function selfTestText(v) {
    if (!v) return 'لسه ما اتجرّبش · دوس «جرّب القارئ»';
    var ok = v.indexOf('ok:') === 0;
    return (ok ? 'نجح' : 'فشل') + ' · <span dir="ltr">' + esc(v.slice(ok ? 3 : 5)) + '</span>';
  }
  // Long values (reason codes) go under their label so the label never gets squeezed.
  function rowWide(label, value, cls) { return '<div class="row" style="flex-direction:column;align-items:stretch;gap:4px"><span>' + label + '</span><b class="' + (cls || '') + '" style="text-align:start">' + value + '</b></div>'; }
  function row(label, value, cls) { return '<div class="row"><span>' + label + '</span><b class="' + (cls || '') + '">' + value + '</b></div>'; }

  function demoStatus() {
    return { granted: false, connected: false, lastCaptureAt: 0, lastConnectedAt: 0, disconnectedAt: 0,
      counts: { captured: 0, blocked: 0, unknown: 0, duplicates: 0, queued: 0, submitted: 0, failed: 0 }, lastReject: '', lastRejectAt: 0, selfTest: '', webView: '',
      pending: 0, configured: false, smsGranted: false, path: 'none', notifyGranted: false,
      records: { total: 0, pending: 0 } };
  }
  function render(s) {
    el('device').textContent = bridge ? 'جهاز حقيقي' : 'معاينة بدون جهاز';
    var rows = '';
    rows += row('إذن الرسائل القصيرة', s.smsGranted ? 'ممنوح' : 'غير ممنوح', s.smsGranted ? 'ok' : '');
    var pathText = s.path === 'sms' ? 'الرسائل القصيرة' : s.path === 'notifications' ? 'الإشعارات' : 'مفيش: الاستقبال واقف';
    rows += row('مسار الاستقبال', pathText, s.path === 'none' ? 'bad' : 'ok');
    rows += row('الوصول للإشعارات', s.granted ? 'ممنوح' : 'غير ممنوح', s.granted ? 'ok' : 'bad');
    rows += row('خدمة الإشعارات', s.connected === true ? 'متصلة' : s.connected === false ? 'مش متصلة' : 'الحالة مش معروفة', s.connected === true ? 'ok' : 'warn');
    rows += row('مزامنة الخلفية', s.backgroundScheduled === true ? 'مجدولة' : s.backgroundScheduled === false ? 'مش مجدولة' : 'الحالة مش معروفة');
    rows += row('آخر استقبال', when(s.lastCaptureAt));
    rows += row('آخر انقطاع', s.disconnectedAt ? when(s.disconnectedAt) : 'مفيش انقطاع مسجل', s.disconnectedAt ? 'warn' : '');
    rows += row('سجلات استُقبلت', String(s.counts.captured));
    rows += row('مرفوضة كأكواد أو أرقام سرية', String(s.counts.blocked));
    rows += row('غير معروفة (مش تحويل)', String(s.counts.unknown));
    rows += rowWide('آخر سبب رفض', s.lastReject ? '<span dir="ltr">' + esc(s.lastReject) + '</span> · ' + when(s.lastRejectAt) : 'مفيش', s.lastReject ? 'warn' : '');
    rows += rowWide('اختبار القارئ على التليفون', selfTestText(s.selfTest), s.selfTest ? (s.selfTest.indexOf('ok:') === 0 ? 'ok' : 'bad') : 'warn');
    rows += row('نسخة WebView', s.webView ? '<span dir="ltr">' + esc(s.webView) + '</span>' : '—');
    rows += row('مكررة (اتقفلت)', String(s.counts.duplicates));
    rows += row('في الطابور على التليفون', String(s.pending), s.pending ? 'warn' : '');
    rows += row('اتبعتت للسيرفر', String(s.counts.submitted), s.counts.submitted ? 'ok' : '');
    rows += row('فشل الإرسال', String(s.counts.failed), s.counts.failed ? 'bad' : '');
    rows += row('ربط المتجر', s.configured ? 'مربوط' : 'غير مربوط', s.configured ? 'ok' : 'warn');
    el('status').innerHTML = rows;
    var health = el('capturehealth'), battery = el('batterysettings'), sy = s.sync || {};
    health.hidden = !bridge;
    battery.hidden = !bridge || s.batteryExempt !== false;
    if (bridge) {
      var summary = !s.smsGranted && !s.granted ? 'فعّل صلاحية الرسائل أو الوصول للإشعارات'
        : !s.smsGranted && s.connected === false ? 'خدمة استقبال الإشعارات مش متصلة'
        : sy.reason ? 'في مشكلة في المزامنة'
        : s.pending ? 'في معاملات مستنية المزامنة'
        : (s.smsGranted || s.connected === true) && s.lastCaptureAt && sy.lastSuccessAt ? 'في استقبال ومزامنة مسجلين'
        : 'حالة الاستقبال مش مؤكدة لسه';
      health.textContent = summary + ' · آخر مزامنة ناجحة: ' + when(sy.lastSuccessAt)
        + (s.batteryExempt === false ? ' · اسمح للتطبيق يشتغل في الخلفية' : '');
    }
    renderDeviceSummary(s);
    renderReview(s);
    renderSync(s);
    renderPair(s);
    updateCard.render(s.update);
    el('cfgstate').textContent = s.configured ? 'التليفون مربوط. أي سجل جديد بيتحاول يتبعت على طول.' : 'مفيش ربط: كل السجلات بتتخزن مشفّرة على التليفون بس.';
  }
  function renderDeviceSummary(s) {
    var label = !bridge ? 'معاينة فقط'
      : s.pilotSynthetic ? 'متوقفة في نسخة الاختبار'
      : !s.granted ? 'الإذن غير مفعّل'
      : s.connected === true ? 'مفعّل والخدمة متصلة'
      : s.connected === false ? 'الإذن مفعّل، الخدمة غير متصلة' : 'الإذن مفعّل، حالة الخدمة غير معروفة';
    el('device-summary').innerHTML =
      row('قراءة إشعارات التحويلات', label, s.granted && s.connected ? 'ok' : 'warn') +
      row('تنبيهات محفظتي برو', !bridge ? 'معاينة فقط' : s.notifyGranted ? 'مسموح بها' : 'متوقفة', s.notifyGranted ? 'ok' : 'warn') +
      row('الربط بالدفتر', s.configured ? 'مربوط' : 'غير مربوط', s.configured ? 'ok' : 'warn') +
      row('آخر استقبال', when(s.lastCaptureAt)) +
      row('آخر مزامنة ناجحة', when((s.sync || {}).lastSuccessAt)) +
      row('معاملات في الانتظار', String(s.pending || 0), s.pending ? 'warn' : '');
    el('grant').textContent = s.granted ? 'إدارة الوصول للإشعارات' : 'افتح إعدادات الوصول للإشعارات';
    el('notifperm').textContent = s.notifyGranted ? 'إدارة تنبيهات التطبيق' : 'فعّل تنبيهات التطبيق';
    el('grant').disabled = !bridge || !!s.pilotSynthetic;
    el('notifperm').disabled = !bridge;
    el('notifhint').textContent = s.pilotSynthetic ? 'النسخة دي بتستخدم عينات وهمية فقط ومش بتقرأ إشعارات أو رسائل حقيقية.' : s.notifyGranted
      ? 'التنبيهات لحالة تشغيل الاستقبال وتأخر المزامنة، مش إشعار لكل تحويل.'
      : 'إيقاف تنبيهات محفظتي برو لا يوقف قراءة التحويلات طالما صلاحية القراءة مفعّلة.';
  }
  function renderReview(s) {
    var c = s.counts || {};
    el('reviewstate').innerHTML =
      row('رسائل اتقرت واتبعتت', String(c.captured || 0), c.captured ? 'ok' : '') +
      row('في الطابور على التليفون', String(s.pending || 0), s.pending ? 'warn' : '') +
      row('مش مفهومة · مستنية المراجعة', String(c.stub || 0), c.stub ? 'warn' : '') +
      row('مش مفهومة · مستنية تحديث السيرفر', String(c.stub_blocked || 0), c.stub_blocked ? 'warn' : '');
    el('simsetup').hidden = !s.simSupported;
    el('simgrant').hidden = !!s.simPermission;
    el('simstatus').textContent = s.simPermission ? 'إذن قراءة رقم الشريحة مفعّل' : '';

  }
  var PAIR_ERR = {
    bad_code: 'الكود مش صالح. اطلب من المحل كود جديد.',
    wrong_shop: 'التليفون مربوط بمحل تاني. راجع المالك وافصل الربط القديم قبل اختيار محل جديد.',
    wrong_project: 'الكود ده لمشروع تاني، مش لنسخة التطبيق دي.',
    not_configured: 'النسخة دي لسه مش متظبطة على المشروع.',
    code_refused: 'الكود اتستخدم قبل كده أو انتهى. اطلب من المحل كود جديد.',
    network: 'مفيش اتصال بالإنترنت أو الخدمة مش متاحة. جرّب تاني.',
    expired: 'طلب الربط انتهى. ابدأ طلب جديد وارجع هنا بعد تأكيده.',
    open_approval: 'تعذّر فتح صفحة الموافقة. جرّب تبدأ الربط تاني.',
    signin: 'الموافقة وصلت لكن تسجيل دخول التليفون ما اكتملش. ابدأ الربط تاني.',
    pair_failed: 'التليفون ما قدرش يحفظ الربط. ابدأ طلب ربط جديد.'
  };
  function renderPair(s) {
    var state = s.pairState || 'none';
    var st = s.walletPairPending ? 'جارٍ استلام موافقة الربط…' : s.pairBusy ? 'جارٍ الربط…' : state === 'paired' ? 'مربوط بالمحل' : state === 'revoked' ? 'الربط اتلغى من المحل' : 'مش مربوط';
    var cls = s.pairBusy ? 'warn' : state === 'paired' ? 'ok' : state === 'revoked' ? 'bad' : '';
    el('pairstate').innerHTML = row('الحالة', st, cls) + (s.pairedAt && state !== 'none' ? row('وقت الربط', when(s.pairedAt)) : '');
    var walletCapture = !!s.walletCaptureEnabled;
    if (walletCapture) el('pairtext').textContent = 'فعّل الالتقاط بحساب المحفظة المفتوح على التليفون.';
    el('pairscan').dataset.walletCapture = walletCapture ? 'yes' : '';
    el('pairscan').textContent = walletCapture ? 'فعّل الالتقاط بحساب المحفظة' : state === 'paired' ? 'اربط بكود جديد' : 'اسكن كود الربط';
    el('pairscan').disabled = !!s.pairBusy || !!s.walletPairPending;
    el('paircancel').hidden = !s.walletPairPending;
    el('pairforget').style.display = state === 'none' ? 'none' : '';
    var m = s.walletPairPending ? 'بعد التأكيد على صفحة المحفظة، ارجع هنا وسيب الشاشة مفتوحة لحظات.' : (s.pairError ? (PAIR_ERR[s.pairError] || 'تعذر الربط. حاول تاني.') : '');
    if (state === 'revoked') m = 'المحل شال الجهاز ده. السجلات الجديدة بتتخزن مشفّرة على التليفون ومش هتتبعت لحد ما تتربط بكود جديد.';
    el('pairmsg').textContent = m;
  }
  function load() {
    if (!bridge) { render(demoStatus()); return; }
    try { render(JSON.parse(bridge.status())); } catch (e) { render(demoStatus()); }
  }
  el('grant').onclick = function () { if (bridge) bridge.openSettings(); };
  el('openreview').onclick = function () { if (bridge) bridge.openApp(); };
  el('notifperm').onclick = function () { if (bridge) { bridge.requestNotifications(); bridge.refreshStanding(); } };
  el('simgrant').onclick = function () { if (bridge && bridge.requestSimNumber) bridge.requestSimNumber(); };
  el('batterysettings').onclick = function () { if (bridge) bridge.openBatterySettings(); };
  el('smsgrant').onclick = function () { if (bridge) bridge.requestSmsPermissions(); };
  el('pairscan').onclick = function () {
    if (!bridge) return;
    if (this.dataset.walletCapture) bridge.authorizeWalletCapture();
    else bridge.scanPair();
  };
  el('paircancel').onclick = function () { if (bridge && bridge.cancelWalletPairing) bridge.cancelWalletPairing(); };
  el('pairforget').onclick = function () { if (bridge) { bridge.unpair(); setTimeout(load, 200); } };
  var REASONS = {
    network: 'مفيش اتصال بالنت أو السيرفر مردّش',
    signin: 'تسجيل دخول التليفون فشل. افصل الربط واربط تاني',
    denied: 'السيرفر رفض حفظ بعض المعاملات. المعاملات المعلقة ما زالت على التليفون.',
    membership_unavailable: 'تعذّر التحقق من صلاحية التليفون لهذا المحل. خلي مالك المحل يراجع حالة الربط.',
    scope_unverified: 'في معاملات محفوظة من ربط سابق أو غير معروف. اتوقّف إرسالها عشان ما تروحش لمحل تاني.',
    connect_disabled: 'خدمة ربط المعاملات متوقفة لهذا المحل. المعاملات المعلقة ما زالت على التليفون.',
    conflict_retry: 'حصل تعارض أثناء الحفظ. المعاملة ما زالت معلقة للمحاولة التالية.',
    rejected: 'السيرفر رفض شكل السجل',
    missing: 'السيرفر مش لاقي المحل أو السجل',
    busy: 'السيرفر مشغول، جرّب بعد شوية',
    server: 'السيرفر فيه مشكلة مؤقتة',
    revoked: 'المحل شال الربط عن التليفون',
    not_paired: 'التليفون مش مربوط بمحل'
  };
  function z(n) { return (n < 10 ? '0' : '') + n; }
  function renderSync(s) {
    var sy = s.sync || {}, line = el('syncline'), btn = el('sync');
    if (sy.running) { line.textContent = 'بيزامن…'; btn.disabled = true; return; }
    btn.disabled = !bridge;
    if (!sy.at) { line.textContent = s.pending ? 'لسه ما اتزامنش. دوس مزامنة.' : ''; return; }
    var t = new Date(sy.at);
    var txt = 'آخر مزامنة ' + z(t.getHours()) + ':' + z(t.getMinutes()) + ' · اتبعت ' + sy.sent + ' · فاضل ' + sy.left;
    if (sy.reason) txt += ' · السبب: ' + (REASONS[sy.reason] || ('خطأ ' + sy.reason));
    line.textContent = txt;
  }
  function pollSync(n) {
    load();
    var s = null;
    if (bridge) { try { s = JSON.parse(bridge.status()); } catch (e) { s = null; } }
    if (s && s.sync && s.sync.running && n < 40) setTimeout(function () { pollSync(n + 1); }, 700);
  }
  function pilotSend(repeat) {
    const primary = el('pilotSample'), retry = el('pilotRepeat');
    primary.disabled = retry.disabled = true;
    try {
      const ref = bridge && bridge.sendPilotSample(repeat);
      el('pilotSampleStatus').textContent = ref
        ? (repeat ? 'بدأت إعادة العينة بنفس المرجع: ' : 'بدأ إرسال عينة جديدة. المرجع: ') + ref
        : (repeat ? 'مفيش عينة سابقة قابلة للإعادة. اتأكد من الربط وابعت عينة جديدة.' : 'فعّل الالتقاط بحساب الاختبار أولًا.');
    } catch (ex) {
      el('pilotSampleStatus').textContent = 'ما بدأش إرسال العينة. افتح إعدادات الاستقبال وحاول تاني.';
    } finally {
      setTimeout(function () { primary.disabled = retry.disabled = false; load(); }, 1500);
    }
  }
  el('pilotSample').onclick = function () { pilotSend(false); };
  el('pilotRepeat').onclick = function () { pilotSend(true); };
  el('sync').onclick = function () { if (bridge) { bridge.syncNow(); setTimeout(function () { pollSync(0); }, 300); } };
  el('selftest').onclick = function () {
    if (!bridge) return;
    try { bridge.runSelfTest(); } catch (e) {}
    el('selftest').disabled = true;
    setTimeout(load, 1500); setTimeout(load, 6000);
    setTimeout(function () { el('selftest').disabled = false; load(); }, 13000);
  };
  el('openapp').onclick = function () { if (bridge) bridge.openApp(); };
  el('save').onclick = function () {
    if (!bridge) { el('cfgstate').textContent = 'المعاينة بدون جهاز: الربط بيتحفظ على التليفون فقط.'; return; }
    var org = el('org').value.trim();
    if (!bridge.matchesBoundShop(org)) {
      el('devpass').value = '';
      el('code').value = '';
      el('cfgstate').textContent = PAIR_ERR.wrong_shop;
      return;
    }
    var de = el('devemail').value.trim(), dp = el('devpass').value;
    if (de && dp) {
      var ok2 = bridge.saveDevice(org, de, dp);
      el('devpass').value = '';
      el('cfgstate').textContent = ok2 ? 'تم حفظ حساب الجهاز.' : 'تعذر الحفظ.';
      setTimeout(load, 400);
      return;
    }
    var code = el('code').value.trim().toLowerCase();
    el('code').value = '';
    el('cfgstate').textContent = 'بيتم الربط...';
    setTimeout(function () {
      var ok = bridge.pair(org, code);
      el('cfgstate').textContent = ok ? 'تم ربط التليفون بالمتجر.' : 'تعذر الربط: الكود اتستخدم أو انتهى، أو الرقم غلط. اطلب كود جديد.';
      load();
    }, 50);
    setTimeout(load, 400);
  };
  load();
  if (bridge) { try { bridge.refreshPair(); bridge.checkUpdate(false); } catch (e) {} setTimeout(load, 2500); }
  // Opening the screen again checks for a new build too (at most every 10 minutes), so the update card is already there.
  document.addEventListener('capture-state-changed', load);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { load(); if (bridge) { try { bridge.checkUpdate(false); } catch (e) {} } } });
})();
