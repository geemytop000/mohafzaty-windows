'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WalletReconcile = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  const bindings = new WeakMap();
  // Keep Intl formatting accurate to a piastre after converting back to pounds.
  const MAX_MINOR = 100000000000000;
  const digits = value => String(value ?? '').replace(/[٠-٩۰-۹]/g, d => String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(d) % 10));

  // Parse Egyptian pound values to exact, safe integer piastres. Blank input is
  // distinct from zero; invalid and unrepresentable amounts are never rounded.
  function readBalance(raw) {
    const input = digits(raw).trim().replace(/−/g, '-').replace(/٫/g, '.').replace(/٬/g, ',');
    if (!input) return { kind: 'blank' };
    if (input.length > 32) return { kind: 'invalid' };
    const parts = /^(-?)(?:(\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:\.(\d{1,2}))?|\.(\d{1,2}))$/.exec(input);
    if (!parts) return { kind: 'invalid' };
    const pounds = (parts[2] || '0').replace(/[, \u00a0\u202f]/g, '');
    const minor = Number(pounds + (parts[3] || parts[4] || '').padEnd(2, '0'));
    if (!Number.isSafeInteger(minor) || minor > MAX_MINOR) return { kind: 'invalid' };
    return { kind: 'amount', minor: parts[1] && minor !== 0 ? -minor : minor };
  }

  function compare(actual, ledgerMinor) {
    const amount = readBalance(actual);
    if (amount.kind !== 'amount') return amount;
    if (!Number.isSafeInteger(ledgerMinor)) return { kind: 'unavailable' };
    const difference = amount.minor - ledgerMinor;
    if (!Number.isSafeInteger(difference)) return { kind: 'invalid' };
    return { kind: difference === 0 ? 'matched' : difference > 0 ? 'surplus' : 'shortfall', difference };
  }

  function description(result, fmt) {
    if (result.kind === 'blank') return 'لسه ما دخلتش الرصيد.';
    if (result.kind === 'invalid') return 'اكتب مبلغ صحيح، بحد أقصى رقمين بعد العلامة العشرية.';
    if (result.kind === 'unavailable') return 'رصيد الدفتر مش متاح للمقارنة.';
    if (result.kind === 'matched') return 'مطابق لرصيد الدفتر';
    return (result.kind === 'surplus' ? 'زيادة: ' : 'عجز: ') + fmt(Math.abs(result.difference) / 100) + ' ج.م';
  }

  function ledgerMinorFor(balance) {
    if (typeof balance !== 'number' || !Number.isFinite(balance)) return null;
    const parsed = readBalance(balance.toFixed(2));
    return parsed.kind === 'amount' ? parsed.minor : null;
  }

  function savedLines(wallets) {
    const seen = new Set();
    return (wallets || []).filter(wallet => {
      const phone = digits(wallet?.phone).replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g, '').replace(/[+()\s.-]/g, '').replace(/^20(?=1\d{9}$)/, '0');
      if (!wallet || typeof wallet.id !== 'string' || !wallet.id || seen.has(wallet.id) || !/^\d{11}$/.test(phone)) return false;
      seen.add(wallet.id);
      return true;
    });
  }

  function render({wallets, getWalletStats, fmt, esc, values}) {
    const lines = savedLines(wallets);
    const rows = lines.map((wallet, index) => {
      const inputId = 'wallet-reconcile-actual-' + index;
      const resultId = 'wallet-reconcile-result-' + index;
      const ledgerMinor = ledgerMinorFor(getWalletStats(wallet.id)?.balance);
      const actual = String(values?.get(wallet.id) ?? '').slice(0, 32);
      const result = compare(actual, ledgerMinor);
      const amount = ledgerMinor === null ? 'غير متاح' : fmt(ledgerMinor / 100) + ' ج.م';
      const name = wallet.label || 'محفظة';
      return '<article class="card" style="margin:0;min-width:0;overflow-wrap:anywhere">' +
        '<h4 style="margin:0 0 6px">' + esc(name) + ' <bdi dir="ltr">' + esc(wallet.phone) + '</bdi></h4>' +
        '<p class="hint">الرصيد حسب الدفتر: <bdi class="num">' + esc(amount) + '</bdi></p>' +
        '<div class="field"><label for="' + inputId + '">الرصيد من تطبيق المحفظة</label>' +
        '<input id="' + inputId + '" data-reconcile-wallet="' + esc(wallet.id) + '" data-expected-minor="' +
        (ledgerMinor === null ? '' : ledgerMinor) + '" type="text" inputmode="decimal" dir="ltr" autocomplete="off" maxlength="32"' +
        ' aria-label="' + esc('الرصيد من تطبيق المحفظة: ' + name + ' ' + wallet.phone) +
        '" aria-describedby="' + resultId + '" aria-invalid="' + (result.kind === 'invalid') + '" value="' + esc(actual) + '"></div>' +
        '<output class="hint" data-reconcile-result role="status" id="' + resultId + '" for="' + inputId + '">' +
        esc(description(result, fmt)) + '</output></article>';
    }).join('');
    return '<section id="wallet-reconcile" class="card noprint" aria-labelledby="wallet-reconcile-title">' +
      '<h3 id="wallet-reconcile-title">مطابقة أرصدة المحافظ</h3>' +
      '<p class="hint">اكتب رصيد كل محفظة من تطبيقها، وهتشوف الزيادة أو العجز مقارنة برصيد الدفتر دلوقتي. المقارنة بس، مش بتعدّل الرصيد ولا بتتسجّل في الإقفال.</p>' +
      (lines.length
        ? '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,255px),1fr));gap:10px">' + rows + '</div>'
        : '<p>ضيف محفظة من «إدارة الخطوط» عشان تقدر تقارن رصيدها.</p>') +
      '</section>';
  }

  function attach(container, values, fmt) {
    if (!container) return;
    const installed = bindings.has(container);
    bindings.set(container, {values, fmt});
    if (installed) return;
    container.addEventListener('input', event => {
      const input = event.target;
      const key = input.dataset?.reconcileWallet;
      if (!key) return;
      const output = input.closest('article')?.querySelector('[data-reconcile-result]');
      if (!output) return;
      const bound = bindings.get(container);
      if (input.value.trim()) bound.values.set(key, input.value.slice(0, 32));
      else bound.values.delete(key);
      const ledgerMinor = input.dataset.expectedMinor === '' ? null : Number(input.dataset.expectedMinor);
      const result = compare(input.value, ledgerMinor);
      input.setAttribute('aria-invalid', String(result.kind === 'invalid'));
      const next = description(result, bound.fmt);
      if (next !== output.textContent) output.textContent = next;
    });
  }

  return {readBalance, compare, savedLines, render, attach};
});
