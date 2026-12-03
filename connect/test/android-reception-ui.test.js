'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = p => readFileSync(path.join(root,p),'utf8');
const assets = 'android/app/src/main/assets/connect/';
const script = read(assets+'notification-access.js');
const markup = read(assets+'notification-access.html');
const app = read('site/app/index.html');
const shell = app.slice(app.indexOf('var CAPTURE_SETUP_LINK ='),app.indexOf('function viewConnectLink()'));
const androidGradle = read('android/app/build.gradle');

function browser(search='',referrer='',saved=new Map()) {
  return vm.createContext({URLSearchParams,location:{search},document:{referrer},sessionStorage:{
    setItem:(k,v)=>saved.set(k,v),getItem:k=>saved.get(k)
  }});
}

test('web hides Android controls; APK markers and exact referrers open the right native package', () => {
  const render = b => vm.runInContext(shell+'\nviewCaptureSetupCard()',b);
  for (const query of ['', '?notificationCapture=manual', '?walletAndroid=some-other-package'])
    assert.equal(render(browser(query)), '');
  assert.equal(render(browser('', 'android-app://com.mohafzatypro.app.other/')), '');
  assert.match(render(browser('', 'android-app://com.mohafzatypro.app/')), /package=com\.mohafzatypro\.app;/);
  assert.match(render(browser('', 'android-app://com.mohafzatypro.app.preview/')), /package=com\.mohafzatypro\.app\.preview;/);
  const sameTab = new Map();
  assert.match(render(browser('?walletAndroid=preview','',sameTab)), /package=com\.mohafzatypro\.app\.preview;/);
  assert.match(render(browser('','',sameTab)), /package=com\.mohafzatypro\.app\.preview;/);
  assert.equal(render(browser()), '');
  assert.match(androidGradle,/walletAndroid=official/);
  assert.match(androidGradle,/walletAndroid=preview/);
});

function nativePreview(overrides, bridgeOn=true) {
  const ids = new Map([...markup.matchAll(/id="([^"]+)"/g)].map(([,id])=>[id,{style:{},dataset:{}}]));
  const callbacks={};
  const hits=[];
  const state={granted:true,connected:true,configured:true,smsGranted:false,notifyGranted:false,pending:2,
    counts:{},sync:{},...overrides};
  const bridge={status:()=>JSON.stringify(state),openSettings:()=>hits.push('listen'),
    requestNotifications:()=>hits.push('post'),refreshStanding:()=>{},syncNow:()=>hits.push('sync')};
  vm.runInNewContext(script,{...(bridgeOn?{AndroidBridge:bridge}:{}),window:{},setTimeout:()=>{},
    document:{getElementById:id=>ids.get(id),addEventListener:(event,f)=>{callbacks[event]=f;}}});
  return {ids,state,callbacks,hits};
}

test('native card separates incoming access from outgoing alerts, and refreshes when Android returns', () => {
  const p=nativePreview();
  const card=p.ids.get('device-summary');
  assert.match(card.innerHTML,/مفعّل والخدمة متصلة/);
  assert.match(card.innerHTML,/تنبيهات محفظتي برو[\s\S]*متوقفة/);
  assert.match(card.innerHTML,/معاملات في الانتظار[\s\S]*>2</);
  assert.match(p.ids.get('notifhint').textContent,/لا يوقف قراءة التحويلات/);
  p.ids.get('grant').onclick();
  p.ids.get('notifperm').onclick();
  p.ids.get('sync').onclick();
  assert.deepEqual(p.hits,['listen','post','sync']);
  p.state.granted=false;
  p.state.connected=false;
  p.state.notifyGranted=true;
  p.callbacks['capture-state-changed']();
  assert.match(card.innerHTML,/الإذن غير مفعّل/);
  assert.match(card.innerHTML,/تنبيهات محفظتي برو[\s\S]*مسموح بها/);
  assert.match(p.ids.get('notifperm').textContent,/إدارة تنبيهات التطبيق/);
});

test('native preview without a bridge shows no permission controls as actionable', () => {
  const {ids}=nativePreview({},false);
  for(const id of ['grant','notifperm','sync']) assert.equal(ids.get(id).disabled,true,id);
  assert.match(ids.get('device-summary').innerHTML,/معاينة فقط/);
});
