'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname,'../..');
const HOST = 'pilot.mohafzatypro.com';
const ORIGIN = 'https://' + HOST;
const { RAILWAY_PILOT_ORIGIN } = require('../server/wallet-session-web');
const PACKAGE = 'com.mohafzatypro.app.pilot.preview';
const APK_V2_PACKAGE = 'com.mohafzatypro.app.pilot.v2.preview';
const APK_V3_PACKAGE = 'com.mohafzatypro.app.pilot.v3.preview';
const APK_V4_PACKAGE = 'com.mohafzatypro.app.pilot.v4.preview';
const APK_V5_PACKAGE = 'com.mohafzatypro.app.pilot.v5.preview';
const SCHEME = 'mohafzatypro-pilot-capture';
const PROD = new Set(['mohafzaty-41a32','mohafzaty-pro']);
const APP_FILES = ['index.html','demo.html','wallet-signin.js','wallet-provider-brands.js','connect-bell-view.js','connect-ledger.js','connect-qrcode.js','wallet-reconcile.js','favicon.svg',
  'icon-192.png','icon-512.png','icon-maskable-512.png','manifest.webmanifest','sw.js','wallet-shell.css'];
const JAVA = 'app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java';

function readConfig(raw) {
  if (!raw || Object.keys(raw).some(k => !['wallet','connect','apiOrigin'].includes(k))) throw Error('Expected public client configuration only');
  function project(o) {
    if (!o || typeof o !== 'object') throw Error('Missing Firebase web app configuration');
    const {projectId,apiKey,appId,authDomain,storageBucket,messagingSenderId}=o;
    if (Object.keys(o).some(k => !['projectId','apiKey','appId','authDomain','storageBucket','messagingSenderId','measurementId'].includes(k)) ||
        typeof projectId !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || PROD.has(projectId) ||
        typeof apiKey !== 'string' || !/^AIza[A-Za-z0-9_-]{30,60}$/.test(apiKey) ||
        typeof appId !== 'string' || !/^1:[0-9]+:web:[a-f0-9]+$/.test(appId) ||
        authDomain !== projectId+'.firebaseapp.com' ||
        (storageBucket!==undefined && ![projectId+'.appspot.com',projectId+'.firebasestorage.app'].includes(storageBucket)) ||
        (messagingSenderId!==undefined && messagingSenderId!==appId.split(':')[1])) throw Error('Invalid or production Firebase web app configuration');
    return {projectId,apiKey,appId,authDomain,...(storageBucket?{storageBucket}:{}),...(messagingSenderId?{messagingSenderId}:{})};
  }
  const wallet=project(raw.wallet), connect=project(raw.connect);
  if (wallet.projectId===connect.projectId || wallet.apiKey===connect.apiKey || wallet.appId===connect.appId)
    throw Error('Pilot Firebase projects must be distinct');
  if (typeof raw.apiOrigin!=='string' || !/^https:\/\/(?:pilot-api\.mohafzatypro\.com|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.up\.railway\.app)$/.test(raw.apiOrigin))
    throw Error('Expected dedicated HTTPS pilot service origin, without path or query');
  return {wallet,connect,apiOrigin:raw.apiOrigin};
}

function one(s, marker, replacement) {
  const m = typeof marker === 'string' ? s.split(marker).length - 1 : [...s.matchAll(new RegExp(marker.source,marker.flags.includes('g')?marker.flags:marker.flags+'g'))].length;
  if(m!==1) throw Error('Pilot source marker is missing or ambiguous: '+marker);
  return s.replace(marker,()=>replacement);
}
function edit(file,fn) {fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8')));}
function build(raw,out,{webOnly=false,railwayAndroid=false,railwayAndroidV3=false,railwayAndroidV4=false,railwayAndroidV5=false}={}) {
  const freshSample = railwayAndroidV4 || railwayAndroidV5;
  const c=readConfig(raw);
  if ((webOnly || railwayAndroid || railwayAndroidV3 || freshSample) && c.apiOrigin !== RAILWAY_PILOT_ORIGIN) throw Error('Expected the dedicated Railway pilot origin');
  const webOrigin = (webOnly || railwayAndroid || railwayAndroidV3 || freshSample) ? RAILWAY_PILOT_ORIGIN : ORIGIN;
  const webHost = new URL(webOrigin).hostname;
  const target=path.join(fs.realpathSync(path.dirname(path.resolve(out))),path.basename(path.resolve(out)));
  if (target===ROOT || target.startsWith(ROOT+path.sep) || fs.existsSync(target)) throw Error('Use a fresh output directory outside the repository');
  const dest=fs.mkdtempSync(path.join(path.dirname(target),'.connect-pilot-'));
  try {
    const app=path.join(dest,'web/app');
    fs.mkdirSync(app,{recursive:true});
    for(const file of APP_FILES) fs.copyFileSync(path.join(ROOT,'site/app',file),path.join(app,file));
    edit(path.join(app,'index.html'),s=>{
      s=one(s,'<meta name="wallet-inbox-endpoint" content="">','<meta name="wallet-inbox-endpoint" content="'+c.apiOrigin+'">');
      // Test hosting must not send billable SMS until the owner enables the provider and spending.
      s=one(s,'<meta name="wallet-phone-signin" content="on">','<meta name="wallet-phone-signin" content="off">');
      s=one(s, /<!-- Google tag \(gtag\.js\):[\s\S]*?<\/script>/, '');
      s=one(s,'<title>محفظتي برو</title>','<title>محفظتي برو | تجربة معزولة</title>');
      s=one(s,'<body style="margin:0;">','<body style="margin:0;"><div id="pilot-banner" role="status" style="padding:10px;text-align:center;background:#fff2bd;color:#251700">نسخة اختبار معزولة · استخدم بيانات تجريبية فقط</div>');
      s=one(s,/var FB_CONFIG = \{[\s\S]*?\n\};/,'var FB_CONFIG = '+JSON.stringify(c.wallet)+';');
      s=one(s,/const CONNECT_CFG = \{[^\n]+\};/,'const CONNECT_CFG = '+JSON.stringify(c.connect)+';');
      s=one(s,/const DEFAULT_CLOUD_HUB = '[^']+';/,"const DEFAULT_CLOUD_HUB = '';");
      s=one(s,/function getSyncCfg\(\) \{[^\n]+\}/,"function getSyncCfg() { return cloudUser ? { cloud:true, uid:cloudUser.uid } : null; }");
      const captureLink = pkg => "'intent://setup#Intent;scheme="+SCHEME+";package="+pkg+";component="+pkg+"/com.mohafzatypro.app.NotificationAccessActivity;end'";
      const pilotLink = captureLink(PACKAGE);
      s=one(s,"const link = variant === 'preview' ? CAPTURE_PREVIEW_LINK : CAPTURE_SETUP_LINK;",
        "const link = variant === 'pilot-v5' ? "+captureLink(APK_V5_PACKAGE)+" : variant === 'pilot-v4' ? "+captureLink(APK_V4_PACKAGE)+" : variant === 'pilot-v3' ? "+captureLink(APK_V3_PACKAGE)+" : variant === 'pilot-v2' ? "+captureLink(APK_V2_PACKAGE)+" : CAPTURE_PREVIEW_LINK;");
      s=one(s,/var CAPTURE_SETUP_LINK = '[^']+';/,'var CAPTURE_SETUP_LINK = '+pilotLink+';');
      s=one(s,/var CAPTURE_PREVIEW_LINK = '[^']+';/,'var CAPTURE_PREVIEW_LINK = '+pilotLink+';');
      s=one(s,/function appShellVariant\(\) \{[\s\S]*?\n\}(?=\nfunction inAppShell)/,`function appShellVariant() {
  const marker = new URLSearchParams(location.search).get('walletAndroid');
  const fromPilot = /^android-app:\\/\\/com\\.mohafzatypro\\.app\\.pilot(\\.v[2345])?\\.preview(?:\\/|$)/.exec(document.referrer || '');
  const current = fromPilot ? (fromPilot[1] ? 'pilot-' + fromPilot[1].slice(1) : 'preview')
    : ['pilot-v2','pilot-v3','pilot-v4','pilot-v5'].includes(marker) ? marker : marker === 'pilot' ? 'preview' : '';
  try {
    if (current) sessionStorage.setItem('wl:pilot-android-shell', current);
    const saved = sessionStorage.getItem('wl:pilot-android-shell');
    return ['preview','pilot-v2','pilot-v3','pilot-v4','pilot-v5'].includes(saved) ? saved : current;
  } catch (e) { return current; }
}`);
      s=one(s,'window.firebaseSdkReady = (function () {', "window.firebaseSdkReady = (function () { if (location.origin !== '"+webOrigin+"') return Promise.resolve(false);");
      s=one(s,'async function connectBoot() {', "async function connectBoot() { if (location.origin !== '"+webOrigin+"') return;");
      s=one(s,'if (!window.firebase) return false;', "if (location.origin !== '"+webOrigin+"' || !window.firebase) return false;");
      return s;
    });
    edit(path.join(app,'sw.js'),s=>one(s,/const V = '[^']+';/,"const V = 'wl-isolated-pilot-v23';"));
    edit(path.join(app,'manifest.webmanifest'),s=>JSON.stringify({...JSON.parse(s),name:'محفظتي برو | تجربة معزولة',short_name:'محفظتي تجربة'},null,2)+'\n');
    fs.writeFileSync(path.join(dest,'web/_headers'),'/app/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n');
    if (webOnly) { fs.renameSync(dest,target); return; }
    const android=path.join(dest,'android');
    const marker = railwayAndroidV5 ? 'pilot-v5' : railwayAndroidV4 ? 'pilot-v4' : railwayAndroidV3 ? 'pilot-v3' : railwayAndroid ? 'pilot-v2' : 'pilot';
    const sampleRef = railwayAndroidV3 ? '026000000731' : '026000000711';
    fs.cpSync(path.join(ROOT,'android'),android,{recursive:true,filter:file=>!['build','.gradle','local.properties'].includes(path.basename(file))});
    edit(path.join(android,'app/build.gradle'),s=>{
      s=one(s,'applicationId "com.mohafzatypro.app"','applicationId "'+(railwayAndroidV5 ? 'com.mohafzatypro.app.pilot.v5' : railwayAndroidV4 ? 'com.mohafzatypro.app.pilot.v4' : railwayAndroidV3 ? 'com.mohafzatypro.app.pilot.v3' : railwayAndroid ? 'com.mohafzatypro.app.pilot.v2' : 'com.mohafzatypro.app.pilot')+'"');
      s=one(s,/def captureOrigin = System.getenv\("WALLET_CAPTURE_API_ORIGIN"\) \?: ""/,'def captureOrigin = "'+c.apiOrigin+'"');
      s=s.replaceAll('https://mohafzatypro.com',webOrigin).replaceAll('https://codex-transfer-notification.mohafzaty-pro.pages.dev',webOrigin)
        .replaceAll('walletAndroid=official','walletAndroid='+marker).replaceAll('walletAndroid=preview','walletAndroid='+marker);
      s=one(s,'resValue "string", "app_name", "محفظتي برو"','resValue "string", "app_name", "محفظتي برو · تجربة'+(railwayAndroidV5?' ٥':railwayAndroidV4?' ٤':railwayAndroidV3?' ٣':railwayAndroid?' ٢':'')+'"');
      s=one(s,/    signingConfigs \{[\s\S]*?(?=    buildTypes \{)/,'');
      s=one(s,/            signingConfig signingConfigs\.release\r?\n/,'');
      return s+'\nandroidComponents {\n    beforeVariants(selector().withBuildType("release")) { variant -> variant.enable = false }\n}\n';
    });
    edit(path.join(android,'app/src/main/AndroidManifest.xml'),s=>{
      for(const p of ['RECEIVE_SMS','READ_SMS','READ_PHONE_NUMBERS','READ_PHONE_STATE','REQUEST_INSTALL_PACKAGES'])
        s=one(s,new RegExp('    <uses-permission android:name="android.permission.'+p+'"[^>]* />\\r?\\n'),'');
      s=one(s,/        <receiver\s+android:name="\.SmsCaptureReceiver"[\s\S]*?<\/receiver>\r?\n/,'');
      s=one(s,/        <service\s+android:name="\.WalletNotificationListener"[\s\S]*?<\/service>\r?\n/,'');
      s=one(s,/        <activity\s+android:name="\.ShareReceiverActivity"[\s\S]*?<\/activity>\r?\n/,'');
      return s.replaceAll('android:host="mohafzatypro.com"','android:host="'+webHost+'"')
        .replaceAll('android:scheme="mohafzatypro-capture"','android:scheme="'+SCHEME+'"');
    });
    fs.writeFileSync(path.join(android,'app/src/main/assets/connect/firebase-config.json'),JSON.stringify(c.connect,null,2)+'\n');
    edit(path.join(android,'app/src/main/res/values/strings.xml'),s=>s.replaceAll('mohafzatypro.com',webHost).replaceAll('mohafzaty-pro.web.app',webHost));
    edit(path.join(android,JAVA),s=>{
      s=one(s,'static final String WEB_INBOX_URL = "https://mohafzaty-pro.web.app/";','static final String WEB_INBOX_URL = BuildConfig.WEB_BASE_URL + "/app/";');
      s=one(s,'o.put("granted",', 'o.put("pilotSynthetic", true);\n                o.put("granted",');
      s=one(s,'"/app/#inbox"', '"/app/?walletAndroid='+marker+'#inbox"');
      s=one(s,'"/app/#capture-approval="', '"/app/?walletAndroid='+marker+'#capture-approval="');
      s=one(s,'@JavascriptInterface public void syncNow()',freshSample ? `@JavascriptInterface public String sendPilotSample(boolean repeat) {
            if (!CaptureState.configured(NotificationAccessActivity.this)) return "";
            final String binding = CaptureState.binding(NotificationAccessActivity.this);
            final String sender = "VF-Cash";
            final android.content.SharedPreferences samples = getSharedPreferences("synthetic-notice-samples", MODE_PRIVATE);
            final String ref;
            final String date;
            if (repeat) {
                ref = samples.getString("last_reference", "");
                date = samples.getString("last_date", "");
                if (ref.isEmpty() || date.isEmpty()) return "";
            } else {
                String candidate;
                final java.security.SecureRandom rng = new java.security.SecureRandom();
                do {
                    candidate = "028" + (100000000 + rng.nextInt(900000000));
                } while (candidate.equals(samples.getString("last_reference", "")));
                ref = candidate;
                java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("HH:mm dd-MM-yy", java.util.Locale.US);
                format.setTimeZone(java.util.TimeZone.getTimeZone("Africa/Cairo"));
                date = format.format(new java.util.Date());
                if (!samples.edit().putString("last_reference", ref).putString("last_date", date).commit()) return "";
            }
            final String sample = "تم استلام مبلغ 50 جنيه من رقم 01000000001 المسجل بإسم Test Person على رقم محفظتك 01000002222. رصيدك الحالي: 150 جنيه تاريخ العملية: " + date + " رقم العملية: " + ref + " تابع كل مصروفاتك من تاريخ المعاملات على أبليكشن أنا فودافون http://vf.eg/ vfcash";
            ParseBridge.get().parse(NotificationAccessActivity.this, sample, "", sender,
                    json -> CaptureSink.handle(NotificationAccessActivity.this, binding, json, sender, "2222"));
            return ref;
        }

        @JavascriptInterface public void syncNow()` : `@JavascriptInterface public boolean sendPilotSample() {
            if (!CaptureState.configured(NotificationAccessActivity.this)) return false;
            final String binding = CaptureState.binding(NotificationAccessActivity.this);
            final String sender = "VF-Cash";
            final String sample = "تم استلام مبلغ 50 جنيه من رقم 01000000001 المسجل بإسم Test Person على رقم محفظتك 01000002222. رصيدك الحالي: 150 جنيه تاريخ العملية: 08:36 01-12-26 رقم العملية: ${sampleRef} تابع كل مصروفاتك من تاريخ المعاملات على أبليكشن أنا فودافون http://vf.eg/ vfcash";
            ParseBridge.get().parse(NotificationAccessActivity.this, sample, "", sender,
                    json -> CaptureSink.handle(NotificationAccessActivity.this, binding, json, sender, "2222"));
            return true;
        }

        @JavascriptInterface public void syncNow()`);
      s=one(s,/        @JavascriptInterface public void checkUpdate\(boolean force\) \{[\s\S]*?(?=        \/\*\* Downloads the published build)/,
        '        @JavascriptInterface public void checkUpdate(boolean force) { }\n\n');
      s=one(s,'UpdateInstaller.start(NotificationAccessActivity.this);','/* Updates disabled in the pilot. */');
      s=one(s,'return UpdateInstaller.launch(NotificationAccessActivity.this);','return false;');
      return s;
    });
    if (freshSample) {
      edit(path.join(android,'app/src/main/assets/connect/notification-access.html'),s=>
        one(s,'<!-- PILOT_SAMPLE -->',`<style>#smsgrant,#simsetup,#updcard,#paircard details {display:none!important}</style>
<section class="card reception-sample" id="pilot-sample-section" hidden>
  <h2>جرّب بعينة</h2>
  <p class="muted">استخدم خط التجربة اللي آخره ٢٢٢٢.</p>
  <div class="actions">
    <button type="button" class="btn primary" id="pilotSample">إرسال عينة جديدة</button>
    <button type="button" class="btn ghost" id="pilotRepeat" title="نفس رقم العملية لاختبار منع التكرار">إعادة آخر عينة</button>
  </div>
  <p id="pilotSampleStatus" class="hint" role="status"></p>
</section>`));
      edit(path.join(android,'app/src/main/assets/connect/notification-access.js'),s=>one(s,"  el('sync').onclick = function ()",`  function pilotSend(repeat) {
    const primary = el('pilotSample'), retry = el('pilotRepeat');
    primary.disabled = retry.disabled = true;
    try {
      const ref = bridge && bridge.sendPilotSample(repeat);
      el('pilotSampleStatus').textContent = ref
        ? (repeat ? 'بدأت إعادة العينة بنفس المرجع: ' : 'بدأ إرسال عينة جديدة. المرجع: ') + ref
        : (repeat ? 'مفيش عينة سابقة قابلة للإعادة. اتأكد من الربط وابعت عينة جديدة.' : 'اربط الموبايل بحساب التجربة الأول.');
    } catch (ex) {
      el('pilotSampleStatus').textContent = 'العينة ما اتبعتتش. جرّب تاني.';
    } finally {
      setTimeout(function () { primary.disabled = retry.disabled = false; load(); }, 1500);
    }
  }
  el('pilotSample').onclick = function () { pilotSend(false); };
  el('pilotRepeat').onclick = function () { pilotSend(true); };
  el('sync').onclick = function ()`));
    } else {
      edit(path.join(android,'app/src/main/assets/connect/notification-access.html'),s=>
        one(s,'<!-- PILOT_SAMPLE -->',`<style>#smsgrant,#simsetup,#updcard,#paircard details {display:none!important}</style>
<section class="card reception-sample" id="pilot-sample-section" hidden>
  <h2>جرّب بعينة</h2>
  <p class="muted">استخدم خط التجربة اللي آخره ٢٢٢٢.</p>
  <div class="actions"><button type="button" class="btn primary" id="pilotSample">إرسال عينة اختبار</button></div>
  <p id="pilotSampleStatus" class="hint" role="status"></p>
</section>`));
      edit(path.join(android,'app/src/main/assets/connect/notification-access.js'),s=>one(s,"  el('sync').onclick = function ()",`  el('pilotSample').onclick = function () {
      el('pilotSampleStatus').textContent = bridge && bridge.sendPilotSample()
        ? 'بدأت معالجة العينة. راجع حالة المزامنة ثم صندوق الوارد.'
        : 'اربط الموبايل بحساب التجربة الأول.';
      setTimeout(load, 2000);
    };
    el('sync').onclick = function ()`));
    }
    const icon=path.join(android,'app/src/main/res/mipmap-nodpi/ic_launcher.png');
    fs.mkdirSync(path.dirname(icon),{recursive:true});
    fs.writeFileSync(icon,Buffer.from(fs.readFileSync(path.join(android,'assets/mohafzatypro-icon-192.png.base64'),'ascii'),'base64'));
    fs.renameSync(dest,target);
  } catch(e) {fs.rmSync(dest,{recursive:true,force:true});throw e;}
}
if(require.main===module) {
  try {
    const webOnly = process.argv[4] === '--web-only', railwayAndroid = process.argv[4] === '--railway-android',
      railwayAndroidV3 = process.argv[4] === '--railway-android-v3', railwayAndroidV4 = process.argv[4] === '--railway-android-v4', railwayAndroidV5 = process.argv[4] === '--railway-android-v5';
    if(process.argv.length !== (webOnly || railwayAndroid || railwayAndroidV3 || railwayAndroidV4 || railwayAndroidV5 ? 5 : 4)) throw Error('Usage: node connect/scripts/build-isolated-pilot.cjs PUBLIC_CONFIG.json FRESH_OUTPUT_DIR [--web-only|--railway-android|--railway-android-v3|--railway-android-v4|--railway-android-v5]');
    let config;
    try {config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));} catch {throw Error('Public config could not be read as JSON');}
    build(config,process.argv[3],{webOnly,railwayAndroid,railwayAndroidV3,railwayAndroidV4,railwayAndroidV5});
    console.log('Generated separate pilot web and Android sources. Nothing was deployed.');
  } catch(e) {console.error(e.message);process.exitCode=1;}
}
module.exports={readConfig,build};
