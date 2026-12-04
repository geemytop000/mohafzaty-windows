'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const assets='android/app/src/main/assets/connect/';
const java='android/app/src/main/java/com/mohafzatypro/app/';
const read=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');

function updateCard() {
  function makeNode() {
    return {childNodes:[],hidden:false,textContent:'',appendChild(n){this.childNodes.push(n);return n;}};
  }
  const root=makeNode();
  const actions={download:0,install:0};
  const ctx=vm.createContext({window:{},document:{getElementById:()=>root,createElement:makeNode},
    AndroidBridge:{installUpdate(){actions.download++;},installReady(){actions.install++;}}});
  vm.runInContext(read(assets+'update.js'),ctx);
  const card=ctx.window.UpdateCard.mount('update');
  const button=root.childNodes.flatMap(n=>n.childNodes).find(n=>n.id==='update-install');
  return {card,button,actions};
}

test('a ready file from the previous release downloads the new release on the very first tap',()=>{
  const {card,button,actions}=updateCard();
  const found={versionCode:49,versionName:'1.5.9'};
  card.render({installedName:'1.5.8',found,download:{state:'ready',versionCode:48}});
  assert.equal(button.textContent,'نزّل التحديث وثبّته');
  button.onclick();
  assert.deepEqual(actions,{download:1,install:0});
  card.render({installedName:'1.5.8',found,download:{state:'ready',versionCode:49}});
  assert.equal(button.textContent,'ثبّت النسخة');
  button.onclick();
  assert.deepEqual(actions,{download:1,install:1});
});

test('the handoff rejects stale files separately from true integrity failures',()=>{
  const native=read(java+'UpdateInstaller.java');
  const method=native.slice(native.indexOf('static synchronized boolean launch'),native.indexOf('private static void fail'));
  assert.match(native,/putInt\(CODE, code\)\.putString\(DIGEST, sha\)/);
  assert.match(method,/!sameRelease\(sp, f\) \|\| !apk.exists\(\)/);
  assert.match(method,/!sha.equals\(hashFile\(apk\)\)/);
  assert.match(method,/putString\(MESSAGE, "hash"\)/);
  assert.match(method,/!sameRelease\(sp, UpdateChecker.found\(c\)\)/);
  assert.ok(method.indexOf('sha.equals(hashFile(apk))') < method.indexOf('c.startActivity(i)'));
});
