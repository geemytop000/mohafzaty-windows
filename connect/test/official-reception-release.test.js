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
