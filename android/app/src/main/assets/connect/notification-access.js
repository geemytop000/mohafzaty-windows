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
    el('cfgstate').textContent = s.configured ? 'التليفون مربوط. أي سجل جديد بيتحاول يتبعت على طول.' : 'مفيش ربط: كل السجلات بتتخزن مشفّرة على التليفون بس.';
  }
  function load() {
    if (!bridge) { render(demoStatus()); return; }
    try { render(JSON.parse(bridge.status())); } catch (e) { render(demoStatus()); }
  }
  el('grant').onclick = function () { if (bridge) bridge.openSettings(); };
  el('smsgrant').onclick = function () { if (bridge) bridge.requestSmsPermissions(); };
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
  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
})();
