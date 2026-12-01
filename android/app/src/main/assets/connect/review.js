'use strict';
// Phone review screen. It draws the fields the bridge hands it and sends back one thing: "confirm this
// record". It never receives message text and never shows one. Every value that comes from a message is
// written with textContent, never as HTML.
(function () {
  var bridge = (typeof AndroidBridge !== 'undefined') ? AndroidBridge : null;
  function el(id) { return document.getElementById(id); }
  var updateCard = window.UpdateCard ? UpdateCard.mount('updcard', {
    status: function () { return JSON.parse(bridge.records()); }
  }) : { render: function () {} };
  var PROVIDERS = { vodafone_cash: 'فودافون كاش', etisalat_cash: 'e& money', orange_cash: 'أورنج كاش', we_pay: 'WE Pay', unknown: 'غير معروف' };
  var KINDS = { receive: 'استلام', send: 'تحويل صادر', withdraw: 'سحب', deposit: 'إيداع', refund: 'استرداد', unknown: 'غير محدد' };
  var DIRS = { in: 'وارد', out: 'صادر', none: 'غير محدد' };
  var BANDS = { high: 'ثقة عالية', review: 'تحتاج مراجعة', low: 'ثقة منخفضة' };

  function moneyText(m) {
    if (m == null || m <= 0) return '—';
    return (m / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function when(ms) {
    if (!ms) return '—';
    return new Date(ms).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
  }
  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function ltr(text) { var n = node('span', '', text); n.dir = 'ltr'; return n; }

  function demo() {
    return { showAmount: false, notifyGranted: false, paired: false, counts: { total: 2, pending: 0 }, focus: '',
      items: [
        { key: 'demo1', at: Date.now() - 4 * 60000, amountMinor: 120000, provider: 'vodafone_cash', kind: 'receive',
          direction: 'in', last4: '0001', confidence: 96, band: 'high', feeMinor: -1, name: 'محمود عبد الرحمن',
          send: 'sent', server: 'Pending Review', confirm: '', confirmAt: 0, block: 0 },
        { key: 'demo2', at: Date.now() - 40 * 60000, amountMinor: 45500, provider: 'etisalat_cash', kind: 'receive',
          direction: 'in', last4: '7788', confidence: 91, band: 'high', feeMinor: -1, name: 'سارة إبراهيم',
          send: 'sent', server: 'Pending Review', confirm: '', confirmAt: 0, block: 0 }
      ] };
  }

  function statusOf(it) {
    if (it.confirm === 'synced') return { text: 'متأكد · اتبعت للمحل', cls: 'Reviewed', can: false };
    if (it.confirm === 'pending') return { text: 'متأكد على التليفون · مستني المزامنة', cls: 'review', can: false };
    if (it.confirm === 'decided') return { text: 'اتقرر على الكمبيوتر', cls: '', can: false };
    if (it.server === 'Reviewed') return { text: 'تمت مراجعته على الكمبيوتر', cls: 'Reviewed', can: false };
    if (it.server === 'Conflict') return { text: 'تعارض · افتح على الكمبيوتر', cls: 'Conflict', can: false };
    if (it.server === 'Rejected' || it.server === 'Matched') return { text: 'اتقرر على الكمبيوتر', cls: '', can: false };
    if (it.send !== 'sent') return { text: 'لسه ما اتبعتش · التأكيد بيتحفظ ويتزامن', cls: 'review', can: true };
    return { text: 'للمراجعة', cls: 'review', can: true };
  }

  function details(it) {
    var kv = node('div', 'kv det');
    var rows = [
      ['المزود', PROVIDERS[it.provider] || it.provider || '—'],
      ['النوع', KINDS[it.kind] || it.kind || '—'],
      ['الاتجاه', DIRS[it.direction] || it.direction || '—'],
      ['المبلغ', moneyText(it.amountMinor) + ' جنيه'],
      ['الرسوم', it.feeMinor == null || it.feeMinor < 0 ? 'لا توجد' : moneyText(it.feeMinor) + ' جنيه'],
      ['آخر 4 أرقام للطرف الآخر', it.last4 || '—'],
      ['الثقة', (it.confidence || 0) + ' / 100 · ' + (BANDS[it.band] || it.band || '—')],
      ['وقت الاستقبال', when(it.at)]
    ];
    for (var i = 0; i < rows.length; i++) {
      var r = node('div', 'row');
      r.appendChild(node('span', '', rows[i][0]));
      r.appendChild(node('b', '', rows[i][1]));
      kv.appendChild(r);
    }
    return kv;
  }

  function row(it, focus) {
    var card = node('div', 'rec' + (focus ? ' focus' : ''));
    var amt = node('div', 'amount');
    amt.appendChild(ltr(moneyText(it.amountMinor)));
    amt.appendChild(document.createTextNode(' جنيه'));
    card.appendChild(amt);
    card.appendChild(node('div', 'sub', (PROVIDERS[it.provider] || it.provider || '—') + ' · ' +
      (KINDS[it.kind] || it.kind || '—') + ' · ' + (DIRS[it.direction] || it.direction || '—')));
    if (it.name) {
      var who = node('div', 'who');
      who.appendChild(document.createTextNode('من: '));
      who.appendChild(node('b', '', it.name));
      card.appendChild(who);
    }
    var st = statusOf(it);
    var meta = node('div', 'meta');
    meta.appendChild(node('span', 'when', when(it.at)));
    meta.appendChild(node('span', 'pill ' + st.cls, st.text));
    card.appendChild(meta);

    if (it.confirm === 'pending' && it.block === 403) {
      card.appendChild(node('p', 'hint', 'الخادم لسه مش مستلم التأكيد من التليفون. القرار محفوظ هنا وهيتبعت لوحده بعد التحديث.'));
    }

    var acts = node('div', 'acts');
    if (st.can) {
      var b = node('button', 'btn primary', 'أكد المعاملة');
      b.onclick = function () { confirm(it.key, b); };
      acts.appendChild(b);
    }
    var det = node('button', 'btn ghost', 'تفاصيل');
    var box = details(it);
    box.hidden = true;
    det.onclick = function () { box.hidden = !box.hidden; det.textContent = box.hidden ? 'تفاصيل' : 'إخفاء'; };
    acts.appendChild(det);
    card.appendChild(acts);
    card.appendChild(box);
    return card;
  }

  var toastTimer;
  function toast(msg) {
    var t = document.querySelector('.toast');
    if (!t) { t = node('div', 'toast'); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('on'); }, 2600);
  }

  function confirm(key, btn) {
    if (!bridge) { toast('معاينة بدون جهاز: مفيش تأكيد هيتبعت.'); return; }
    btn.disabled = true;
    btn.textContent = 'بيتأكد…';
    var ok = false;
    try { ok = bridge.confirm(key); } catch (e) { ok = false; }
    if (!ok) {
      btn.disabled = false;
      btn.textContent = 'أكد المعاملة';
      toast('تعذر التأكيد. جرّب تاني.');
      return;
    }
    toast('اتأكد على التليفون. هيتبعت للمحل أول ما يكون فيه اتصال.');
    setTimeout(load, 400);
    setTimeout(load, 2200);
  }

  function render(d) {
    try { renderSync(d); } catch (e) { }
    d = d || {};
    var items = d.items || [];
    el('device').textContent = bridge ? 'جهاز حقيقي' : 'معاينة بدون جهاز';
    el('notifycard').hidden = !!d.notifyGranted;

    var pending = 0;
    for (var i = 0; i < items.length; i++) if (items[i].confirm === 'pending') pending++;
    el('summaryline').textContent = items.length === 0
      ? 'مفيش معاملات لسه. أول تحويل يوصلك هيتقرا ويظهر هنا.'
      : items.length + (items.length === 1 ? ' معاملة على التليفون' : ' معاملات على التليفون') +
        (pending ? ' · ' + pending + ' مستنية مزامنة' : '');

    var kv = el('stateline');
    kv.textContent = '';
    var rows = [
      ['ربط المحل', d.paired ? 'مربوط' : (d.pairState === 'revoked' ? 'اتلغى من المحل' : 'مش مربوط')],
      ['مستني مزامنة', pending ? String(pending) : 'مفيش'],
      ['لسه ما اتبعتش للمحل', d.queued ? String(d.queued) : 'مفيش'],
      ['إشعارات المراجعة', d.notifyGranted ? 'شغالة' : 'مقفولة']
    ];
    for (var r = 0; r < rows.length; r++) {
      var line = node('div', 'row');
      line.appendChild(node('span', '', rows[r][0]));
      line.appendChild(node('b', rows[r][1] === 'مقفولة' || rows[r][1] === 'مش مربوط' ? 'warn' : '', rows[r][1]));
      kv.appendChild(line);
    }

    var list = el('list');
    list.textContent = '';
    if (!items.length) {
      list.appendChild(node('div', 'card muted', 'الاستقبال شغال؟ من إعدادات الاستقبال تقدر تتأكد إن إذن الرسائل أو الإشعارات مفعّل.'));
    }
    for (var k = 0; k < items.length; k++) {
      var focused = !!(d.focus && items[k].key === d.focus);
      list.appendChild(row(items[k], focused));
    }
    el('showamount').checked = !!d.showAmount;
    var u = d.update || {};
    var dl = u.download || {};
    // the update card only takes room when there is something to say
    el('updcard').hidden = !(u.found || dl.state);
    updateCard.render(u);
    if (d.focus) {
      var f = list.querySelector('.rec.focus');
      if (f && f.scrollIntoView) f.scrollIntoView({ block: 'center' });
    }
  }

  function load() {
    var d = null;
    if (bridge) { try { d = JSON.parse(bridge.records()); } catch (e) { d = null; } }
    render(d || demo());
  }

  el('notifybtn').onclick = function () { if (bridge) bridge.requestNotifications(); };
  var REASONS = {
    network: 'مفيش اتصال بالنت أو السيرفر مردّش',
    signin: 'تسجيل دخول التليفون فشل. افصل الربط واربط تاني',
    denied: 'السيرفر رفض الكتابة (صلاحيات). ابعت الموضوع للدعم',
    rejected: 'السيرفر رفض شكل السجل',
    missing: 'السيرفر مش لاقي المحل أو السجل',
    busy: 'السيرفر مشغول، جرّب بعد شوية',
    server: 'السيرفر فيه مشكلة مؤقتة',
    revoked: 'المحل شال الربط عن التليفون',
    not_paired: 'التليفون مش مربوط بمحل'
  };
  function fmtTime(ms) { var t = new Date(ms); function z(n) { return (n < 10 ? '0' : '') + n; } return z(t.getHours()) + ':' + z(t.getMinutes()); }
  function renderSync(d) {
    var s = d.sync || {}, line = el('syncline'), btn = el('sync');
    if (s.running) { line.textContent = 'بيزامن…'; btn.disabled = true; return; }
    btn.disabled = false;
    if (!s.at) { line.textContent = d.queued ? 'لسه ما اتزامنش. دوس مزامنة.' : ''; return; }
    var txt = 'آخر مزامنة ' + fmtTime(s.at) + ' · اتبعت ' + s.sent + ' · فاضل ' + s.left;
    if (s.reason) txt += ' · السبب: ' + (REASONS[s.reason] || ('خطأ ' + s.reason));
    line.textContent = txt;
  }
  var pollTimer = null;
  function poll(n) {
    if (pollTimer) clearTimeout(pollTimer);
    var d = null;
    if (bridge) { try { d = JSON.parse(bridge.records()); } catch (e) { d = null; } }
    if (d) { render(d); }
    if (d && d.sync && d.sync.running && n < 40) { pollTimer = setTimeout(function () { poll(n + 1); }, 700); }
    else if (d && d.sync) { toast(d.sync.reason ? 'المزامنة وقفت: ' + (REASONS[d.sync.reason] || d.sync.reason) : (d.sync.left ? 'فاضل ' + d.sync.left + ' ما اتبعتش' : 'المزامنة خلصت. اتبعت ' + d.sync.sent)); }
  }
  el('sync').onclick = function () {
    if (!bridge) { toast('معاينة بدون جهاز.'); return; }
    bridge.sync();
    toast('بيزامن…');
    setTimeout(function () { poll(0); }, 300);
  };
  el('setup').onclick = function () { if (bridge) bridge.openSetup(); };
  el('showamount').onchange = function () { if (bridge) bridge.setShowAmount(this.checked); };

  load();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
})();
