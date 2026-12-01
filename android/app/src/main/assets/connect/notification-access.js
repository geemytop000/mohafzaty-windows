'use strict';
// Setup screen for automatic capture. It shows state and counts only: the page never receives message text.
(function () {
  var bridge = (typeof AndroidBridge !== 'undefined') ? AndroidBridge : null;
  var el = function (id) { return document.getElementById(id); };
  function when(ms) {
    if (!ms) return '—';
    var d = new Date(ms);
    return '<span dir="ltr">' + d.toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) + '</span>';
  }
  function row(label, value, cls) { return '<div class="row"><span>' + label + '</span><b class="' + (cls || '') + '">' + value + '</b></div>'; }

  function demoStatus() {
    return { granted: false, connected: false, lastCaptureAt: 0, lastConnectedAt: 0, disconnectedAt: 0,
      counts: { captured: 0, blocked: 0, unknown: 0, duplicates: 0, queued: 0, submitted: 0, failed: 0 },
      pending: 0, configured: false, smsGranted: false, path: 'none' };
  }
  function render(s) {
    el('device').textContent = bridge ? 'جهاز حقيقي' : 'معاينة بدون جهاز';
    var rows = '';
    rows += row('إذن الرسائل القصيرة', s.smsGranted ? 'ممنوح' : 'غير ممنوح', s.smsGranted ? 'ok' : '');
    var pathText = s.path === 'sms' ? 'الرسائل القصيرة' : s.path === 'notifications' ? 'الإشعارات' : 'مفيش: الاستقبال واقف';
    rows += row('مسار الاستقبال', pathText, s.path === 'none' ? 'bad' : 'ok');
    rows += row('الوصول للإشعارات', s.granted ? 'ممنوح' : 'غير ممنوح', s.granted ? 'ok' : 'bad');
    rows += row('الخدمة', s.connected ? 'شغالة' : (s.granted ? 'متوقفة مؤقتًا' : 'مش شغالة'), s.connected ? 'ok' : 'warn');
    rows += row('آخر استقبال', when(s.lastCaptureAt));
    rows += row('آخر انقطاع', s.disconnectedAt ? when(s.disconnectedAt) : 'مفيش انقطاع مسجل', s.disconnectedAt ? 'warn' : '');
    rows += row('سجلات استُقبلت', String(s.counts.captured));
    rows += row('مرفوضة كأكواد أو أرقام سرية', String(s.counts.blocked));
    rows += row('غير معروفة (مش تحويل)', String(s.counts.unknown));
    rows += row('مكررة (اتقفلت)', String(s.counts.duplicates));
    rows += row('في الطابور على التليفون', String(s.pending), s.pending ? 'warn' : '');
    rows += row('اتبعتت للسيرفر', String(s.counts.submitted), s.counts.submitted ? 'ok' : '');
    rows += row('فشل الإرسال', String(s.counts.failed), s.counts.failed ? 'bad' : '');
    rows += row('ربط المتجر', s.configured ? 'مربوط' : 'غير مربوط', s.configured ? 'ok' : 'warn');
    el('status').innerHTML = rows;
    renderPair(s);
    renderUpdate(s.update);
    el('cfgstate').textContent = s.configured ? 'التليفون مربوط. أي سجل جديد بيتحاول يتبعت على طول.' : 'مفيش ربط: كل السجلات بتتخزن مشفّرة على التليفون بس.';
  }
  var PAIR_ERR = {
    bad_code: 'الكود مش صالح. اطلب من المحل كود جديد.',
    wrong_project: 'الكود ده لمشروع تاني، مش لنسخة التطبيق دي.',
    not_configured: 'النسخة دي لسه مش متظبطة على المشروع.',
    code_refused: 'الكود اتستخدم قبل كده أو انتهى. اطلب من المحل كود جديد.',
    network: 'مفيش اتصال بالإنترنت أو الخدمة مش متاحة. جرّب تاني.'
  };
  function renderPair(s) {
    var state = s.pairState || 'none';
    var st = s.pairBusy ? 'جارٍ الربط…' : state === 'paired' ? 'مربوط بالمحل' : state === 'revoked' ? 'الربط اتلغى من المحل' : 'مش مربوط';
    var cls = s.pairBusy ? 'warn' : state === 'paired' ? 'ok' : state === 'revoked' ? 'bad' : '';
    el('pairstate').innerHTML = row('الحالة', st, cls) + (s.pairedAt && state !== 'none' ? row('وقت الربط', when(s.pairedAt)) : '');
    el('pairscan').textContent = state === 'paired' ? 'اربط بكود جديد' : 'اسكن كود الربط';
    el('pairscan').disabled = !!s.pairBusy;
    el('pairforget').style.display = state === 'none' ? 'none' : '';
    var m = s.pairError ? (PAIR_ERR[s.pairError] || 'تعذر الربط. حاول تاني.') : '';
    if (state === 'revoked') m = 'المحل شال الجهاز ده. السجلات الجديدة بتتخزن مشفّرة على التليفون ومش هتتبعت لحد ما تتربط بكود جديد.';
    el('pairmsg').textContent = m;
  }
  function renderUpdate(u) {
    u = u || {};
    var f = u.found, rows = row('النسخة المثبتة', '<span dir="ltr">' + (u.installedName || '—') + '</span>');
    if (f) {
      rows += row(f.required ? 'تحديث مطلوب' : 'تحديث متاح', '<span dir="ltr">' + (f.versionName || f.versionCode) + '</span>', f.required ? 'bad' : 'warn');
      if (f.sizeBytes) rows += row('الحجم', '<span dir="ltr">' + (f.sizeBytes / 1048576).toFixed(1) + ' MB</span>');
    } else {
      rows += row('آخر فحص', u.checkedAt ? when(u.checkedAt) : 'لسه ما اتفحصش');
      var UERR = { network: 'تعذر الفحص (مفيش اتصال)', http: 'تعذر الفحص (موقع التحديثات مش متاح دلوقتي)', badreply: 'تعذر الفحص (رد غير مفهوم من موقع التحديثات)' };
      rows += row('الحالة', u.error ? (UERR[u.error] || 'تعذر الفحص') : u.checkedAt ? 'مفيش تحديث منشور' : '—', u.error ? 'warn' : (u.checkedAt ? 'ok' : ''));
    }
    el('updstate').innerHTML = rows;
    el('updopen').hidden = !f;
    var msg = f && f.notes ? f.notes.replace(/[<>&]/g, '') : '';
    if (msg) el('updmsg').textContent = msg;
  }
  function load() {
    if (!bridge) { render(demoStatus()); return; }
    try { render(JSON.parse(bridge.status())); } catch (e) { render(demoStatus()); }
  }
  el('grant').onclick = function () { if (bridge) bridge.openSettings(); };
  el('smsgrant').onclick = function () { if (bridge) bridge.requestSmsPermissions(); };
  el('pairscan').onclick = function () { if (bridge) bridge.scanPair(); };
  el('pairforget').onclick = function () { if (bridge) { bridge.unpair(); setTimeout(load, 200); } };
  el('updcheck').onclick = function () { if (bridge) { bridge.checkUpdate(true); el('updmsg').textContent = 'بيدوّر…'; } };
  el('updopen').onclick = function () { if (bridge) bridge.openUpdate(); };
  el('guide').onclick = function () { if (bridge) bridge.openGuide(); };
  el('sync').onclick = function () { if (bridge) { bridge.syncNow(); setTimeout(load, 600); } };
  el('openapp').onclick = function () { if (bridge) bridge.openApp(); };
  el('save').onclick = function () {
    if (!bridge) { el('cfgstate').textContent = 'المعاينة بدون جهاز: الربط بيتحفظ على التليفون فقط.'; return; }
    var de = el('devemail').value.trim(), dp = el('devpass').value;
    if (de && dp) {
      var ok2 = bridge.saveDevice(el('org').value.trim(), de, dp);
      el('devpass').value = '';
      el('cfgstate').textContent = ok2 ? 'تم حفظ حساب الجهاز.' : 'تعذر الحفظ.';
      setTimeout(load, 400);
      return;
    }
    var org = el('org').value.trim(), code = el('code').value.trim().toLowerCase();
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
  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
})();
