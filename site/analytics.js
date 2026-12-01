(() => {
  const key = 'mohafzaty-analytics-consent';
  const events = new Set([
    'demo_start', 'demo_complete', 'demo_reset', 'registration_start',
    'registration_error', 'sign_up', 'email_verified', 'onboarding_start',
    'onboarding_complete', 'first_transaction', 'download_click', 'whatsapp_click'
  ]);
  const production = ['mohafzatypro.com', 'www.mohafzatypro.com'].includes(location.hostname);
  const cleanUrl = location.origin + location.pathname;
  const appPage = /^\/app(?:\/|$)/.test(location.pathname);
  // Keep the accounting UI disconnected until GA4 automatic collection is reviewed.
  const appCollectionApproved = false;
  let enabled = false;

  function start() {
    if (!production || enabled || (appPage && !appCollectionApproved)) return;
    enabled = true;
    window.dataLayer = window.dataLayer || [];
    const tag = (...args) => window.dataLayer.push(args);
    tag('js', new Date());
    tag('config', 'G-HTXW8HD2WT', {
      page_location: cleanUrl,
      page_referrer: '',
      allow_google_signals: false,
      allow_ad_personalization_signals: false
    });
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=G-HTXW8HD2WT';
    document.head.append(script);
  }

  function emit(name, once) {
    if (!enabled || !events.has(name)) return;
    if (once) {
      try {
        const marker = 'mohafzaty-analytics:' + once;
        if (localStorage.getItem(marker)) return;
        localStorage.setItem(marker, '1');
      } catch { return; }
    }
    window.dataLayer.push(['event', name, {page_location: cleanUrl, page_referrer: ''}]);
  }
  window.mohafzatyAnalytics = {emit};

  try { if (localStorage.getItem(key) === 'yes') start(); } catch {}

  function addSettings() {
    const target = document.querySelector('footer .wrap');
    if (!target || target.closest('[hidden]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'analytics-settings';
    const update = () => {
      let consent;
      try { consent = localStorage.getItem(key) === 'yes'; } catch {}
      button.textContent = consent ? 'إيقاف قياس الاستخدام' : 'السماح بقياس الاستخدام';
    };
    update();
    button.addEventListener('click', () => {
      try {
        const revoke = localStorage.getItem(key) === 'yes';
        localStorage.setItem(key, revoke ? 'no' : 'yes');
        if (revoke) location.reload();
        else start();
        update();
      } catch {}
    });
    target.append(button);
  }

  document.addEventListener('DOMContentLoaded', addSettings);
  document.addEventListener('click', event => {
    if (appPage) return;
    const anchor = event.target.closest?.('a[href]');
    if (!anchor) return;
    const target = new URL(anchor.href);
    if (target.hostname === 'wa.me' && target.pathname !== '/') emit('whatsapp_click');
    if (target.origin === location.origin && /^\/download(?:\.html)?\/?$/.test(target.pathname)) emit('download_click');
    if (target.hostname === 'github.com' && target.pathname.endsWith('/mohafzaty-pro-android.apk')) emit('download_click');
  });
})();
