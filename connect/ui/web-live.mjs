// Live web login for the review UI. It loads the public Firebase web config that hosting serves next to the page,
// asks for the owner or reviewer sign-in, and hands app.js an adapter with the api.js interface. Without a config
// (a file preview, or the local pilot) nothing happens here and the page stays in its labelled demo mode.
import { createFirebaseApi } from './firebaseApi.js';

const $ = id => document.getElementById(id);
const login = $('login');
const MSG = {
  'auth/invalid-credential': 'البريد أو كلمة المرور غلط.',
  'auth/invalid-email': 'البريد الإلكتروني مش صحيح.',
  'auth/too-many-requests': 'محاولات كتير. استنى شوية وجرب تاني.',
  'auth/network-request-failed': 'مفيش اتصال بالإنترنت.',
  not_a_member: 'الحساب ده مش عضو في أي محل.'
};

async function loadConfig() {
  try {
    const r = await fetch('firebase.client.json', { cache: 'no-store' });
    if (!r.ok) return null;
    const c = await r.json();
    return c && c.projectId && c.apiKey && !String(c.projectId).includes('YOUR_') ? c : null;
  } catch (e) { return null; }
}

// The adapter's functions take the shop id and role explicitly; the page does not know them, so bind them here.
function bind(fa, ident) {
  return {
    me: () => fa.me(),
    list: (q) => fa.list({ orgId: ident.orgId, role: ident.role, status: q && q.status, auto: q && q.auto }),
    counts: () => fa.counts(ident.orgId),
    decide: (id, p) => fa.decide(id, p),
    erase: (id) => fa.erase(id),
    autoSaveSettings: () => fa.autoSaveSettings(),
    saveAutoSave: (p) => fa.saveAutoSave(p),
    createPairing: () => fa.createPairing(),
    devices: () => fa.devices(),
    revokeDevice: (uid) => fa.revokeDevice(uid)
  };
}

(async function () {
  if (new URLSearchParams(location.search).get('token')) return;     // the local pilot owns this page
  const cfg = await loadConfig();
  if (!cfg) return;                                                    // no live project here: demo mode stays, labelled
  const fa = await createFirebaseApi(cfg);
  login.hidden = false;
  $('demobtn').onclick = () => { login.hidden = true; };
  $('logout').onclick = async () => { try { await fa.signOut(); } catch (e) {} location.reload(); };
  $('loginform').onsubmit = async ev => {
    ev.preventDefault();
    const err = $('loginerr'), btn = $('loginbtn');
    err.textContent = ''; btn.disabled = true;
    try {
      await fa.signIn($('lemail').value.trim(), $('lpass').value);
      $('lpass').value = '';
      const ident = await fa.me();
      try { await fa.purge(ident.orgId); } catch (e) { /* retention sweep is best effort */ }
      login.hidden = true; $('logout').hidden = false;
      await window.startLive(bind(fa, ident), { live: true, role: ident.role });
    } catch (e) {
      err.textContent = MSG[e.code] || MSG[e.message] || 'تعذر الدخول. حاول تاني.';
      try { await fa.signOut(); } catch (x) {}
    } finally { btn.disabled = false; }
  };
})();
