/* Additional Wallet sign-in methods. All credentials and challenge state live only in Firebase or this form. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WalletSignin = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';
  const digits = value => String(value || '').replace(/[٠-٩۰-۹]/g, c => String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(c) % 10));
  function phoneNumber(value) {
    const s = digits(value).trim().replace(/[\s().-]/g, '');
    if (/^01[0-9]{9}$/.test(s)) return '+20' + s.slice(1);
    return /^\+[1-9][0-9]{7,14}$/.test(s) ? s : '';
  }
  function message(error) {
    switch (error?.code) {
      case 'auth/popup-blocked': return 'المتصفح منع نافذة Google. اسمح بالنوافذ المنبثقة وجرّب تاني.';
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request': return 'دخول Google ما اكتملش. جرّب تاني.';
      case 'auth/account-exists-with-different-credential':
      case 'auth/credential-already-in-use':
      case 'auth/email-already-in-use': return 'الحساب موجود بطريقة دخول تانية. ادخل بالطريقة اللي استخدمتها أول مرة.';
      case 'auth/operation-not-allowed':
      case 'auth/unauthorized-domain':
      case 'auth/app-not-authorized':
      case 'auth/unsupported-first-factor':
      case 'auth/unsupported-persistence-type':
      case 'auth/invalid-oauth-client-id':
      case 'auth/billing-not-enabled': return 'طريقة الدخول دي مش متاحة هنا دلوقتي. جرّب البريد وكلمة المرور.';
      case 'auth/invalid-verification-code': return 'الكود مش صحيح. راجع الرسالة واكتبه تاني.';
      case 'auth/code-expired':
      case 'auth/session-expired':
      case 'auth/invalid-verification-id': return 'صلاحية الكود انتهت. اطلب كود جديد.';
      case 'auth/invalid-phone-number': return 'رقم الموبايل مش صحيح. راجعه وجرّب تاني.';
      case 'auth/captcha-check-failed':
      case 'auth/missing-app-credential':
      case 'auth/invalid-app-credential': return 'التحقق الأمني ما اكتملش. جرّب إرسال الكود تاني.';
      case 'auth/too-many-requests':
      case 'auth/quota-exceeded': return 'مش متاح نطلب كود جديد دلوقتي. استنى شوية وجرّب تاني.';
      case 'auth/network-request-failed': return 'الاتصال وقف. اتأكد من النت وجرّب تاني.';
      default: return 'الدخول ما اكتملش. جرّب تاني أو ادخل بالبريد وكلمة المرور.';
    }
  }
  function markup({phoneEnabled = true} = {}) {
    const button = 'font:inherit;font-weight:700;min-height:42px;padding:7px 10px;border:1px solid #a2b2a0;border-radius:10px;background:#fff;color:#204433;cursor:pointer';
    const input = 'display:block;box-sizing:border-box;width:100%;font:inherit;padding:9px;border:1px solid #a2b2a0;border-radius:8px;margin:4px 0 8px;background:white;color:#202b22';
    return '<section id="wallet-signin" aria-label="طرق دخول تانية" style="border-top:1px solid #c9c0a6;margin-top:14px;padding-top:12px">' +
      '<div style="display:flex;flex-wrap:wrap;gap:6px"><button type="button" data-ws="google" style="' + button + '">المتابعة بـGoogle</button>' +
      '<button type="button" data-ws="phone" aria-expanded="false" aria-controls="wallet-signin-phone" style="' + button + '"' + (phoneEnabled ? '' : ' disabled') + '>الدخول برقم الموبايل</button></div>' +
      (phoneEnabled ? '' : '<p style="font-size:12px;margin:6px 0 0">الدخول برقم الموبايل لسه مش مفعّل في نسخة التجربة.</p>') +
      '<div id="wallet-signin-phone" data-ws="panel" style="padding-top:10px" hidden>' +
      '<label for="wallet-signin-number">رقم الموبايل</label><input type="tel" id="wallet-signin-number" data-ws="number" inputmode="tel" dir="ltr" autocomplete="tel" maxlength="26" placeholder="01xxxxxxxxx" style="' + input + '">' +
      '<p style="font-size:12px;margin:4px 0 8px">للأرقام خارج مصر، اكتب كود الدولة. عند إرسال الكود، Google Firebase هيستخدم رقمك للتحقق وإرسال رسالة SMS.</p>' +
      '<button type="button" data-ws="send" style="' + button + '">إرسال الكود</button><div data-ws="captcha"></div>' +
      '<div data-ws="verify" style="margin-top:9px" hidden><label for="wallet-signin-code">كود التحقق</label><input id="wallet-signin-code" data-ws="code" dir="ltr" inputmode="numeric" maxlength="6" autocomplete="one-time-code" style="' + input + '">' +
      '<button type="button" data-ws="confirm" style="' + button + '">تأكيد الكود</button></div></div>' +
      '<p data-ws="status" role="status" aria-live="polite" style="font-size:13px;color:#405344;margin:8px 0 0" hidden></p></section>';
  }

  function mount(root, {auth, firebase, runCredential = (_kind, start) => start(), setBusy = () => {}, now = Date.now, phoneEnabled = true}) {
    if (!root) return () => {};
    const find = key => root.querySelector('[data-ws="' + key + '"]');
    const fields = Object.fromEntries(['google','phone','panel','number','send','captcha','verify','code','confirm','status'].map(key => [key,find(key)]));
    if (!Object.values(fields).every(Boolean)) return () => {};
    const {google, phone, panel, number, send, captcha, verify, code, confirm, status} = fields;
    let disposed = false, busy = false, verifier = null, request = null, nextSendAt = 0;
    const alive = () => !disposed && root.isConnected !== false;
    const say = (text, error = false) => {
      if (!alive()) return;
      status.hidden = !text;
      status.textContent = text;
      status.style.color = error ? '#8C3A2E' : '#405344';
    };
    function clearVerifier() {
      if (!verifier) return;
      try { verifier.clear(); } catch {}
      verifier = null;
    }
    function clearChallenge() {
      request = null;
      code.value = '';
      verify.hidden = true;
      send.textContent = 'إرسال الكود';
    }
    function toggleBusy(value) {
      if (!alive()) return;
      busy = value;
      for (const control of [google,phone,number,send,code,confirm]) control.disabled = busy || (!phoneEnabled && control !== google);
      root.setAttribute('aria-busy', String(busy));
      setBusy(busy);
    }
    function whenIdle(callback, after) {
      return async () => {
        if (!alive() || busy) return;
        toggleBusy(true);
        try { await callback(); }
        catch (error) { say(message(error), true); }
        finally { toggleBusy(false); if (after && alive()) after(); }
      };
    }
    google.onclick = whenIdle(async () => {
      clearChallenge();
      clearVerifier();
      say('كمّل في نافذة Google.');
      await runCredential('google', () => auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()));
    });
    phone.onclick = () => {
      if (!alive() || busy || !phoneEnabled) return;
      panel.hidden = !panel.hidden;
      phone.setAttribute('aria-expanded', String(!panel.hidden));
      say('');
      if (!panel.hidden) number.focus();
      else { clearChallenge(); clearVerifier(); }
    };
    number.oninput = () => { if (!busy) clearChallenge(); };
    send.onclick = whenIdle(async () => {
      if (!phoneEnabled) return;
      const normalized = phoneNumber(number.value);
      if (!normalized) return say('اكتب رقم موبايل مصري صحيح، أو ابدأ بكود الدولة.', true);
      const remaining = Math.ceil((nextSendAt - now()) / 1000);
      if (remaining > 0) return say('استنى ' + remaining + ' ثانية قبل ما تطلب كود تاني.', true);
      clearChallenge();
      clearVerifier();
      say('جارِ إرسال الكود…');
      try {
        verifier = new firebase.auth.RecaptchaVerifier(captcha, {size:'invisible'});
        const confirmation = await auth.signInWithPhoneNumber(normalized, verifier);
        if (!alive()) return;
        request = {normalized, confirmation};
        nextSendAt = now() + 60000;
        verify.hidden = false;
        send.textContent = 'إعادة إرسال الكود';
        say('الكود اتبعت. اكتبه هنا.');
      } finally { clearVerifier(); }
    }, () => { if (!verify.hidden) code.focus(); });
    confirm.onclick = whenIdle(async () => {
      if (!phoneEnabled) return;
      const challenge = request;
      if (!challenge || challenge.normalized !== phoneNumber(number.value)) return say('اطلب كود للرقم ده الأول.', true);
      const pin = digits(code.value).trim();
      if (!/^[0-9]{6}$/.test(pin)) return say('اكتب كود التحقق المكوّن من ٦ أرقام.', true);
      say('جارِ تأكيد الكود…');
      try {
        await runCredential('phone', () => challenge.confirmation.confirm(pin));
        if (alive()) clearChallenge();
      } catch (error) {
        if (alive() && ['auth/code-expired','auth/session-expired','auth/invalid-verification-id'].includes(error?.code)) clearChallenge();
        throw error;
      } finally { code.value = ''; }
    });

    return () => {
      if (disposed) return;
      toggleBusy(false);
      disposed = true;
      clearVerifier();
      clearChallenge();
      number.value = '';
      google.onclick = phone.onclick = number.oninput = send.onclick = confirm.onclick = null;
    };
  }
  return {markup, mount, phoneNumber, message};
});
