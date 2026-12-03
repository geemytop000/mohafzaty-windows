'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), vm=require('node:vm');
const {build,readConfig}=require('../scripts/build-isolated-pilot.cjs');
const {parseMessage}=require('../src/parse');
const pack=require('../rules/synthetic-test-pack.json');

const config=(id,n)=>({projectId:id,authDomain:id+'.firebaseapp.com',
  apiKey:'AIza'+String(n).repeat(35),appId:'1:'+n+':web:aa'+n});
const fixture=()=>({wallet:config('test-wallet-19',1),connect:config('test-connect-29',2),
  apiOrigin:'https://synthetic-wallet-test.up.railway.app'});

test('pilot builder rejects production IDs, same-project credentials and unsafe API origins',()=>{
  for(const prod of ['mohafzaty-41a32','mohafzaty-pro']) {
    assert.throws(()=>readConfig({...fixture(),wallet:config(prod,1)}),/production/);
    assert.throws(()=>readConfig({...fixture(),connect:config(prod,2)}),/production/);
  }
  assert.throws(()=>readConfig({...fixture(),connect:fixture().wallet}),/distinct/);
  for(const bad of ['https://mohafzatypro.com','https://test.up.railway.app/foo','http://test.up.railway.app','https://pilot-api.mohafzatypro.com?secret=yes'])
    assert.throws(()=>readConfig({...fixture(),apiOrigin:bad}),/HTTPS pilot/);
  assert.throws(()=>readConfig({...fixture(),wallet:{...fixture().wallet,private_key:'nope'}}),/configuration/);
});

test('generated web and Android source are separate, restricted to pilot projects and synthetic input',()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'wallet-pilot-build-'));
  const output=path.join(base,'out');
  const releaseIndex=path.resolve(__dirname,'../../site/app/index.html');
  const releaseGradle=path.resolve(__dirname,'../../android/app/build.gradle');
  const before=[fs.readFileSync(releaseIndex,'utf8'),fs.readFileSync(releaseGradle,'utf8')];
  try {
    build(fixture(),output);
    assert.throws(()=>build(fixture(),output),/fresh output/);
    assert.deepEqual([fs.readFileSync(releaseIndex,'utf8'),fs.readFileSync(releaseGradle,'utf8')],before);
    const read=f=>fs.readFileSync(path.join(output,f),'utf8');
    const page=read('web/app/index.html'), gradle=read('android/app/build.gradle');
    const manifest=read('android/app/src/main/AndroidManifest.xml');
    for(const match of page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
    assert.match(page,/نسخة اختبار معزولة/);
    assert.match(page,/test-wallet-19\.firebaseapp\.com/);
    assert.match(page,/test-connect-29\.firebaseapp\.com/);
    assert.match(page,/synthetic-wallet-test\.up\.railway\.app/);
    assert.match(page,/package=com\.mohafzatypro\.app\.pilot\.preview/);
    assert.doesNotMatch(page,/gtag\/js|mohafzaty-41a32\.firebaseapp\.com|mohafzaty-pro\.firebaseapp\.com|wallet-ledger-pro-default-rtdb/);
    assert.equal(fs.readdirSync(path.join(output,'web/app')).some(f=>f.endsWith('.apk')||f==='latest.json'),false);
    assert.match(gradle,/applicationId "com\.mohafzatypro\.app\.pilot"/);
    assert.match(gradle,/variant\.enable = false/);
    assert.doesNotMatch(gradle,/ANDROID_KEYSTORE|https:\/\/mohafzatypro\.com|pages\.dev/);
    assert.doesNotMatch(manifest,/SmsCaptureReceiver|WalletNotificationListener|ShareReceiverActivity|RECEIVE_SMS|READ_SMS|REQUEST_INSTALL_PACKAGES/);
    assert.match(manifest,/android:host="pilot\.mohafzatypro\.com"/);
    const native=read('android/app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java');
    const sample=native.match(/final String sample = "([^"]+)";/)[1];
    const verdict=parseMessage(sample,pack,{sender:'VF-Cash',orgSalt:'synthetic',receivedAt:'2026-12-01T07:00:00Z'});
    assert.equal(verdict.status,'parsed');
    assert.equal(verdict.summary.amountMinor,5000);
    assert.equal(verdict.summary.walletLast4,'2222');
    assert.match(native,/checkUpdate\(boolean force\) \{ \}/);
    assert.equal(JSON.parse(read('android/app/src/main/assets/connect/firebase-config.json')).projectId,'test-connect-29');
  } finally {fs.rmSync(base,{recursive:true,force:true});}
});
