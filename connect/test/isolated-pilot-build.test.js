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
    assert.match(page, /<meta name="wallet-phone-signin" content="off">/);
    assert.ok(fs.existsSync(path.join(output,'web/app/wallet-signin.js')));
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
    const association=await fetch(baseUrl+'/.well-known/assetlinks.json');
    assert.equal(association.status,200);
    assert.equal(association.headers.get('content-type'),'application/json');
    const linked=await association.json();
    assert.deepEqual(linked.map(x=>x.target.package_name),['com.mohafzatypro.app.pilot.preview','com.mohafzatypro.app.pilot.v2.preview','com.mohafzatypro.app.pilot.v3.preview','com.mohafzatypro.app.pilot.v4.preview','com.mohafzatypro.app.pilot.v5.preview']);
    assert.equal(linked[4].target.sha256_cert_fingerprints.length, 1);
    assert.deepEqual(linked[0].relation,['delegate_permission/common.handle_all_urls']);
    assert.match(linked[0].target.sha256_cert_fingerprints[0],/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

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
    assert.match(run('?walletAndroid=pilot-v2'),/package=com\.mohafzatypro\.app\.pilot\.v2\.preview;/);
    assert.match(run('?walletAndroid=pilot-v3'),/package=com\.mohafzatypro\.app\.pilot\.v3\.preview;/);
    const gradle=read('android/app/build.gradle');
    assert.ok(gradle.includes(RAILWAY_PILOT_ORIGIN+'/app/?notificationCapture=manual&walletAndroid=pilot-v2'));
    const manifest=read('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest,/android:host="mohafzaty-windows-production\.up\.railway\.app"/);
    assert.doesNotMatch(manifest,/RECEIVE_SMS|READ_SMS|SmsCaptureReceiver|WalletNotificationListener|ShareReceiverActivity|REQUEST_INSTALL_PACKAGES/);
    const native=read('android/app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java');
    assert.match(native,/o\.put\("pilotSynthetic", true\)/);
    assert.match(native,/walletAndroid=pilot-v2#capture-approval/);
    assert.match(native,/026000000711/);
    assert.match(native,/checkUpdate\(boolean force\) \{ \}/);
  } finally {fs.rmSync(base,{recursive:true,force:true});}
});

test('Pilot 3 has its own package and a distinct synthetic sample; it cannot access real notifications',()=>{
  const { RAILWAY_PILOT_ORIGIN } = require('../server/wallet-session-web');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'wallet-pilot3-'));
  const out=path.join(base,'out');
  try {
    build({...fixture(),apiOrigin:RAILWAY_PILOT_ORIGIN},out,{railwayAndroidV3:true});
    const read=p=>fs.readFileSync(path.join(out,p),'utf8');
    assert.match(read('android/app/build.gradle'),/applicationId "com\.mohafzatypro\.app\.pilot\.v3"/);
    const native=read('android/app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java');
    assert.match(native,/walletAndroid=pilot-v3#inbox/);
    assert.match(native,/026000000731/);
    assert.doesNotMatch(read('android/app/src/main/AndroidManifest.xml'),/RECEIVE_SMS|READ_SMS|WalletNotificationListener|SmsCaptureReceiver/);
  } finally {fs.rmSync(base,{recursive:true,force:true});}
});

test('approval routes on an already-open wallet without waiting for inbox connection', async () => {
  const html=fs.readFileSync(path.resolve(__dirname,'../../site/app/index.html'),'utf8');
  const approval=html.slice(html.indexOf('let captureApprovalReady'),html.indexOf('function transferBaseOptions()'));
  const callbacks={}, shown=[], requests=[];
  let closedTours=0;
  const user={uid:'test-wallet',getIdToken:async()=>'local-test-token'};
  const location={hash:'',pathname:'/app/',search:'?walletAndroid=pilot',protocol:'https:'};
  let answer;
  const confirmResult=new Promise(resolve=>{answer=resolve;});
  const context={URL,location,PROFILE:'main',cloudUser:user,fbAuth:{currentUser:user},navigator:{},
    window:{firebaseSdkReady:Promise.resolve(true),addEventListener:(name,fn)=>{callbacks[name]=fn;}},
    history:{replaceState:()=>{location.hash='';}},
    document:{querySelector:()=>({content:'https://pilot.example.test'})},
    toast:()=>{},askConfirm:(body,options)=>{shown.push([body, options]);return confirmResult;},
    authGate:async()=>{},load:async()=>{},connectBoot:()=>new Promise(()=>{}),goTab:()=>{},
    maybeStartWalletTour:()=>{},renderConnectNotice:()=>{},dismissWalletTour:()=>{closedTours++;},
    fetch:async (url,options)=>{requests.push([url.pathname,options]);return {ok:true};}
  };
  vm.runInNewContext(approval,context);
  await new Promise(resolve=>setImmediate(resolve));
  location.hash='#capture-approval='+ 'a'.repeat(64);
  const first=callbacks.hashchange();
  assert.equal(closedTours,1,'Android approval takes precedence over an open tour');
  assert.equal(shown.length,1);
  assert.equal(shown[0][0], 'تربط موبايل الاستقبال بالدفتر ده؟');
  assert.match(shown[0][1].detail, /لو ما طلبتش الربط، اختار إلغاء/);
  assert.equal(shown[0][1].confirmLabel,'ربط الموبايل');
  assert.equal(location.hash,'');
  assert.equal(requests.length,0,'no request until the owner confirms');
  await callbacks.hashchange();
  assert.equal(shown.length,1);
  answer(true);
  await first;
  assert.equal(requests.length,1);
  assert.equal(requests[0][0],'/api/wallet-capture/main/'+ 'a'.repeat(64));
  assert.equal(requests[0][1].headers.Authorization,'Bearer local-test-token');
});

test('startup with an approval defers confirmation until wallet authentication and setup finish', async () => {
  const html=fs.readFileSync(path.resolve(__dirname,'../../site/app/index.html'),'utf8');
  const approval=html.slice(html.indexOf('let captureApprovalReady'),html.indexOf('function transferBaseOptions()'));
  const location={hash:'#capture-approval='+ 'b'.repeat(64),pathname:'/app/',search:'',protocol:'https:'};
  const visitor={uid:'test-wallet'};
  let ready;
  const loading=new Promise(resolve=>{ready=resolve;});
  let confirmations=0;
  const context={URL,location,PROFILE:'main',cloudUser:visitor,fbAuth:{currentUser:visitor},navigator:{},
    window:{addEventListener:()=>{}},history:{replaceState:()=>{location.hash='';}},
    document:{querySelector:()=>({content:'https://pilot.example.test'})},
    authGate:()=>loading,load:async()=>{},connectBoot:()=>{},goTab:()=>{},toast:()=>{},
    maybeStartWalletTour:()=>{},renderConnectNotice:()=>{},dismissWalletTour:()=>{},
    askConfirm:async()=>{confirmations++;return false;}
  };
  vm.runInNewContext(approval,context);
  assert.equal(confirmations,0);
  assert.ok(location.hash);
  ready();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(confirmations,1);
  assert.equal(location.hash,'');
});

test('Pilot 4 parses new synthetic references as new items and retries preserving the same key', () => {
  const { RAILWAY_PILOT_ORIGIN } = require('../server/wallet-session-web');
  const { summaryKey } = require('../src/key');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'wallet-pilot4-'));
  const out=path.join(base,'out');
  try {
    assert.throws(()=>build(fixture(),out,{railwayAndroidV4:true}),/dedicated Railway pilot origin/);
    build({...fixture(),apiOrigin:RAILWAY_PILOT_ORIGIN},out,{railwayAndroidV4:true});
    const read=p=>fs.readFileSync(path.join(out,p),'utf8');
    const native=read('android/app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java');
    const fake=native.match(/final String sample = "([^"]+)" \+ date \+ "([^"]+)" \+ ref \+ "([^"]+)";/);
    assert.ok(fake);
    assert.match(native,/if \(repeat\) \{[\s\S]*?getString\("last_reference"[\s\S]*?getString\("last_date"/);
    assert.match(native,/putString\("last_reference", ref\).putString\("last_date", date\).commit\(\)/);
    const js=read('android/app/src/main/assets/connect/notification-access.js');
    assert.match(js,/pilotSend\(true\)/);
    assert.match(js,/pilotSend\(false\)/);
    const controls = {};
    const el = id => controls[id] ||= {};
    const calls = [];
    let reference = 0;
    vm.runInNewContext(js.slice(js.indexOf('  function pilotSend('),js.indexOf("  el('sync').onclick")),
      {el, bridge:{sendPilotSample(repeat) { calls.push(repeat); return '028' + (repeat ? reference : ++reference); }},
        load:()=>{},setTimeout:fn=>fn()});
    el('pilotSample').onclick();
    const firstShown = el('pilotSampleStatus').textContent;
    el('pilotRepeat').onclick();
    const repeatedShown = el('pilotSampleStatus').textContent;
    el('pilotSample').onclick();
    const nextShown = el('pilotSampleStatus').textContent;
    assert.deepEqual(calls,[false,true,false]);
    assert.match(firstShown,/0281$/);
    assert.match(repeatedShown,/0281$/);
    assert.match(nextShown,/0282$/);
    assert.match(read('android/app/build.gradle'),/applicationId "com\.mohafzatypro\.app\.pilot\.v4"/);
    assert.doesNotMatch(read('android/app/src/main/AndroidManifest.xml'),/RECEIVE_SMS|READ_SMS|WalletNotificationListener|SmsCaptureReceiver/);
    const sandbox={window:{}};
    vm.runInNewContext(read('android/app/src/main/assets/connect/parse-bundle.js'),sandbox);
    const parse=ref=>sandbox.window.WalletParse.parse(fake[1]+'10:15 04-12-26'+fake[2]+ref+fake[3],{
      senderId:'VF-Cash', receivedAt:'2026-12-04T10:15:45+02:00',orgSalt:'test-pilot'});
    const a=parse('028111111111'), b=parse('028111111112'), repeated=parse('028111111111');
    for(const r of [a,b,repeated]) {
      assert.equal(r.status,'parsed');
      assert.equal(r.summary.kind,'receive');
      assert.equal(r.summary.direction,'in');
      assert.equal(r.summary.walletLast4,'2222');
      assert.ok(r.summary.refHash);
    }
    assert.notEqual(a.summary.refHash,b.summary.refHash);
    assert.equal(a.summary.refHash,repeated.summary.refHash);
    const key=r=>summaryKey(r.summary,'test-pilot');
    assert.notEqual(key(a),key(b));
    assert.equal(key(a),key(repeated));
  } finally {fs.rmSync(base,{recursive:true,force:true});}
});
