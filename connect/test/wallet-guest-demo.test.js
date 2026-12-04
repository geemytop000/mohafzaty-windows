'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const html = fs.readFileSync(require.resolve('../../site/trial/index.html'),'utf8');
const auth = fs.readFileSync(require.resolve('../../site/app/index.html'),'utf8');
const home = fs.readFileSync(require.resolve('../../site/index.html'),'utf8');
const legacy = fs.readFileSync(require.resolve('../../site/app/demo.html'),'utf8');

test('the retired guest page sends people to the local trial; normal sign-in is preserved',()=>{
  assert.match(legacy, /content="0;url=\/trial\//);
  assert.match(home, /href="\/trial\/">جرّب البرنامج بدون تسجيل/);
  assert.match(home, /href="\/create-account\/">إنشاء حساب/);
  assert.match(auth, /href="\/trial\/"[^>]*>جرّب البرنامج بدون تسجيل/);
  assert.match(auth, /then\(function \(\) \{ return authGate\(\); \}\)/);
  assert.match(auth, /firebaseSdkReady/);
  assert.match(fs.readFileSync(require.resolve('../../site/sign-in/index.html'),'utf8'), /https:\/\/mohafzatypro\.com\/app\/#login/);
  assert.match(fs.readFileSync(require.resolve('../../site/create-account/index.html'),'utf8'), /https:\/\/mohafzatypro\.com\/app\/#register/);
});

test('the real local trial boots without auth, sync or a service worker',()=>{
  assert.match(html,/connect-src 'self'/);
  assert.match(html,/void load\(\)\.catch/);
  assert.match(html,/function getSyncCfg\(\) \{ return null; \}/);
  assert.match(html,/connect: viewTrialReception/);
  assert.match(html,/const IDB_NAME = 'mpBrowserTrialFiles'/);
  assert.doesNotMatch(html,/firebaseSdkReady|return authGate\(\)|serviceWorker\.register|window\.storage|gtag\.js/);
});

test('the local trial cannot overwrite, remove or enumerate existing account storage',()=>{
  const source=html.slice(html.indexOf('const TRIAL_PREFIX ='),html.indexOf("document.body.classList.add('browser-ledger-trial')"));
  assert.ok(source.startsWith('const TRIAL_PREFIX ='));
  const live=new Map([['wallet:transactions','live account ledger'],['wl:uid','existing account']]);
  const disk={get length(){return live.size;},key(i){return [...live.keys()][i];},getItem:k=>live.get(k)??null,setItem:(k,v)=>live.set(k,v),removeItem:k=>live.delete(k)};
  const ctx={window:{localStorage:disk}};
  const sandbox=vm.runInNewContext(source+'; localStorage;',ctx);
  assert.equal(sandbox.getItem('wallet:transactions'),null);
  assert.equal(sandbox.length,0);
  sandbox.setItem('wallet:transactions','trial ledger');
  sandbox.setItem('wl:uid','trial');
  assert.equal(sandbox.key(0),'wallet:transactions');
  assert.equal(sandbox.getItem('wallet:transactions'),'trial ledger');
  sandbox.removeItem('wl:uid');
  assert.equal(live.get('wl:uid'),'existing account');
  assert.equal(live.get('wallet:transactions'),'live account ledger');
});
