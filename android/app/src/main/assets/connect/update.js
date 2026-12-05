'use strict';
// The update card, shared by the setup screen and the review screen so the two can never drift: the installed
// version, the published version, what changed, the download progress, and the install button.
//
// Everything it draws comes from the bridge: the check result (latest.json, already validated in Java) and the
// download state. Text that came from the manifest is written with textContent, never as HTML.
window.UpdateCard = (function () {
  var UERR = {
    network: 'تعذر الفحص (مفيش اتصال)',
    http: 'تعذر الفحص (موقع التحديثات مش متاح دلوقتي)',
    badreply: 'تعذر الفحص (رد غير مفهوم من موقع التحديثات)'
  };
  var DERR = {
    network: 'التحميل وقف. جرّب تاني.',
    http: 'الموقع مش راضي يدي الملف دلوقتي.',
    hash: 'الملف اللي نزل مش مطابق لبصمة الموقع، فاترفض ومش هيتثبت.',
    too_large: 'الملف أكبر من الحد المسموح، فاترفض.'
  };

  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function ltr(text) { var s = node('span', '', text); s.dir = 'ltr'; return s; }
  function when(ms) {
    if (!ms) return '—';
    return new Date(ms).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
  }
  function line(label, value, cls) {
    var r = node('div', 'row');
    r.appendChild(node('span', '', label));
    var b = node('b', cls || '');
    if (value && value.nodeType) b.appendChild(value); else b.textContent = value;
    r.appendChild(b);
    return r;
  }

  function mount(rootId, opts) {
    opts = opts || {};
    var root = document.getElementById(rootId);
    if (!root) return { render: function () { } };
    var bridge = (typeof AndroidBridge !== 'undefined') ? AndroidBridge : null;
    var DEFAULT_MSG = 'التحديث بيتنزل من موقع محفظتي برو بس. التطبيق بيتأكد من بصمة الملف (sha256) قبل ما يفتح المثبّت، وأندرويد بيرفض أي ملف مش موقّع بنفس مفتاح التطبيق.';
    var checking = false, before = 0, timer = null, last = {}, dismissedNotice = false;

    root.appendChild(node('h2', '', 'التحديثات'));
    var kv = node('div', 'kv');
    kv.id = rootId + '-state';
    root.appendChild(kv);
    var notesWrap = node('div');
    notesWrap.id = rootId + '-noteswrap';
    notesWrap.hidden = true;
    notesWrap.appendChild(node('h3', 'updh', 'ما الجديد'));
    var notesList = node('ul', 'updnotes');
    notesList.id = rootId + '-notes';
    notesWrap.appendChild(notesList);
    root.appendChild(notesWrap);

    var actions = node('div', 'actions');
    var install = node('button', 'btn primary', 'نزّل التحديث');
    install.id = rootId + '-install';
    install.hidden = true;
    var check = node('button', 'btn ghost', 'دوّر على تحديث');
    check.id = rootId + '-check';
    actions.appendChild(install);
    actions.appendChild(check);
    if (opts.guide) {
      var guide = node('button', 'btn ghost', 'دليل التثبيت');
      guide.id = rootId + '-guide';
      guide.onclick = function () { if (bridge) bridge.openGuide(); };
      actions.appendChild(guide);
    }
    root.appendChild(actions);
    var msg = node('p', 'hint');
    msg.id = rootId + '-msg';
    msg.setAttribute('role', 'status');
    root.appendChild(msg);

    function render(u) {
      u = u || {};
      last = u;
      var f = u.found || null, dl = u.download || {};
      var notice = dl.noticeState || '';
      if (notice === 'checking') dismissedNotice = false;
      else if (dismissedNotice) notice = '';
      var finding = checking || notice === 'checking';
      if (dl.state !== 'downloading' && (!f || dl.versionCode !== f.versionCode)) dl = {};
      kv.textContent = '';
      kv.appendChild(line('النسخة المثبتة', ltr(u.installedName || '—')));
      if (f) {
        kv.appendChild(line(f.required ? 'تحديث مطلوب' : 'تحديث متاح',
          ltr(f.versionName || String(f.versionCode || '')), f.required ? 'bad' : 'warn'));
        if (f.sizeBytes) kv.appendChild(line('الحجم', ltr((f.sizeBytes / 1048576).toFixed(1) + ' MB')));
      } else if (!dl.state && !finding) {
        kv.appendChild(line('آخر فحص', u.checkedAt ? when(u.checkedAt) : 'لسه ما اتفحصش'));
        kv.appendChild(line('الحالة', u.error ? (UERR[u.error] || 'تعذر الفحص')
          : u.checkedAt ? 'مفيش تحديث منشور' : '—', u.error ? 'warn' : (u.checkedAt ? 'ok' : '')));
      }
      if (dl.state === 'downloading') kv.appendChild(line('التحميل', ltr((dl.progress || 0) + '%'), 'warn'));
      else if (dl.state === 'ready') kv.appendChild(line('الملف', 'نزل واتأكد من بصمته', 'ok'));
      else if (dl.state === 'error') kv.appendChild(line('التحميل', DERR[dl.message] || 'تعذر التحميل', 'bad'));

      // what changed, one line per note
      notesList.textContent = '';
      var notes = (f && f.notes) ? String(f.notes) : '';
      if (notes) {
        notes.split('\n').forEach(function (t) {
          t = t.trim();
          if (t) notesList.appendChild(node('li', '', t.replace(/^[-•*]\s*/, '')));
        });
      }
      notesWrap.hidden = notesList.childNodes.length === 0;

      install.hidden = !f && dl.state !== 'downloading';
      install.disabled = finding || dl.state === 'downloading';
      install.textContent = dl.state === 'ready' ? 'ثبّت النسخة'
        : dl.state === 'downloading' ? 'بينزّل… ' + (dl.progress || 0) + '%' : 'نزّل التحديث';
      check.disabled = finding || dl.state === 'downloading';
      var hint = finding ? 'بنتأكد من الإصدار المتاح…'
        : dl.state === 'downloading' ? 'بيحمّل التحديث…'
        : dl.state === 'ready' ? 'التحميل خلص. دوس «ثبّت النسخة» عشان تكمّل.'
        : dl.state === 'error' ? (DERR[dl.message] || 'تعذر التحميل')
        : notice === 'check_failed' ? 'ما قدرناش نبدأ التحميل. راجع اتصال الإنترنت واضغط «دوّر على تحديث».'
        : notice === 'refresh' ? (f ? 'الإصدار المعروض اتغيّر. لو حابب تحمّله دوس «نزّل التحديث».'
          : 'الإصدار اللي فتحته مش متاح للتنزيل دلوقتي.') : DEFAULT_MSG;
      if (msg.textContent !== hint) msg.textContent = hint;
      if (notice === 'checking' || dl.state === 'downloading') poll(0);
    }

    function poll(n) {
      if (!bridge || !opts.status) return;
      if (n > 60) { checking = false; render(last); return; }
      if (timer !== null) return;
      timer = setTimeout(function () {
        timer = null;
        var s = null;
        try { s = opts.status(); } catch (e) { s = null; }
        var u = (s && s.update) || {};
        render(u);
        var dl = u.download || {};
        if (checking) {
          if ((u.checkedAt || 0) > before) { checking = false; render(u); return; }
          poll(n + 1);
          return;
        }
        if (dl.noticeState === 'checking' || dl.state === 'downloading') poll(0);
      }, 500);
    }

    check.onclick = function () {
      if (!bridge || checking) return;
      checking = true;
      dismissedNotice = true;
      try { before = ((opts.status() || {}).update || {}).checkedAt || 0; } catch (e) { before = 0; }
      render(last);
      bridge.checkUpdate(true);
      poll(0);
    };
    install.onclick = function () {
      if (!bridge) return;
      var dl = (last.download || {}), found = last.found;
      if (!found || checking || dl.noticeState === 'checking' || dl.state === 'downloading') return;
      if (dl.state === 'ready' && dl.versionCode === found.versionCode) {
        bridge.installReady();
        try { if (opts.status) render((opts.status() || {}).update); } catch (_) {}
        return;
      }
      bridge.installUpdate();
      render(last);
      poll(0);
    };

    return { render: render };
  }

  return { mount: mount };
})();
