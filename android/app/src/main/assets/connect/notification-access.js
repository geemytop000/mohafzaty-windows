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
    if (!ms) return 'لسه مفيش';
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
    el('device').hidden = !!bridge && !s.pilotSynthetic;
    el('device').textContent = s.pilotSynthetic ? 'نسخة تجربة' : 'معاينة';
    el('notification-reader').hidden = !!s.pilotSynthetic;
    el('extra-permissions').hidden = !!s.pilotSynthetic;
    el('capture-privacy').hidden = !!s.pilotSynthetic;
    el('updcard').hidden = !!s.pilotSynthetic;
    var sampleCard = el('pilot-sample-section');
    if (sampleCard) sampleCard.hidden = !s.pilotSynthetic || !linked(s);
    var c = s.counts || {};
    var rows = rowWide('اختبار القراءة', selfTestText(s.selfTest), s.selfTest ? (s.selfTest.indexOf('ok:') === 0 ? 'ok' : 'bad') : '');
    if (!s.pilotSynthetic) {
      var pathText = s.path === 'sms' ? 'الرسائل القصيرة' : s.path === 'notifications' ? 'الإشعارات' : 'متوقف';
      rows += row('الاستقبال من', pathText, s.path === 'none' ? 'warn' : 'ok');
      if (s.disconnectedAt) rows += row('آخر انقطاع', when(s.disconnectedAt));
      rows += row('رسائل غير مدعومة', String(c.unknown || 0));
      rows += row('رسائل مرفوضة للحماية', String(c.blocked || 0));
    }
    el('status').innerHTML = rows;
    el('capturehealth').hidden = !bridge || s.batteryExempt !== false;
    el('capturehealth').textContent = 'لو الاستقبال بيتأخر (خصوصًا على موبايلات MIUI)، اسمح للتطبيق يشتغل في الخلفية.';
    el('batterysettings').hidden = !bridge || s.batteryExempt !== false;
    renderDeviceSummary(s);
    renderReview(s);
    renderSync(s);
    renderPair(s);
    if (window.PendingReceiptReview) window.PendingReceiptReview.onSync(s);
    updateCard.render(s.update);
    renderHero(s);
  }
  function linked(s) { return s.pairState === 'paired' || (!s.pairState && !!s.configured); }
  function renderHero(s) {
    var heading, hint, action = '', caption = '', tone = 'wait', sy = s.sync || {};
    var paired = linked(s);
    if (!bridge) {
      heading = 'معاينة شاشة الاستقبال';
      hint = 'افتح الشاشة من تطبيق أندرويد عشان تشوف الحالة وتغيّر الإعدادات.';
    } else if (s.walletPairPending || s.pairBusy) {
      heading = 'الربط لسه ما اكتملش';
      hint = s.walletPairPending ? 'وافق من صفحة الدفتر وارجع هنا عشان الربط يكمّل.' : 'استنى لحظات لحد ما الربط يكمّل.';
    } else if (!paired) {
      heading = s.pairState === 'revoked' ? 'ربط الموبايل اتلغى' : 'الموبايل مش مربوط';
      hint = 'اربط الموبايل عشان المعاملات تظهر في صندوق الوارد.';
      action = s.walletDirect ? 'pairdirect' : 'pairscan';
      caption = s.walletDirect ? 'ربط من حساب الدفتر' : 'مسح كود الربط';
    } else if (s.pilotSynthetic) {
      heading = 'الموبايل مربوط للتجربة';
      hint = 'النسخة دي بتستخدم عينات بس، ومش بتقرأ إشعارات حقيقية.';
      action = s.pending ? 'sync' : 'pilotSample';
      caption = s.pending ? 'مزامنة الآن' : 'إرسال عينة اختبار';
      tone = 'ready';
    } else if (!s.smsGranted && !s.granted) {
      heading = 'الربط تم، القراءة مش مفعّلة';
      hint = 'اسمح لمحفظتي برو يقرأ إشعارات التحويلات من إعدادات أندرويد.';
      action = 'grant';
      caption = 'تفعيل قراءة الإشعارات';
    } else if (!s.smsGranted && s.connected !== true) {
      heading = 'الربط تم، خدمة القراءة مش متصلة';
      hint = 'راجع إذن قراءة الإشعارات على الموبايل.';
      action = 'grant';
      caption = 'إعدادات القراءة';
    } else if (s.pending && sy.reason) {
      heading = 'راجع المزامنة';
      hint = 'آخر محاولة مزامنة ما اكتملتش. شوف التفاصيل تحت «حالة الموبايل».';
      action = 'sync';
      caption = 'إعادة المزامنة';
      tone = 'problem';
    } else if (s.pending) {
      heading = 'في معاملات مستنية المزامنة';
      hint = 'اتصل بالإنترنت وابعتها للدفتر.';
      action = 'sync';
      caption = 'مزامنة الآن';
    } else {
      heading = 'الموبايل مربوط والاستقبال مفعّل';
      hint = 'المعاملات المدعومة بتظهر في صندوق الوارد لما الموبايل يتصل بالنت.';
      tone = 'ready';
    }
    el('hero-state').dataset.tone = tone;
    setText(el('hero-status'), heading);
    setText(el('hero-next'), hint);
    var btn = el('hero-action'), target = action ? el(action) : null;
    btn.hidden = !target;
    btn.disabled = !!(target && target.disabled);
    btn.dataset.target = target ? action : '';
    if (target) setText(btn, caption);
    var inbox = el('openreview');
    inbox.hidden = !bridge || !paired || s.walletPairPending;
    inbox.className = 'btn ' + (target ? 'ghost' : 'primary');
  }
  function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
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
      row('الربط بالدفتر', linked(s) ? 'مربوط' : 'غير مربوط', linked(s) ? 'ok' : 'warn') +
      row(s.pilotSynthetic ? 'آخر عينة' : 'آخر استقبال', when(s.lastCaptureAt)) +
      row('آخر اتصال أكّده السيرفر', when((s.sync || {}).contactAt), (s.sync || {}).contactAt ? 'ok' : '') +
      row('آخر إرسال ناجح', when((s.sync || {}).lastSuccessAt)) +
      row('معاملات في الانتظار', String(s.pending || 0), s.pending ? 'warn' : '');
    el('grant').textContent = s.granted ? 'إعدادات القراءة' : 'تفعيل القراءة';
    el('notifperm').textContent = s.notifyGranted ? 'إدارة تنبيهات التطبيق' : 'فعّل تنبيهات التطبيق';
    el('grant').disabled = !bridge || !!s.pilotSynthetic;
    el('notifperm').disabled = !bridge;
    el('notifhint').textContent = s.pilotSynthetic ? 'تقدر تفعّل تنبيه عند وصول عينة.' : s.notifyGranted
      ? 'بتوصلك تنبيهات عند وصول معاملات أو تأخر المزامنة.'
      : 'إيقاف التنبيهات لا يوقف قراءة التحويلات.';
  }
  function renderReview(s) {
    var c = s.counts || {};
    el('reviewstate').innerHTML =
      row(s.pilotSynthetic ? 'عينات اتعالجت' : 'معاملات اتقرت', String(c.captured || 0)) +
      row('اتبعتت للدفتر', String(c.submitted || 0), c.submitted ? 'ok' : '') +
      row('إرسال ما تمّش', String(c.failed || 0), c.failed ? 'warn' : '') +
      row('عمليات متكررة', String(c.duplicates || 0));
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
    var state = s.pairState || (s.configured ? 'paired' : 'none');
    var st = s.walletPairPending ? 'جارٍ استلام موافقة الربط…' : s.pairBusy ? 'جارٍ الربط…' : state === 'paired' ? 'مربوط بالدفتر' : state === 'revoked' ? 'الربط اتلغى من المحل' : 'مش مربوط';
    var cls = s.pairBusy ? 'warn' : state === 'paired' ? 'ok' : state === 'revoked' ? 'bad' : '';
    el('pairstate').innerHTML = row('الحالة', st, cls) + (s.pairedAt && state !== 'none' ? row('وقت الربط', when(s.pairedAt)) : '');
    var walletCapture = !!s.walletCaptureEnabled;
    el('pairdirect').hidden = !s.walletDirect || state === 'paired' || !!s.pairBusy;
    el('pairdirect').disabled = !bridge || !!s.pairBusy;
    if (walletCapture) el('pairtext').textContent = 'الربط بيتم من حساب محفظتي برو، من غير كود.';
    el('pairscan').dataset.walletCapture = walletCapture ? 'yes' : '';
    el('pairscan').textContent = walletCapture ? 'ربط الموبايل' : 'مسح كود الربط';
    el('pairscan').disabled = !bridge || !!s.pairBusy || !!s.walletPairPending;
    el('pairscan').hidden = state === 'paired' && !s.walletPairPending;
    el('paircancel').hidden = !s.walletPairPending;
    el('pairforget').hidden = !bridge || state === 'none' || !!s.walletPairPending;
    if (el('pairforget').hidden) el('unpair-confirm').hidden = true;
    var m = s.walletPairPending ? 'بعد التأكيد على صفحة المحفظة، ارجع هنا وسيب الشاشة مفتوحة لحظات.' : (s.pairError ? (PAIR_ERR[s.pairError] || 'تعذر الربط. حاول تاني.') : '');
    if (state === 'revoked' && !s.walletPairPending) m = 'المعاملات المعلّقة هتفضل على الموبايل. ابدأ الربط من جديد.';
    el('pairmsg').hidden = !m || !!s.walletPairPending;
    setText(el('pairmsg'), m);
  }
  function load() {
    if (!bridge) { render(demoStatus()); return; }
    try { render(JSON.parse(bridge.status())); } catch (e) { render(demoStatus()); }
  }
  el('hero-action').onclick = function () {
    var target = el(this.dataset.target);
    if (target && !target.disabled) target.click();
  };
  el('grant').onclick = function () { if (bridge) bridge.openSettings(); };
  el('openreview').onclick = function () { if (bridge) bridge.openApp(); };
  el('notifperm').onclick = function () { if (bridge) { bridge.requestNotifications(); bridge.refreshStanding(); } };
  el('simgrant').onclick = function () { if (bridge && bridge.requestSimNumber) bridge.requestSimNumber(); };
  el('batterysettings').onclick = function () { if (bridge) bridge.openBatterySettings(); };
  el('smsgrant').onclick = function () { if (bridge) bridge.requestSmsPermissions(); };
  el('pairdirect').onclick = function () { if (bridge && bridge.beginWalletDirectPairing) bridge.beginWalletDirectPairing(); };
  el('pairscan').onclick = function () {
    if (!bridge) return;
    if (this.dataset.walletCapture) bridge.authorizeWalletCapture();
    else bridge.scanPair();
  };
  el('paircancel').onclick = function () { if (bridge && bridge.cancelWalletPairing) bridge.cancelWalletPairing(); };
  el('pairforget').onclick = function () {
    if (bridge) { el('unpair-confirm').hidden = false; el('unpair-confirm-no').focus(); }
  };
  el('unpair-confirm-no').onclick = function () { el('unpair-confirm').hidden = true; el('pairforget').focus(); };
  el('unpair-confirm-yes').onclick = function () {
    if (!bridge) return;
    el('unpair-confirm').hidden = true;
    bridge.unpair();
    load();
    if (!el('hero-action').hidden) el('hero-action').focus();
  };
  var REASONS = {
    network: 'مفيش اتصال بالنت أو السيرفر مردّش',
    signin: 'تعذّر تسجيل دخول الموبايل. اتأكد من الإنترنت وجرب المزامنة من غير ما تفصل الربط',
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
    line.hidden = false;
    if (sy.running) { setText(line, 'جارِ المزامنة…'); btn.disabled = true; return; }
    btn.disabled = !bridge || !linked(s);
    if (!sy.at) {
      line.hidden = !s.pending;
      setText(line, s.pending ? 'في معاملات على الموبايل لسه ما اتبعتتش.' : '');
      return;
    }
    var t = new Date(sy.at);
    var txt = 'آخر محاولة ' + z(t.getHours()) + ':' + z(t.getMinutes()) + ' · اتبعت ' + (sy.sent || 0) + ' · فاضل ' + (s.pending || 0);
    if (s.pending && sy.reason) txt += '. ' + (REASONS[sy.reason] || 'المزامنة ما اكتملتش. جرّب تاني.');
    if (sy.contactReason) {
      var contactHint = {
        signin: 'تعذّر التحقق من ربط الموبايل لتسجيل الاتصال.',
        denied: 'السيرفر ما سجّلش وقت الاتصال دلوقتي. ممكن يكون اتحدّث قريب؛ جرّب بعد شوية.',
        network: 'ما وصلش تأكيد الاتصال من السيرفر. راجع الإنترنت.'
      };
      txt += ' · حالة الاتصال: ' + (contactHint[sy.contactReason] || 'وقت الاتصال ما اتسجّلش في المحاولة دي.');
    }
    setText(line, txt);
  }
  function pollSync(n) {
    load();
    var s = null;
    if (bridge) { try { s = JSON.parse(bridge.status()); } catch (e) { s = null; } }
    if (s && s.sync && s.sync.running && n < 40) setTimeout(function () { pollSync(n + 1); }, 700);
  }
  el('sync').onclick = function () { if (bridge) { bridge.syncNow(); setTimeout(function () { pollSync(0); }, 300); } };
  el('selftest').onclick = function () {
    if (!bridge) return;
    try { bridge.runSelfTest(); } catch (e) {}
    el('selftest').disabled = true;
    setTimeout(load, 1500); setTimeout(load, 6000);
    setTimeout(function () { el('selftest').disabled = false; load(); }, 13000);
  };

  window.focusWalletUpdates = function () {
    var card = el('updcard');
    if (!card) return;
    load();
    card.scrollIntoView({ block: 'start' });
    card.setAttribute('tabindex', '-1');
    card.focus({ preventScroll: true });
  };

  load();
  if (location.hash === '#updcard') requestAnimationFrame(window.focusWalletUpdates);
  if (bridge) { try { bridge.refreshPair(); bridge.checkUpdate(false); } catch (e) {} setTimeout(load, 2500); }
  // Opening the screen again checks for a new build too (at most every 10 minutes), so the update card is already there.
  document.addEventListener('capture-state-changed', load);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { load(); if (bridge) { try { bridge.checkUpdate(false); } catch (e) {} } } });
})();
