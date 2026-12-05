'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const feature = require('../site/app/wallet-update-notice.js');

const actual = JSON.parse(fs.readFileSync(require.resolve('../site/app/latest.json'), 'utf8'));
const against = actual.versionCode - 1;
const query = brand => '?walletAndroid=' + brand + '&walletCode=' + against;
const cloned = overrides => ({ ...actual, ...overrides });
test('compares the integer from Android against the real release manifest and reads latest notes', () => {
  assert.deepEqual(feature.launchContext(query('official'), 'Mozilla Android 15'), { flavor: 'official', installed: against });
  assert.equal(feature.updateFrom(actual, against).notes, actual.notes[String(actual.versionCode)].ar);
  assert.equal(feature.updateFrom(actual, actual.versionCode), null);
  assert.equal(feature.updateFrom(actual, actual.versionCode + 1), null);
});
test('ordinary web, older APK without an installed version, and invalid versions show nothing', () => {
  for (const [search, ua] of [[query('official'),'iPhone'],['?walletAndroid=official','Android'],['?walletAndroid=official&walletCode=49junk','Android'],['?walletAndroid=browser&walletCode=49','Android']]) {
    assert.equal(feature.launchContext(search, ua), null);
  }
});
test('unusable, unsigned-placeholder, and external manifests are ignored', () => {
  for (const change of [{schema:2},{sha256:'0'.repeat(64)},{apkUrl:actual.apkUrl.replace('mohafzatypro.com','fake.example')},{apkUrl:'https://mohafzatypro.com/not-the-update.apk'},{apkUrl:actual.apkUrl+'#fragment'},{versionName:'<b>new</b>'}]) {
    assert.equal(feature.updateFrom(cloned(change), against), null);
  }
});
test('preview and official update actions route only to their corresponding native activity', () => {
  assert.equal(feature.installer('official'), 'intent://setup/update#Intent;scheme=mohafzatypro-capture;package=com.mohafzatypro.app;end');
  assert.match(feature.installer('preview'), /package=com\.mohafzatypro\.app\.preview;end$/);
});
test('missing release notes never invent details; compatibility notes work', () => {
  assert.equal(feature.updateFrom(cloned({notes:{}}),against).notes,'');
  assert.equal(feature.updateFrom(cloned({notes:{ar:'ملخص'}}),against).notes,'ملخص');
});
class Element {
  constructor(tag) { this.tag=tag; this.children=[]; this.attributes={}; this.events={}; }
  append(...children) { for (const c of children) {c.parent=this; this.children.push(c);} }
  setAttribute(k,v) {this.attributes[k]=v;}
  addEventListener(k,fn) {this.events[k]=fn;}
  remove() { this.parent.children=this.parent.children.filter(c=>c!==this); }
}
function environment({search=query('official'), ua='Android 14', hidden=false, reject=false, initialDismissed=null, manifest=actual}={}) {
  const body=new Element('body'), store = new Map(), events = {}, calls=[];
  if (initialDismissed !== null) store.set('mohafzaty-dismissed-update', String(initialDismissed));
  const document={hidden,body,createElement:tag=>new Element(tag),addEventListener:(name,fn)=>{events[name]=fn;}};
  const w={document,location:{search},navigator:{userAgent:ua},AbortController, addEventListener:(name,fn)=>{events[name]=fn;},
    setTimeout,clearTimeout,localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},
    fetch:async (url,params)=>{calls.push({url,params}); if (reject) throw new Error('offline'); return {ok:true,json:async()=>manifest};}};
  return {w, body, store, events, calls};
}
const flushed = () => new Promise(resolve => setImmediate(resolve));
test('opening the ledger shows the announcement and native button; dismiss is per release', async () => {
  const e=environment();
  feature.start(e.w); await flushed();
  assert.equal(e.calls[0].url,'./latest.json');
  assert.equal(e.calls[0].params.cache,'no-store');
  const [card] = e.body.children;
  assert.equal(card.attributes.dir,'rtl');
  assert.equal(card.children[0].children[2].textContent,actual.notes[String(actual.versionCode)].ar);
  assert.equal(card.children[1].children[0].href,feature.installer('official'));
  card.children[1].children[1].events.click();
  assert.equal(e.body.children.length,0);
  assert.equal(e.store.get('mohafzaty-dismissed-update'),String(actual.versionCode));
  const reopened = environment({initialDismissed:actual.versionCode});
  feature.start(reopened.w); await flushed();
  assert.equal(reopened.body.children.length,0);
  const newer = environment({initialDismissed:against});
  feature.start(newer.w); await flushed();
  assert.equal(newer.body.children.length,1);
});
test('quiet offline, no desktop fetch, checks on becoming visible', async () => {
  for (const e of [environment({reject:true}), environment({ua:'Macintosh'})]) {
    feature.start(e.w); await flushed();
    assert.equal(e.body.children.length,0);
    if (e.w.navigator.userAgent==='Macintosh') assert.equal(e.calls.length,0);
  }
  const e=environment({hidden:true});
  feature.start(e.w); await flushed();
  assert.equal(e.calls.length,0);
  e.w.document.hidden=false;
  await e.events.visibilitychange();
  assert.equal(e.body.children.length,1);
});


test('only a compatible official build requests a native download for the announced version', async () => {
  const manifest=cloned({versionCode:55,versionName:'1.5.15',apkUrl:'https://mohafzatypro.com/app/mohafzaty-pro-1.5.15.apk'});
  for (const [flavor,installed,download] of [['official',53,false],['official',54,true],['preview',54,false]]) {
    const e=environment({search:'?walletAndroid='+flavor+'&walletCode='+installed,manifest});
    feature.start(e.w); await flushed();
    const action=e.body.children[0].children[1].children[0];
    assert.equal(action.textContent,download?'نزّل التحديث':'افتح صفحة التحديث');
    assert.equal(action.href,feature.installer(flavor,installed,55));
    assert.equal(action.href.includes('/update-download?version=55'),download);
    assert.doesNotMatch(action.href,/https:\/\/|sha256/);
  }
  assert.match(feature.installer('official',54,54),/setup\/update#/);
  assert.match(feature.installer('official',54,'55&url=other'),/setup\/update#/);
});

test('native notice progress is visible without another tap; install is always a separate user action', () => {
  const src=fs.readFileSync('android/app/src/main/assets/connect/update.js','utf8');
  class NativeElement {
    constructor() { this.nodeType=1; this.childNodes=[]; this._text=''; }
    appendChild(n) { this.childNodes.push(n); return n; }
    setAttribute() {}
    get textContent() { return this._text; }
    set textContent(v) { this._text=v; this.childNodes=[]; }
  }
  const root=new NativeElement(), window={}, timers=[], effects=[];
  let state={installedName:'1.5.14',download:{noticeState:'checking'}};
  const found={versionCode:55,versionName:'1.5.15',notes:'تحسين التحميل'};
  vm.runInNewContext(src,{window,document:{getElementById:()=>root,createElement:()=>new NativeElement()},
    AndroidBridge:{installReady:()=>effects.push('install'),installUpdate:()=>effects.push('download')},
    setTimeout:fn=>{timers.push(fn);return timers.length;}});
  const card=window.UpdateCard.mount('updcard',{status:()=>({update:state})});
  card.render(state);
  const msg=root.childNodes.find(n=>n.id==='updcard-msg');
  const actions=root.childNodes.find(n=>n.childNodes.some(b=>b.id==='updcard-install'));
  const [install]=actions.childNodes;
  assert.match(msg.textContent,/بنتأكد/); assert.equal(install.disabled,true); assert.equal(timers.length,1);
  state={...state,found,download:{state:'downloading',versionCode:55,progress:65}};
  timers.shift()();
  assert.match(install.textContent,/65%/); assert.equal(install.disabled,true);
  state={...state,download:{state:'ready',versionCode:55,progress:100}};
  timers.shift()();
  assert.equal(install.textContent,'ثبّت النسخة'); assert.equal(install.disabled,false);
  assert.deepEqual(effects,[]); assert.equal(timers.length,0);
  install.onclick(); assert.deepEqual(effects,['install']);
  state={...state,download:{noticeState:'check_failed'}};
  card.render(state); assert.match(msg.textContent,/ما قدرناش نبدأ التحميل/);
  assert.equal(install.textContent,'نزّل التحديث');
});

test('native automatic start is limited to the exact fresh release and never invokes installation', () => {
  const dir='android/app/src/main/java/com/mohafzatypro/app/';
  const a=fs.readFileSync(dir+'NotificationAccessActivity.java','utf8');
  const i=fs.readFileSync(dir+'UpdateInstaller.java','utf8');
  const c=fs.readFileSync(dir+'UpdateChecker.java','utf8');
  const route=a.slice(a.indexOf('private void handleUpdateDownload'),a.indexOf('protected void onResume'));
  assert.match(route,/BuildConfig.DEBUG|Intent.ACTION_VIEW/);
  assert.match(route,/version=\[/);
  assert.doesNotMatch(route,/installReady|UpdateInstaller\.launch|getQueryParameter/);
  const auto=i.slice(i.indexOf('void requestFromNotice'),i.indexOf('private static void startVerified'));
  assert.match(auto,/UpdateChecker\.lookup\(app, true\)/);
  assert.match(auto,/f\.optInt\("versionCode"\) != expected/);
  assert.match(auto,/putInt\(NOTICE_ATTEMPT, expected\)\.commit/);
  assert.match(auto,/startVerified\(app, f\)/);
  assert.doesNotMatch(auto,/\blaunch\(|startActivity/);
  assert.match(i,/!hex\(md.digest\(\)\)\.equals\(sha\)/);
  assert.match(c,/setInstanceFollowRedirects\(false\)/);
});
