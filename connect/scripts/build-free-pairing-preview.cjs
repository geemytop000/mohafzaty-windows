'use strict';

const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..'), out=path.resolve(process.argv[2]);
const host='pairing-free-test.mohafzaty-pro.pages.dev', origin='https://'+host;
const fixture=require('../config/free-pairing-preview-public.json');
const pkg='com.mohafzatypro.app.walletqrtest';
if (fixture.wallet.projectId!=='mohafzaty-wallet-test' || fixture.connect.projectId!=='mohafzaty-connect-test' ||
    fixture.wallet.authDomain!=='mohafzaty-wallet-test.firebaseapp.com' ||
    fixture.connect.authDomain!=='mohafzaty-connect-test.firebaseapp.com' ||
    !/^AIza[A-Za-z0-9_-]{30,60}$/.test(fixture.wallet.apiKey) || !/^AIza[A-Za-z0-9_-]{30,60}$/.test(fixture.connect.apiKey)) {
  throw Error('Only the pinned synthetic Firebase projects are allowed');
}
if (out===root || out.startsWith(root+path.sep) || fs.existsSync(out)) throw Error('Choose a new build directory outside the repository.');
const assets=['index.html','connect-bell-view.js','connect-ledger.js','connect-qrcode.js','demo.html',
  'favicon.svg','icon-192.png','icon-512.png','icon-maskable-512.png','manifest.webmanifest',
  'wallet-provider-brands.js','wallet-reconcile.js','wallet-shell.css'];
const java='android/app/src/main/java/com/mohafzatypro/app/';
const native='android/app/src/main/assets/connect/';
function one(s,re,value) {
  const n=typeof re==='string'?s.split(re).length-1:[...s.matchAll(new RegExp(re.source,re.flags.includes('g')?re.flags:re.flags+'g'))].length;
  if(n!==1) throw Error('Missing or ambiguous sandbox marker: '+re);
  return s.replace(re,()=>value);
}
function edit(f, fn) { const p=path.join(out,f);fs.writeFileSync(p,fn(fs.readFileSync(p,'utf8'))); }
try {
  fs.mkdirSync(path.join(out,'web/app'),{recursive:true});
  fs.mkdirSync(path.join(out,'web/capture-link'),{recursive:true});
  fs.mkdirSync(path.join(out,'web/.well-known'),{recursive:true});
  for(const f of assets) fs.copyFileSync(path.join(root,'site/app',f),path.join(out,'web/app',f));
  fs.copyFileSync(path.join(root,'site/capture-link/index.html'),path.join(out,'web/capture-link/index.html'));
  fs.writeFileSync(path.join(out,'web/robots.txt'),'User-agent: *\nDisallow: /\n');
  fs.writeFileSync(path.join(out,'web/_headers'),'/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n  Cache-Control: no-store\n');
  fs.writeFileSync(path.join(out,'web/index.html'),'<!doctype html><meta charset="utf-8"><a href="/app/">تجربة الربط المجاني</a>');
  edit('web/app/index.html',s=>{
    s=one(s,'window.firebaseSdkReady = (function () {',
      'window.firebaseSdkReady = (function () { if (location.origin !== '+JSON.stringify(origin)+') return Promise.resolve(false);');
    s=one(s, '<title>محفظتي برو</title>','<title>محفظتي | الربط المجاني · اختبار</title><meta name="wallet-qr-only" content="on"><meta name="robots" content="noindex,nofollow">');
    s=one(s, /<!-- Google tag \(gtag\.js\):[\s\S]*?<\/script>/,'');
    s=one(s, '<body style="margin:0;">','<body style="margin:0;"><div style="background:#fff1b3;padding:10px;text-align:center">تجربة الربط المجاني · استخدم حساب وبيانات الاختبار فقط</div>');
    s=one(s,/var FB_CONFIG = \{[\s\S]*?\n\};/,'var FB_CONFIG = '+JSON.stringify(fixture.wallet)+';');
    s=one(s,/const CONNECT_CFG = \{[^\n]+\};/,'const CONNECT_CFG = '+JSON.stringify(fixture.connect)+';');
    s=one(s,/const DEFAULT_CLOUD_HUB = '[^']+';/,"const DEFAULT_CLOUD_HUB = '';");
    s=one(s,/function getSyncCfg\(\) \{[^\n]+\}/,"function getSyncCfg() { return cloudUser ? {cloud:true,uid:cloudUser.uid} : null; }");
    s=one(s,"'https://mohafzatypro.com/capture-link/#'","'"+origin+"/capture-link/#'");
    s=one(s,"navigator.serviceWorker.register('sw.js').catch(function () {});","Promise.resolve();");
    // The isolated preview is tested only with the dedicated Email/Password fixture.
    const link="'intent://setup#Intent;scheme=wallet-qr-test-setup;package="+pkg+
      ".preview;component="+pkg+".preview/com.mohafzatypro.app.NotificationAccessActivity;end'";
    s=one(s,/var CAPTURE_SETUP_LINK = '[^']+';/,'var CAPTURE_SETUP_LINK = '+link+';');
    s=one(s,/var CAPTURE_PREVIEW_LINK = '[^']+';/,'var CAPTURE_PREVIEW_LINK = '+link+';');
    s=one(s,"q('#auGoogle').onclick =","q('#auGoogle').hidden = true; q('#auGoogle').onclick =");
    return s.replaceAll('https://mohafzatypro.com',origin).replaceAll('https://mohafzaty-pro.web.app',origin);
  });
  edit('web/app/manifest.webmanifest',s=>JSON.stringify({...JSON.parse(s),name:'اختبار الربط المجاني',short_name:'ربط تجريبي'},null,2)+'\n');
  fs.cpSync(path.join(root,'android'),path.join(out,'android'),{recursive:true,filter:f=>!['build','.gradle','local.properties'].includes(path.basename(f))});
  edit('android/app/build.gradle',s=>{
    s=one(s,'applicationId "com.mohafzatypro.app"','applicationId "'+pkg+'"');
    s=one(s,'resValue "string", "app_name", "محفظتي برو"','resValue "string", "app_name", "محفظتي · الربط المجاني (اختبار)"');
    s=one(s,'(System.getenv("WALLET_QR_DIRECT") == "true").toString()','"true"');
    s=one(s,/    signingConfigs \{[\s\S]*?(?=    buildTypes \{)/,'');
    s=one(s,/            signingConfig signingConfigs\.release\r?\n/,'');
    return s.replaceAll('https://mohafzatypro.com',origin)
      .replaceAll('https://codex-transfer-notification.mohafzaty-pro.pages.dev',origin)+
      '\nandroidComponents { beforeVariants(selector().withBuildType("release")) { it.enable = false } }\n';
  });
  edit('android/app/src/main/AndroidManifest.xml',s=>{
    for(const p of ['RECEIVE_SMS','READ_SMS','READ_PHONE_NUMBERS','READ_PHONE_STATE','POST_NOTIFICATIONS','REQUEST_INSTALL_PACKAGES']){
      s=s.replace(new RegExp('    <uses-permission android:name="android.permission.'+p+'"[^>]* />\\r?\\n','g'),'');
    }
    for(const [tag,name] of [['activity','ShareReceiverActivity'],['receiver','SmsCaptureReceiver'],['service','WalletNotificationListener']]){
      s=one(s,new RegExp('        <'+tag+'\\s+android:name="\\.'+name+'"[\\s\\S]*?</'+tag+'>\\r?\\n'),'');
    }
    const launcher=/            <intent-filter>\s*<action android:name="android.intent.action.MAIN" \/>\s*<category android:name="android.intent.category.LAUNCHER" \/>\s*<\/intent-filter>/;
    s=one(s,launcher,'');
    s=one(s,'android:label="@string/connect_capture_label">','android:label="@string/app_name">\n'+
      '            <intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter>');
    return s.replaceAll('android:host="mohafzatypro.com"','android:host="'+host+'"').replaceAll('android:scheme="mohafzatypro-capture"','android:scheme="wallet-qr-test-setup"');
  });
  for(const [f,c] of [['wallet-qr-firebase.json',fixture.wallet],['firebase-config.json',fixture.connect]]){
    fs.writeFileSync(path.join(out,native,f),JSON.stringify({projectId:c.projectId,appId:c.appId,apiKey:c.apiKey})+'\n');
  }
  edit('android/app/src/main/res/values/strings.xml',s=>s.replaceAll('mohafzatypro.com',host).replaceAll('mohafzaty-pro.web.app',host));
  edit(java+'NotificationAccessActivity.java',s=>{
    s=one(s,'!"mohafzatypro.com".equals(link.getHost())','!"'+host+'".equals(link.getHost())');
    s=one(s,'o.put("granted",','o.put("pilotSynthetic", true);\n                o.put("granted",');
    s=one(s,'if (q == null) { pairError = "bad_code"; reload(); return; }',
      'if (q == null || !java.util.Objects.equals(q[2], FirebaseConfig.projectId(this,true))) { pairError = "bad_code"; reload(); return; }');
    s=one(s,/@JavascriptInterface public void checkUpdate\(boolean force\) \{[\s\S]*?(?=        \/\*\* Downloads the published build)/,
      '@JavascriptInterface public void checkUpdate(boolean force) { }\n\n');
    s=one(s,'UpdateInstaller.start(NotificationAccessActivity.this);','/* Updates disabled in preview. */');
    s=one(s,'return UpdateInstaller.launch(NotificationAccessActivity.this);','return false;');
    return one(s,'        @JavascriptInterface public void syncNow()',`        @JavascriptInterface public String sendPilotSample() {
            Context context = NotificationAccessActivity.this;
            if (!CaptureState.walletQr(context) || !"paired".equals(CaptureState.pairState(context))) return "";
            final String bound = CaptureState.binding(context), sender = "VF-Cash";
            final String ref = "028" + (100000000 + new java.security.SecureRandom().nextInt(900000000));
            java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("HH:mm dd-MM-yy", java.util.Locale.US);
            f.setTimeZone(java.util.TimeZone.getTimeZone("Africa/Cairo"));
            String sample = "تم استلام مبلغ 50 جنيه من رقم 01000000001 المسجل بإسم Test Person على رقم محفظتك 01000002222. رصيدك الحالي: 150 جنيه تاريخ العملية: " + f.format(new java.util.Date()) + " رقم العملية: " + ref + " تابع كل مصروفاتك من تاريخ المعاملات على أبليكشن أنا فودافون http://vf.eg/ vfcash";
            ParseBridge.get().parse(context, sample, "", sender, json -> CaptureSink.handle(context, bound, json, sender, "2222"));
            return ref;
        }

        @JavascriptInterface public void syncNow()`.replace('Context context','android.content.Context context'));
  });
  edit(java+'ConnectClient.java',s=>one(s,'!"com.mohafzatypro.app".equals(c.getPackageName())','!"'+pkg+'.preview".equals(c.getPackageName())'));
  edit(native+'notification-access.html',s=>one(s,'<!-- PILOT_SAMPLE -->',`<style>#updcard,#notification-reader,#extra-permissions{display:none!important}</style>
<section class="card"><b>تجربة الربط المجاني</b><p>العينات وهمية. النسخة دي مابتقرأش رسايل ولا إشعارات.</p></section>
<section class="card" id="pilot-sample-section" hidden><h2>إرسال عينة للتجربة</h2><button type="button" class="btn primary" id="pilotSample">إرسال عينة اختبار</button><p id="pilotSampleStatus" role="status"></p></section>`));
  edit(native+'notification-access.js',s=>one(s,"  el('sync').onclick = function ()",`  el('pilotSample').onclick = function () {
    var ref = bridge && bridge.sendPilotSample();
    el('pilotSampleStatus').textContent = ref ? 'بدأ إرسال العينة. المرجع: ' + ref : 'اربط الموبايل بحساب الاختبار الأول.';
    setTimeout(load,1500);
  };
  el('sync').onclick = function ()`));
  const icon=path.join(out,'android/app/src/main/res/mipmap-nodpi/ic_launcher.png');
  fs.mkdirSync(path.dirname(icon),{recursive:true});
  fs.writeFileSync(icon,Buffer.from(fs.readFileSync(path.join(out,'android/assets/mohafzatypro-icon-192.png.base64'),'ascii'),'base64'));
  console.log('Prepared preview-only website and Android source; not deployed.');
} catch(e) { fs.rmSync(out,{recursive:true,force:true}); throw e; }
