'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const read=(name)=>fs.readFileSync(path.resolve(__dirname,'../..',name),'utf8');
const app=read('site/app/index.html');

test('official site offers Google and guest without exposing new SMS signup or test endpoints', () => {
  const form=app.slice(app.indexOf('function showAuthForm'),app.indexOf('function authGate'));
  assert.match(form,/GoogleAuthProvider/);
  assert.match(form,/href|walletGuestLink/);
  assert.doesNotMatch(form,/signInWithPhoneNumber|RecaptchaVerifier|إرسال الكود/);
  assert.doesNotMatch(app,/wallet-inbox-endpoint|wallet-capture-status|pilot-banner|mohafzaty-wallet-test|up\.railway\.app/);
  for (const m of app.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(m[1]);
});

test('phone status reads only current authorized organization and rejects revoked devices', async () => {
  const body=app.slice(app.indexOf('function connectFirestoreSource'),app.indexOf('function connectErrMsg'));
  let uid='reviewer', revoked=false;
  const reads=[];
  const org={collection:kind=>({doc:id=>({get:async opts=>{
    assert.equal(opts.source,'server');reads.push(kind+'/'+id);
    return {data:()=>kind==='captureHealth'?{deviceUid:'device-one',at:{toMillis:()=>1000}}:{role:'device',revoked,label:'Android model'}};
  }})})};
  const stub={name:'connect',auth:()=>({currentUser:{uid}}),firestore:()=>({collection:n=>{
    assert.equal(n,'orgs');return {doc:id=>{assert.equal(id,'their-org');return org;}};
  }})};
  const ctx=vm.createContext({createWalletAutoPostManagement:()=>null});
  vm.runInContext(body,ctx);
  const source=ctx.connectFirestoreSource(stub,{uid:'reviewer',orgId:'their-org'});
  assert.equal((await source.getCaptureHealth()).label,'Android model');
  assert.deepEqual(reads,['captureHealth/latest','members/device-one']);
  revoked=true;
  assert.equal((await source.getCaptureHealth()).lastContact,undefined);
  uid='other';
  await assert.rejects(source.getCaptureHealth(),/capture_account_changed/);
  assert.equal(reads.length,4);
});

test('one narrow Firestore health write, while production capture keeps legacy permissions', () => {
  const rules=read('connect/firebase/firestore.rules').split('match /captureHealth/latest')[1].split('// ---------- items ----------')[0];
  assert.match(rules,/allow get: if isReviewer\(orgId\) && connectOn\(orgId\)/);
  assert.match(rules,/allow list, delete: if false/);
  assert.match(rules,/role\(orgId\) == 'device'/);
  assert.match(rules,/hasOnly\(\['deviceUid', 'at'\]\)/);
  assert.match(rules,/at == request.time/);
  assert.match(rules,/duration.value\(5, 'm'\)/);
  const client=read('android/app/src/main/java/com/mohafzatypro/app/ConnectClient.java');
  assert.match(client,/captureHealth\/latest/);
  assert.doesNotMatch(client,/WALLET_CAPTURE_API_ORIGIN|redeemWalletCapture|wallet-capture-status|\.pilot\./);
});

test('refreshing the desktop status bypasses the cache but never overlaps a pending request', async () => {
  const body=app.slice(app.indexOf('const CAPTURE_CONTACT_STALE_MS'),app.indexOf('function viewConnectLink'));
  const elements={'capture-health-details':{}, 'capture-health-refresh':{}};
  let reads=0, finish;
  const source={getCaptureHealth:()=>{reads++; return new Promise(r=>{finish=r;});}};
  const ctx=vm.createContext({setTimeout,clearTimeout,performance:{now:()=>1000},document:{hidden:false},state:{connect:{feed:'ready',items:[]}},$:id=>elements[id]});
  vm.runInContext(body,ctx);
  ctx.scope={source,uid:'test-owner',ledger:'main'};
  ctx.paintCaptureStatus=()=>{};
  ctx.captureStatusContext=()=>ctx.scope;
  const a=ctx.refreshCaptureStatus();
  assert.equal(elements['capture-health-refresh'].disabled,true);
  await ctx.refreshCaptureStatus(true);
  assert.equal(reads,1);
  finish({serverNow:Date.now()}); await a;
  assert.equal(elements['capture-health-refresh'].disabled,false);
  await ctx.refreshCaptureStatus();
  assert.equal(reads,1);
  const b=ctx.refreshCaptureStatus(true);
  assert.equal(reads,2);
  finish({serverNow:Date.now()}); await b;
});

test('both pairing routes schedule initial contact only after saving the paired device', () => {
  const client=read('android/app/src/main/java/com/mohafzatypro/app/ConnectClient.java');
  const setup=read('android/app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java');
  assert.match(client,/CaptureState\.setDevice\(c, orgId, email, password, walletQr\);[^]*?signedBinding = CaptureState\.binding\(c\);\s+idToken = token;\s+idUid = uid;\s+idTokenExpiresAt = signupExpiresAt;\s+CaptureState\.markPaired\(c\);[^]*?syncSoon\(c\);\s+return "ok"/);
  assert.match(setup,/pairWithReason\(this,contents\[0\],contents\[1\],contents\[2\],proof\)/);
  assert.match(setup,/pairWithReason\(NotificationAccessActivity\.this, q\[0\], q\[1\], q\[2\]\)/);
});

test('Android distinguishes explicit JSON null from reference and counterparty hashes', () => {
  const client=read('android/app/src/main/java/com/mohafzatypro/app/ConnectClient.java');
  assert.match(client,/optionalHash\(JSONObject summary, String field\)[^]*?summary\.opt\(field\)[^]*?instanceof String/);
  assert.match(client,/String ref = optionalHash\(summary, "refHash"\)/);
  assert.match(client,/String hash = optionalHash\(summary, "counterpartyHash"\)/);
  assert.doesNotMatch(client,/summary\.optString\("(refHash|counterpartyHash)"/);
});

test('Android sends contact before attempting any queued transaction and reports only confirmed contact', () => {
  const client=read('android/app/src/main/java/com/mohafzatypro/app/ConnectClient.java');
  const ui=read('android/app/src/main/assets/connect/notification-access.js');
  const health=client.slice(client.indexOf('private static final long CONTACT_OK_INTERVAL_MS'),client.indexOf('// ---------- Firestore values'));
  assert.match(health,/contactAccepted \? CONTACT_OK_INTERVAL_MS : CONTACT_RETRY_INTERVAL_MS/);
  assert.match(health,/contactAccepted = result == 200/);
  assert.match(health,/saveContactOutcome\(c, binding, reasonFor\(result\)\)/);
  assert.match(health,/if \(reason.isEmpty\(\)\) e.putLong\("contactAt"/);
  const flush=client.slice(client.indexOf('public static void syncNow'),client.indexOf('public static JSONObject syncStatus'));
  assert.ok(flush.indexOf('reportCaptureContact(app)') < flush.indexOf('PendingStore.list(app)'));
  assert.match(ui,/آخر اتصال أكّده السيرفر/);
  assert.match(ui,/آخر إرسال ناجح/);
  assert.match(ui,/حالة الاتصال:/);
});

test('automatic contact retries are bound to the same device link and never invoke receipt upload', () => {
  const client=read('android/app/src/main/java/com/mohafzatypro/app/ConnectClient.java');
  const retry=client.slice(client.indexOf('private static void scheduleContactRetry'),client.indexOf('private static void saveContactOutcome'));
  assert.match(retry,/CaptureContactRetry\.delay/);
  assert.match(retry,/binding\.equals\(CaptureState\.binding\(app\)\)/);
  assert.match(retry,/reportCaptureContact\(app, binding\)/);
  assert.doesNotMatch(retry,/syncNow|send\(|submit\(|PendingStore|purgeExpired/);
  assert.match(client,/expectedBinding != null && !binding\.equals\(expectedBinding\)/);
});

test('the web can show a real receipt as contact evidence if a device signal is unavailable',async()=>{
  const body=app.slice(app.indexOf('function connectFirestoreSource'),app.indexOf('function connectErrMsg'));
  let uid='owner', mode='missing';
  const org={collection:kind=>({
    orderBy:()=>({limit:()=>({get:async()=>{
      if(mode==='missing')throw new Error('permission denied with the previous rules');
      return {docs:[{id:'phone-b',data:()=>({deviceUid:'phone-b',at:{toMillis:()=>550}})}]};
    }})}),
    doc:id=>({get:async()=>({data:()=>kind==='captureHealth'?undefined:{role:'device',revoked:id==='revoked',label:id}})})
  })};
  const stub={auth:()=>({currentUser:{uid}}),firestore:()=>({collection:name=>{
    assert.equal(name,'qrWalletOrgs');return {doc:id=>{assert.equal(id,'owner~main');return org;}};
  }})};
  const ctx=vm.createContext({createWalletAutoPostManagement:()=>null,Date:{now:()=>1000}});
  vm.runInContext(body,ctx);
  const source=ctx.connectFirestoreSource(stub,{uid:'owner',orgId:'owner~main'},true);
  const recent=[{uid:'revoked',at:650,kind:'receipt'},{uid:'phone-a',at:500,kind:'receipt'}];
  const fallback=await source.getCaptureHealth(recent);
  assert.equal(fallback.lastContact,500);
  assert.equal(fallback.contactSource,'receipt');
  assert.equal(fallback.label,'phone-a');
  mode='active';
  const health=await source.getCaptureHealth(recent);
  assert.equal(health.lastContact,550);
  assert.equal(health.contactSource,'signal');
  uid='different-account';
  await assert.rejects(source.getCaptureHealth(recent),/capture_account_changed/);
});
