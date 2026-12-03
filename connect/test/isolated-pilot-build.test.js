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

test('Railway serves the web-only pilot and no APK, config or repository files', async () => {
  const { createServer } = require('node:http');
  const { once } = require('node:events');
  const { RAILWAY_PILOT_ORIGIN, createPilotWeb } = require('../server/wallet-session-web');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'wallet-hosted-pilot-'));
  const out=path.join(base,'out');
  let server;
  try {
    assert.throws(()=>build(fixture(),out,{webOnly:true}),/dedicated Railway pilot origin/);
    build({...fixture(),apiOrigin:RAILWAY_PILOT_ORIGIN},out,{webOnly:true});
    assert.equal(fs.existsSync(path.join(out,'android')),false);
    const serve=createPilotWeb(path.join(out,'web/app'));
    server=createServer((req,res)=>{ if(!serve(req,res)){ res.writeHead(404); res.end(); } }).listen(0,'127.0.0.1');
    await once(server,'listening');
    const baseUrl='http://127.0.0.1:'+server.address().port;
    const redirect=await fetch(baseUrl+'/',{redirect:'manual'});
    assert.equal(redirect.status,302);
    assert.equal(redirect.headers.get('location'),'/app/');
    const response=await fetch(baseUrl+'/app/?test=1');
    assert.equal(response.status,200);
    assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow');
    const html=await response.text();
    assert.ok(html.includes("location.origin !== '"+RAILWAY_PILOT_ORIGIN+"'"));
    assert.match(html,/نسخة اختبار معزولة/);
    assert.doesNotMatch(html,/mohafzaty-41a32\.firebaseapp\.com|mohafzaty-pro\.firebaseapp\.com|gtag\/js/);
    assert.equal((await fetch(baseUrl+'/app/connect-ledger.js',{method:'HEAD'})).status,200);
    for(const f of ['latest.json','mohafzaty-pro-1.5.4.apk','%2e%2e%2fconnect%2fconfig','railway-pilot-public.json']) {
      assert.equal((await fetch(baseUrl+'/app/'+f)).status,404);
    }
    assert.equal((await fetch(baseUrl+'/app/',{method:'POST'})).status,404);
  } finally {
    if(server?.listening) {server.close();await once(server,'close');}
    fs.rmSync(base,{recursive:true,force:true});
  }
});

test('Railway pilot APK opens the test origin and activates only synthetic reception', () => {
  const { RAILWAY_PILOT_ORIGIN } = require('../server/wallet-session-web');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'wallet-railway-android-'));
  const out=path.join(base,'out');
  try {
    assert.throws(()=>build(fixture(),out,{railwayAndroid:true}),/dedicated Railway pilot origin/);
    build({...fixture(),apiOrigin:RAILWAY_PILOT_ORIGIN},out,{railwayAndroid:true});
    const read=p=>fs.readFileSync(path.join(out,p),'utf8');
    const web=read('web/app/index.html');
    const checks=web.slice(web.indexOf('var CAPTURE_SETUP_LINK ='),web.indexOf('function viewConnectLink()'));
    const run=(search)=>vm.runInNewContext(checks+'\nviewCaptureSetupCard()',{
      URLSearchParams,location:{search},document:{referrer:''},
      sessionStorage:{getItem:()=>null,setItem:()=>{}}
    });
    assert.equal(run(''),'');
    assert.equal(run('?walletAndroid=official'),'');
    assert.match(run('?walletAndroid=pilot'),/package=com\.mohafzatypro\.app\.pilot\.preview;/);
    const gradle=read('android/app/build.gradle');
    assert.ok(gradle.includes(RAILWAY_PILOT_ORIGIN+'/app/?notificationCapture=manual&walletAndroid=pilot'));
    const manifest=read('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest,/android:host="mohafzaty-windows-production\.up\.railway\.app"/);
    assert.doesNotMatch(manifest,/RECEIVE_SMS|READ_SMS|SmsCaptureReceiver|WalletNotificationListener|ShareReceiverActivity|REQUEST_INSTALL_PACKAGES/);
    const native=read('android/app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java');
    assert.match(native,/o\.put\("pilotSynthetic", true\)/);
    assert.match(native,/walletAndroid=pilot#capture-approval/);
    assert.match(native,/026000000711/);
    assert.match(native,/checkUpdate\(boolean force\) \{ \}/);
  } finally {fs.rmSync(base,{recursive:true,force:true});}
});
