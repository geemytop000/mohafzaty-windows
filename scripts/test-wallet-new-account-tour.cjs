const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../site/app/index.html'), 'utf8');
const section = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a + 1);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
};
function setup(hash = '', role = 'manager') {
  const saved = new Map(), calls = [], controls = new Map();
  const active = { uid: 'new-account' };
  const location = { hash, pathname: '/app/', search: '?walletAndroid=official' };
  class Dialog {
    open = false;
    setAttribute() {}
    querySelector(key) {
      if (!controls.has(key)) controls.set(key, { setAttribute() {}, focus() {} });
      return controls.get(key);
    }
    addEventListener() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
    remove() {}
  }
  const ctx = vm.createContext({
    window: { addEventListener() {}, removeEventListener() {} }, HTMLDialogElement: Dialog, document: { body: { append() {} }, createElement: () => new Dialog() },
    history: { replaceState: (_a, _b, url) => { assert.equal(url, '/app/?walletAndroid=official'); location.hash = ''; } },
    location, cloudUser: active, fbAuth: { currentUser: active, createUserWithEmailAndPassword: async () => ({ user: active }) },
    PROFILE:'test', captureApprovalReady:true, directWalletApproval:false, state: { loading:false, locked:false, tab:'home' },
    WALLET_RECEPTION_GUIDE: {}, getCurrentUser: () => ({role}),
    lsGet: k => saved.get(k), lsSet: (k, v) => saved.set(k, v), toast: message => calls.push(message),
    goTab: async tab => { calls.push(tab); ctx.state.tab = tab; return true; },
    $: () => ({ querySelector: () => null, querySelectorAll: () => [] }),
    paintWalletTourTarget() {}, renderConnectNotice() {}, layoutWalletTour() {},
    currentWalletQrOwner: () => true, showWalletDirectApproval: async () => calls.push('direct')
  });
  vm.runInContext(section('const WALLET_TOUR_STEPS', 'function walletBubblePlacement') +
    section('let walletRegistration = null;', 'function authOverlay') +
    section('async function openWalletDeepLink()', 'function registerSW()') +
    '\nthis.test = { registerWalletAccount, registerWalletCredential, maybeStartWalletTour, openWalletDeepLink };', ctx);
  return {ctx, ...ctx.test, saved, calls, controls, key:'wl:intro-v1:new-account', location};
}
(async () => {
  for (const hash of ['', '#register', '#reception']) {
    const t = setup(hash);
    await t.registerWalletAccount();
    if (!t.maybeStartWalletTour()) await t.openWalletDeepLink();
    assert.deepEqual(t.calls, ['connect']);
    assert.equal(t.controls.get('h2').textContent, 'الاستقبال التلقائي على الموبايل');
    assert.equal(t.saved.get(t.key), 'pending');
    t.controls.get('[data-intro="skip"]').onclick();
    assert.equal(t.saved.get(t.key), 'skipped');
    assert.equal(t.maybeStartWalletTour(), false);
  }
  const google = setup();
  await google.registerWalletCredential('google', async () => ({user:google.ctx.cloudUser, additionalUserInfo:{isNewUser:true}}));
  assert.equal(google.maybeStartWalletTour(), true);
  for (let i = 0; i < 13; i++) await google.controls.get('[data-intro="next"]').onclick();
  assert.equal(google.saved.get(google.key), 'complete');
  assert.equal(google.maybeStartWalletTour(), false);
  const existing = setup('#reception');
  await existing.registerWalletCredential('google', async () => ({user:existing.ctx.cloudUser, additionalUserInfo:{isNewUser:false}}));
  assert.equal(existing.maybeStartWalletTour(), false);
  await existing.openWalletDeepLink();
  assert.deepEqual(existing.calls, ['connect']);
  assert.equal(existing.controls.size, 0);
  for (const [hash, expected] of [['#inbox','bell'],['#wallet-direct=' + 'a'.repeat(64),'direct']]) {
    const t = setup(hash);
    await t.registerWalletAccount();
    assert.equal(t.maybeStartWalletTour(), false);
    await t.openWalletDeepLink();
    assert.deepEqual(t.calls, [expected]);
    assert.equal(t.saved.get(t.key), 'pending');
  }
  const locked = setup('#reception');
  await locked.registerWalletAccount();
  locked.ctx.state.locked = true;
  await locked.openWalletDeepLink();
  assert.equal(locked.location.hash, '#reception');
  locked.ctx.state.locked = false;
  await locked.openWalletDeepLink();
  assert.equal(locked.controls.get('h2').textContent, 'الاستقبال التلقائي على الموبايل');
  const cashier = setup('#reception','cashier');
  await cashier.registerWalletAccount();
  await cashier.openWalletDeepLink();
  assert.equal(cashier.controls.size, 0);
  const mismatch = setup();
  await mismatch.registerWalletAccount();
  mismatch.ctx.fbAuth.currentUser = {uid:'different'};
  assert.equal(mismatch.maybeStartWalletTour(), false);
  console.log('PASS: onboarding after email/Google signup, reception entry, skip/finish, existing users, routing and auth guards');
})().catch(err => { console.error(err); process.exitCode = 1; });
