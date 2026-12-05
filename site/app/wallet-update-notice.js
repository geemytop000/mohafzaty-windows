/* The wallet only announces updates; the APK is downloaded and checked by the native installer. */
(function (root) {
  'use strict';
  const APK_ORIGIN = 'https://mohafzatypro.com';
  const NOTE_LIMIT = 650;
  const DIRECT_DOWNLOAD_MIN = 54; // the first native build supporting the one-shot download link
  const PERIOD = 5 * 60 * 1000;
  const DISMISSED = 'mohafzaty-dismissed-update';

  function code(v) {
    return (typeof v === 'number' || (typeof v === 'string' && /^[1-9][0-9]{0,9}$/.test(v)))
      && Number.isSafeInteger(Number(v)) && Number(v) > 0 && Number(v) <= 2147483647 ? Number(v) : 0;
  }
  function launchContext(search, userAgent) {
    if (!/\bAndroid\b/i.test(userAgent)) return null;
    const p = new URLSearchParams(search);
    const flavor = p.get('walletAndroid');
    const installed = code(p.get('walletCode'));
    return (flavor === 'official' || flavor === 'preview') && installed ? { flavor, installed } : null;
  }
  function updateFrom(manifest, installed) {
    const available = code(manifest && manifest.versionCode);
    if (!installed || !manifest || manifest.schema !== 1 || available <= installed) return null;
    if (typeof manifest.sha256 !== 'string' || !/^(?!0{64}$)[a-f\d]{64}$/i.test(manifest.sha256)) return null;
    const name = manifest.versionName;
    if (typeof name !== 'string' || !/^\d+\.\d+(?:\.\d+)?(?:[-+][a-z0-9.-]+)?$/i.test(name) || name.length > 32) return null;
    let apk;
    try { apk = new URL(manifest.apkUrl); } catch (_) { return null; }
    if (apk.origin !== APK_ORIGIN || apk.username || apk.password || apk.search || apk.hash
        || apk.pathname !== '/app/mohafzaty-pro-' + name + '.apk') return null;
    const notes = manifest.notes && typeof manifest.notes === 'object' ? manifest.notes : {};
    const release = notes[String(available)] && typeof notes[String(available)] === 'object'
      ? notes[String(available)] : notes;
    const full = (typeof release.ar === 'string' && release.ar.trim())
      || (typeof release.en === 'string' && release.en.trim()) || '';
    return { code: available, name, notes: full.length > NOTE_LIMIT ? full.slice(0, NOTE_LIMIT) + '…' : full };
  }
  function canDownload(context) {
    return context && context.flavor === 'official' && context.installed >= DIRECT_DOWNLOAD_MIN;
  }
  function installer(flavor, installed, available) {
    const pkg = flavor === 'preview' ? 'com.mohafzatypro.app.preview' : 'com.mohafzatypro.app';
    const path = canDownload({flavor, installed:code(installed)}) && code(available) > code(installed)
      ? 'update-download?version=' + code(available) : 'update';
    return 'intent://setup/' + path + '#Intent;scheme=mohafzatypro-capture;package=' + pkg + ';end';
  }
  function start(w) {
    const context = launchContext(w.location.search, w.navigator.userAgent);
    if (!context) return;
    const d = w.document;
    let lastCheck = -Infinity, busy = false, banner = null, drawnCode = 0, sessionDismissal = 0;
    function close() { if (banner) banner.remove(); banner = null; drawnCode = 0; }
    function dismissed() {
      try { return Math.max(sessionDismissal, code(w.localStorage.getItem(DISMISSED))); }
      catch (_) { return sessionDismissal; }
    }
    function render(next) {
      if (!next || next.code <= dismissed()) { close(); return; }
      if (banner && drawnCode === next.code) return;
      close();
      function make(tag, cls, text) {
        const x = d.createElement(tag);
        x.className = cls;
        if (text) x.textContent = text;
        return x;
      }
      banner = make('aside', 'wallet-update-notice');
      drawnCode = next.code;
      banner.setAttribute('dir', 'rtl');
      banner.setAttribute('aria-label', 'تحديث محفظتي برو');
      const copy = make('div','wallet-update-notice__copy');
      copy.setAttribute('role', 'status');
      copy.append(make('h2','','تحديث جديد متاح'), make('p','wallet-update-notice__version','الإصدار ' + next.name));
      copy.append(make('p','wallet-update-notice__notes',next.notes || 'افتح صفحة التحديث عشان تراجع الإصدار وتثبّته.'));
      const actions = make('div','wallet-update-notice__actions');
      const open = make('a','wallet-update-notice__primary',canDownload(context) ? 'نزّل التحديث' : 'افتح صفحة التحديث');
      open.href = installer(context.flavor, context.installed, next.code);
      const later = make('button','wallet-update-notice__later','مش دلوقتي');
      later.type = 'button';
      later.addEventListener('click', function () {
        sessionDismissal = next.code;
        try { w.localStorage.setItem(DISMISSED, String(next.code)); } catch (_) {}
        close();
      });
      actions.append(open, later);
      banner.append(copy, actions);
      d.body.append(banner);
    }

    async function check() {
      if (d.hidden || busy || Date.now() - lastCheck < PERIOD) return;
      busy = true;
      lastCheck = Date.now();
      const controller = new w.AbortController();
      const timeout = w.setTimeout(function () { controller.abort(); }, 7000);
      try {
        const r = await w.fetch('./latest.json', {cache: 'no-store', redirect: 'error', signal: controller.signal});
        if (!r.ok) return;
        const next = updateFrom(await r.json(), context.installed);
        if (!d.hidden) render(next);
        else lastCheck = -Infinity;
      } catch (_) { /* Offline or malformed release: no banner and the ledger still opens. */ }
      finally { busy = false; w.clearTimeout(timeout); }
    }
    d.addEventListener('visibilitychange', check);
    w.addEventListener('online', function () { lastCheck = -Infinity; check(); });
    check();
  }
  if (typeof module === 'object' && module.exports) module.exports = { code, launchContext, updateFrom, installer, start };
  else start(root);
})(typeof window !== 'undefined' ? window : null);
