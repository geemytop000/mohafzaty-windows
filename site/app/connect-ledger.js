/* Wallet <- Connect bridge, posting engine (pure logic, no DOM, no network).
   Turns a Connect item (masked summary only) into a ledger post or a held "needs review" entry.
   Rules (decided by the owner):
   - Money received (direction "in") posts as «سحب». Money sent (direction "out") posts as «ايداع».
   - A Reviewed item (by hand or auto-confirmed) posts at once, no extra button.
   - The line is matched by walletLast4 against the wallets' phone numbers. No match, or more than one
     match, holds the item as needs-review with a reason. It never guesses a line.
   - One transaction posts once using the provider, direction and salted message reference. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ConnectLedger = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var PREFIX = 'connect:';
  var TYPE_BY_DIRECTION = { in: 'سحب', out: 'ايداع' };
  var REASONS = {
    unparsed: 'الرسالة مش مقروءة أوتوماتيك، اكتب المبلغ والنوع',
    direction_unknown: 'اتجاه الحركة مش معروف، اختار استلام أو تحويل',
    no_wallet_last4: 'رقم المحفظة مش واضح في الإشعار. اختار المحفظة.',
    no_wallet_match: 'مفيش محفظة عندك مطابقة لرقم العملية. اختار المحفظة.',
    ambiguous_wallet: 'في أكتر من محفظة محتملة. اختار المحفظة الصح.',
    no_date: 'التاريخ مش واضح، اختاره',
    bad_amount: 'المبلغ مش صحيح، راجعه'
  };

  function holdMessage(reason, direction) {
    var side = direction === 'in' ? 'الاستلام' : direction === 'out' ? 'التحويل' : '';
    if (side && reason === 'no_wallet_match') return 'مفيش محفظة عندك مطابقة لرقم ' + side + '. اختار المحفظة.';
    if (side && reason === 'no_wallet_last4') return 'رقم محفظة ' + side + ' مش واضح في الإشعار. اختار المحفظة.';
    return REASONS[reason] || reason;
  }

  function digits(s) { return String(s == null ? '' : s).replace(/[٠-٩۰-۹]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(d) % 10); }).replace(/\D/g, ''); }

  function cairoDate(v) {
    if (v == null || v === '') return null;
    var d = typeof v === 'number' ? new Date(v) : new Date(String(v));
    if (isNaN(d.getTime())) return null;
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    return /^\d{4}-\d{2}-\d{2}$/.test(p) ? p : null;
  }

  function matchWallet(last4, wallets) {
    var l = digits(last4);
    if (l.length !== 4) return { reason: 'no_wallet_last4' };
    var hits = (wallets || []).filter(function (w) { var p = digits(w && w.phone); return p.length >= 4 && p.slice(-4) === l; });
    if (hits.length === 1) return { walletId: hits[0].id };
    return { reason: hits.length ? 'ambiguous_wallet' : 'no_wallet_match' };
  }

  function importKey(item) {
    var s = item.summary || {};
    if (/^[a-z0-9_-]{1,40}$/i.test(s.provider || '') && s.provider !== 'unknown' &&
        /^(in|out)$/.test(s.direction) && /^[a-f0-9]{32}$/i.test(s.refHash || '')) {
      return 'connect:ref-' + s.provider.toLowerCase() + '-' + s.direction + '-' + s.refHash.toLowerCase();
    }
    return PREFIX + item.id;
  }

  function alreadyPosted(txns, item) {
    if (typeof item === 'string') item = { id: item };
    var keys = new Set([PREFIX + item.id, importKey(item)]);
    return (txns || []).some(function (t) { return t && keys.has(t.sourceImportId); });
  }

  // overrides (from the edit screen): { walletId, type, amount, date }. They replace the derived value.
  function plan(item, wallets, txns, overrides) {
    var o = overrides || {};
    if (!item || !item.id) return { action: 'skip', reason: 'no_item' };
    if (alreadyPosted(txns, item)) return { action: 'skip', reason: 'already_posted' };
    if (item.status === 'Matched') return { action: 'skip', reason: 'matched_existing' };
    if (item.status === 'Rejected') return { action: 'skip', reason: 'rejected' };
    if (item.autoReversedAt) return { action: 'skip', reason: 'auto_reversed' };
    if (item.status !== 'Reviewed') return { action: 'skip', reason: 'not_reviewed' };
    var s = item.summary || {};
    var unparsed = typeof s.ruleId === 'string' && s.ruleId.indexOf('unparsed') === 0;
    var type = o.type || TYPE_BY_DIRECTION[s.direction];
    var amount = o.amount != null ? Number(o.amount) : (s.amountMinor > 0 ? s.amountMinor / 100 : 0);
    var date = o.date || cairoDate(s.occurredAt) || cairoDate(s.receivedAt) || cairoDate(item.receivedAtMs);
    var walletId = o.walletId, reason = null;
    if (!walletId) {
      var m = matchWallet(s.walletLast4, wallets);
      if (m.walletId) walletId = m.walletId; else reason = m.reason;
    } else if (!(wallets || []).some(function (w) { return w.id === walletId; })) { walletId = null; reason = 'no_wallet_match'; }
    if (unparsed && !(o.amount > 0 && o.type)) reason = 'unparsed';
    else if (!type) reason = 'direction_unknown';
    else if (!(amount > 0) || !isFinite(amount)) reason = 'bad_amount';
    else if (!date && !reason) reason = 'no_date';
    if (reason) return { action: 'hold', reason: reason, message: holdMessage(reason, s.direction), draft: { type: type || '', amount: amount > 0 ? amount : 0, date: date || '', walletId: walletId || '' } };
    return { action: 'post', draft: { type: type, amount: amount, date: date, walletId: walletId, sourceImportId: importKey(item) } };
  }

  var MANUAL_NOTE = 'تحويل اتسجل يدويًا من الجرس';

  function possibleManualMatches(item, wallets, txns, overrides) {
    var candidate = preview(item, wallets, txns, overrides);
    if (candidate.action !== 'post') return [];
    var d = candidate.draft;
    return (txns || []).filter(function (t) {
      return t && t.id && !t.voided && !t.voidedAt && t.notes === MANUAL_NOTE &&
        t.type === d.type && t.walletId === d.walletId && t.date === d.date &&
        Math.round(t.amount * 100) === Math.round(d.amount * 100);
    });
  }

  // Form defaults only. Accounting code still requires the server-confirmed Reviewed state.
  function preview(item, wallets, txns, overrides) {
    return plan(Object.assign({}, item, { status: 'Reviewed' }), wallets, txns, overrides);
  }

  // Splits a list of items for the bell: pending (not yet decided), held (Reviewed but cannot post), toPost.
  function classify(items, wallets, txns) {
    var out = { pending: [], held: [], toPost: [], count: 0 };
    (items || []).forEach(function (it) {
      if (!it) return;
      if (it.status === 'Pending Review' || it.status === 'Conflict') { if (!alreadyPosted(txns, it)) out.pending.push(it); return; }
      var p = plan(it, wallets, txns);
      if (p.action === 'post' && possibleManualMatches(it, wallets, txns).length) {
        out.held.push({item: it, plan: Object.assign({}, p, {action:'hold', message:'في تحويل يدوي مشابه. راجع القيد قبل التسجيل.'})});
      } else if (p.action === 'post') {
        var target = (wallets || []).find(w => w.id === p.draft.walletId);
        var cutoff = target && target.manualInboxBefore;
        // Adding the missing line must not silently release older receipts into the ledger.
        // A person can still post any held receipt from its explicit inbox action.
        if (Number.isFinite(cutoff) && (!Number.isFinite(it.createdAt) || it.createdAt <= cutoff)) {
          out.held.push({item: it, plan: Object.assign({}, p, {action:'hold', reason:'line_added_after_receipt',
            message:'المحفظة اتضافت بعد العملية. راجعها وأكّد تسجيلها.'})});
        } else out.toPost.push({ item: it, plan: p });
      }
      else if (p.action === 'hold') out.held.push({ item: it, plan: p });
    });
    out.count = out.pending.length + out.held.length;
    return out;
  }

  // Read only the profile/account bucket used by the previous review screen.
  function legacyPending(storage, profile, account, txns) {
    if (!profile || !account) return { items: [], unavailable: false };
    try {
      var raw = storage.getItem('wallet:pending-imports:' + profile + ':' + account);
      if (raw == null) return { items: [], unavailable: false };
      var entries = JSON.parse(raw);
      if (!Array.isArray(entries)) return { items: [], unavailable: true };
      var posted = new Set((txns || []).map(function (t) { return t && t.sourceImportId; }));
      var seen = new Set();
      var invalid = false;
      var items = [];
      for (var entry of entries) {
        if (!entry || typeof entry.id !== 'string' || !entry.id ||
            typeof entry.createdAt !== 'number' || !Number.isFinite(new Date(entry.createdAt).getTime()) ||
            typeof entry.amount !== 'number' || !Number.isFinite(entry.amount) || entry.amount <= 0) {
          invalid = true;
          continue;
        }
        var fingerprint = typeof entry.fingerprint === 'string' && entry.fingerprint || entry.id;
        if (seen.has(fingerprint) || posted.has(fingerprint)) continue;
        seen.add(fingerprint);
        items.push({
          amount: entry.amount, createdAt: entry.createdAt,
          type: ['سحب', 'ايداع'].indexOf(entry.type) >= 0 ? entry.type : '',
          walletId: typeof entry.walletId === 'string' ? entry.walletId : ''
        });
      }
      return { items: items, unavailable: invalid };
    } catch (e) {
      return { items: [], unavailable: true };
    }
  }

  return { PREFIX: PREFIX, REASONS: REASONS, digits: digits, cairoDate: cairoDate, matchWallet: matchWallet, alreadyPosted: alreadyPosted, plan: plan, preview: preview, MANUAL_NOTE: MANUAL_NOTE, possibleManualMatches: possibleManualMatches, classify: classify, legacyPending: legacyPending };
});
