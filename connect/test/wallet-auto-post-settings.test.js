'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const html=fs.readFileSync(path.resolve(__dirname,'../../site/app/index.html'),'utf8');
const manager=html.slice(html.indexOf('const WALLET_AUTO_POST_PROFILE'),html.indexOf('function connectFirestoreSource'));
const display=html.slice(html.indexOf('const WALLET_AUTO_POST_WARNING'),html.indexOf('async function showWalletAutoPost'));
function setup({role='owner', name='connect', original=null}={}) {
  let state=original, writes=[], session={uid:'legacy-owner'};
  const at={server:true};
  const auth={};
  Object.defineProperty(auth,'currentUser',{get:()=>session});
  const app={name,auth:()=>auth};
  const snap=()=>({exists:state!==null,data:()=>state});
  const org={collection:col=>({doc:doc=>col==='settings' ? {get:async options=>{
    assert.equal(options.source,'server'); return snap();
  }} : {path:col+'/'+doc}})};
  const db={runTransaction:async f=>f({
    get:async ()=>snap(),
    set(ref,value){writes.push(['set',ref.path||'settings',value]);if(!ref.path)state=value;},
    update(ref,value){writes.push(['update','settings',value]);state={...state,...value};}
  })};
  const c=vm.createContext({firebase:{firestore:{FieldValue:{serverTimestamp:()=>at}}},state:{connect:{source:{}}},
    getCurrentUser:()=>({role:'admin'})});
  vm.runInContext(manager+display,c);
  return {c,access:c.createWalletAutoPostManagement(app,db,org,{uid:'legacy-owner',orgId:'test-shop',role}),
    writes,changeUser:v=>{session=v;},readState:()=>state,at};
}
test('default is off and a wallet inbox/capture or reviewer session cannot enable', async()=>{
  const {c,access,writes}=setup();
  assert.equal(await access.read(),false);
  assert.equal(writes.length,0);
  assert.equal(setup({role:'reviewer'}).access,null);
  assert.equal(setup({name:'wallet-inbox'}).access,null);
  assert.equal(setup({name:'capture'}).access,null);
  assert.doesNotMatch(c.viewWalletAutoPost(),/data-act="autoPostSettings"/);
  assert.match(c.viewWalletAutoPost(),/الإشعار ممكن يكون مزوّر/);
});
test('consent and unchanged owner scope are required; one audited setting uses safe limits',async()=>{
  const {access,writes,readState,at,changeUser}=setup();
  await assert.rejects(access.save({enabled:true,accepted:false},()=>true),/acceptance_required/);
  await assert.rejects(access.save({enabled:true,accepted:true},()=>false),/owner_scope_changed/);
  assert.equal(writes.length,0);
  assert.equal(await access.save({enabled:true,accepted:true},()=>true),true);
  assert.deepEqual(Array.from(readState().directions),['in']);
  assert.equal(readState().amountCapMinor,50000);
  assert.equal(readState().dailyAmountCapMinor,200000);
  assert.equal(readState().knownNumbersOnly,true);
  assert.equal(readState().acceptedBy,'legacy-owner');
  assert.equal(readState().acceptedAt,at);
  assert.equal(writes[1][1],'audit/as_1');
  assert.equal(writes[1][2].action,'autosave_enable');
  assert.equal(await access.save({enabled:false},()=>true),false);
  assert.equal(readState().acceptedAt,at);
  assert.equal(readState().rev,2);
  assert.equal(writes[3][2].action,'autosave_disable');
  changeUser({uid:'someone-else'});
  await assert.rejects(access.read(),/owner_session_changed/);
  assert.equal(writes.length,4);
});
