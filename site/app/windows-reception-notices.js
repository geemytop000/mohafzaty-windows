/* Only the desktop shell provides this bridge. Never send item data to Windows. */
(function (root) {
  'use strict';
  function create(signal) {
    let scope = '';
    let seen = new Set();
    return {
      observe(nextScope, unread) {
        const ids = unread.map(item => item.id);
        if (nextScope !== scope) {
          // Seed at login/reload or branch switch; old receipts stay in the inbox.
          scope = nextScope;
          seen = new Set(ids);
          return;
        }
        if (!scope) return;
        const fresh = ids.filter(id => !seen.has(id));
        fresh.forEach(id => seen.add(id));
        if (fresh.length) signal();
      },
      reset() { scope = ''; seen.clear(); }
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = { create };
  else if (typeof root.mohafzatyWindows?.receptionArrived === 'function') {
    root.walletWindowsReception = create(() => root.mohafzatyWindows.receptionArrived());
  }
})(typeof window === 'object' ? window : globalThis);
