'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const html = fs.readFileSync(require.resolve('../../site/app/index.html'), 'utf8');
const excerpt = (from,to) => html.slice(html.indexOf(from), html.indexOf(to));

function setup() {
  const calls = [];
  const stamp = Symbol('server-time');
  let value, beforeReadComplete = () => {};
  const ownerUid = 'wallet-owner';
  const orgId = 'wallet-owner~main';
  const settings = {receiptBalanceSince: 0};
  const appUser = {uid:ownerUid};
  const state = {connect:{}, loading:false, restoring:false, locked:false};
  const context = vm.createContext({
    PROFILE:'main', state, cloudUser:appUser, fbAuth:{currentUser:appUser}, role:'admin',
    getCurrentUser:()=>({role:context.role}), S:()=>settings,
    document:{querySelector:()=>({content:'on'})}, firebase:{firestore:{FieldValue:{serverTimestamp:()=>stamp}}}
  });
  function snapshot() { beforeReadComplete(); return {exists:value != null,data:()=>value}; }
  const db = { async runTransaction(fn) {
    const batch = [];
    const stage = (method,path,data)=>batch.push({method,path,data});
    const result = await fn({
      get:async ()=>snapshot(), set:(path,data)=>stage('set',path,data), update:(path,data)=>stage('update',path,data)
    });
    for (const w of batch) {
      calls.push(w);
      if (w.path.endsWith('/settings/autosave')) value = w.method === 'update' ? {...value,...w.data} : w.data;
    }
    return result;
  }};
  const app = {name:'[DEFAULT]', auth:()=>context.fbAuth, firestore:()=>db};
  db.collection = collection => ({doc:id=>({id, collection:type=>({doc:key=>{
    const path = [collection,id,type,key].join('/');
    if (type === 'settings') return {get:async options=>{assert.equal(options.source,'server');return snapshot();},endsWith:path.endsWith.bind(path)};
    return path;
  }})})});
  const org = db.collection('qrWalletOrgs').doc(orgId);
  const ident = {role:'owner',uid:ownerUid,orgId};
  vm.runInContext(excerpt('const WALLET_AUTO_POST_PROFILE', 'async function connectLink') +
    excerpt('function walletQrMode()', 'async function walletQrSource') +
    excerpt('const WALLET_AUTO_POST_WARNING', 'let receiptBalanceSettingBusy'),context);
  return {context,calls,db,app,org,ident,state,settings,stamp, beforeRead:fn=>{beforeReadComplete=fn;}};
}

test('QR owner can opt in and out using only its own QR ledger and both independent settings render',async()=>{
  const h=setup(), {context:c} = h;
  const src = c.connectFirestoreSource(h.app,h.ident,true);
  c.state.connect.source = src;
  assert.match(c.viewWalletAutoPost(), /data-act="autoPostSettings"/);
  assert.match(c.viewReceiptBalanceSetting(), /data-act="receiptBalanceToggle"/);
  const man=src.autoPostManagement;
  assert.equal(await man.read(),false);
  assert.equal(h.calls.length,0);
  await assert.rejects(man.save({enabled:true,accepted:false},()=>true),/acceptance_required/);
  assert.equal(await man.save({enabled:true,accepted:true},()=>true),true);
  assert.equal(h.calls.length,2);
  assert.equal(h.calls[0].data.acceptedBy,h.ident.uid);
  assert.equal(h.calls[0].data.acceptedAt,h.stamp);
  assert.equal(h.calls[0].data.policyVersion,'autosave-v1');
  assert.equal(h.calls[0].data.knownNumbersOnly,true);
  assert.equal(h.calls[0].data.amountCapMinor,50000);
  assert.equal(JSON.stringify(h.calls[0].data.directions),'["in"]');
  assert.equal(h.calls[1].path,'qrWalletOrgs/wallet-owner~main/audit/as_1');
  assert.equal(await man.read(),true);
  assert.equal(h.settings.receiptBalanceSince,0);
  h.settings.receiptBalanceSince=1234;
  assert.equal(await man.save({enabled:false},()=>true),false);
  assert.equal(await man.read(),false);
  assert.equal(h.settings.receiptBalanceSince,1234);
  assert.equal(h.calls[3].path,'qrWalletOrgs/wallet-owner~main/audit/as_2');
});

test('other owners, other ledgers, legacy non-owner sessions, and cashier cannot create QR setting manager',()=>{
  const {context:c,app,db,org,ident} = setup();
  const make=(a,o,i,q=true)=>c.createWalletAutoPostManagement(a,db,o,i,q);
  assert.equal(make(app,org,{...ident,role:'device'}),null);
  assert.equal(make(app,org,{...ident,role:'reviewer'}),null);
  assert.equal(make(app,org,{...ident,uid:'someone-else'}),null);
  assert.equal(make(app,org,{...ident,orgId:'wallet-owner~other'}),null);
  assert.equal(make(app,{...org,id:'wallet-owner~other'},ident),null);
  assert.equal(make({...app,name:'wallet-inbox'},org,ident),null);
  assert.equal(make(app,org,ident,false),null);
  c.role='cashier';
  assert.equal(make(app,org,ident),null);
});

test('changing account, closing settings, or a restore mid-read cannot change the setting',async()=>{
  for (const change of [h=>{h.context.fbAuth.currentUser={uid:'new'};},h=>{h.state.restoring=true;}]) {
    const h=setup(), c=h.context;
    const man=c.createWalletAutoPostManagement(h.app,h.db,h.org,h.ident,true);
    h.beforeRead(()=>change(h));
    await assert.rejects(man.save({enabled:true,accepted:true},()=>true),/owner_session_changed/);
    assert.equal(h.calls.length,0);
    await assert.rejects(man.read(),/owner_session_changed/);
  }
  const h=setup(), c=h.context, man=c.createWalletAutoPostManagement(h.app,h.db,h.org,h.ident,true);
  let open=true;
  h.beforeRead(()=>{open=false;});
  await assert.rejects(man.save({enabled:true,accepted:true},()=>open),/owner_scope_changed/);
  assert.equal(h.calls.length,0);
});
