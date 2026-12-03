'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const html=fs.readFileSync(path.resolve(__dirname,'../../site/app/index.html'),'utf8');
const code=html.slice(html.indexOf('const WALLET_TOUR_STEPS'),html.indexOf('function authOverlay'));
function setup() {
  const storage=new Map(), tabs=[], events={}, nodes=new Map();
  const win={};
  const get=key=>{
    if (!nodes.has(key)) nodes.set(key,{focus(){win.focused=key;}});
    return nodes.get(key);
  };
  const dialog={
    open:false, setAttribute(){}, querySelector:get, addEventListener(type,fn){events[type]=fn;},
    showModal(){this.open=true;}, close(){this.open=false;events.close();}, remove(){}
  };
  const c=vm.createContext({
    document:{createElement:()=>dialog,body:{append(){}}},
    HTMLDialogElement:class { showModal(){} },
    $:id=>id==='app'?{querySelector:get}:null,
    captureApprovalReady:true,getCurrentUser:()=>({role:win.role||'owner'}),
    goTab:async id=>{tabs.push(id);}, location:{hash:''}, state:{},
    cloudUser:{uid:'fresh'}, lsGet:k=>storage.get(k), lsSet:(k,v)=>storage.set(k,v)
  });
  vm.runInContext(code,c);
  return {c,dialog,events,get,storage,tabs,win};
}
test('reception is next to customers in the primary nav; the inbox selects its tab',()=>{
  const src=html.slice(html.indexOf('function tabsHtml'),html.indexOf('function limitBar'));
  const c=vm.createContext({state:{tab:'bell'},navIcon:()=>'',getCurrentUser:()=>({role:'owner'})});
  vm.runInContext(src,c);
  const nav=c.tabsHtml();
  assert.match(nav,/wallet-primary with-reception/);
  assert.equal((nav.match(/data-tab="connect"/g)||[]).length,1);
  assert.match(nav,/data-tab="cust"[\s\S]*?data-tab="connect" aria-current="page"[\s\S]*?data-tab="rep"[\s\S]*?wallet-extra/);
  c.getCurrentUser=()=>({role:'cashier'});
  assert.doesNotMatch(c.tabsHtml(),/data-tab="connect"/);
});
test('new account moves through the actual sections, can go back and ends on reception',async()=>{
  const {c,dialog,get,storage,tabs}=setup();
  c.fbAuth={createUserWithEmailAndPassword:async()=>({user:{uid:'fresh'}})};
  const signup=c.registerWalletAccount('example@example.test','mock');
  await vm.runInContext('walletRegistration',c);
  await signup;
  c.maybeStartWalletTour();
  assert.equal(dialog.open,true);
  assert.equal(get('h2').textContent,'الاستقبال التلقائي');
  assert.equal(get('[data-intro="back"]').hidden,true);
  const next=get('[data-intro="next"]'), back=get('[data-intro="back"]');
  next.onclick();back.onclick();
  for(let i=0;i<6;i++) next.onclick();
  assert.deepEqual(tabs,['connect','home','connect','home','wallets','ops','cust','rep','connect']);
  assert.equal(dialog.open,false);
  assert.equal(storage.get('wl:intro-v1:fresh'),'complete');
  c.maybeStartWalletTour();
  assert.equal(dialog.open,false);
});
test('failed registration, locked screen, account switches and deep links do not auto-open the tour',async()=>{
  const {c,dialog,storage,events}=setup();
  c.fbAuth={createUserWithEmailAndPassword:async()=>{throw new Error('rejected');}};
  await assert.rejects(c.registerWalletAccount(),/rejected/);
  c.maybeStartWalletTour();
  assert.equal(dialog.open,false);
  storage.set('wl:intro-v1:fresh','pending');
  c.cloudUser={uid:'existing'};
  c.maybeStartWalletTour();
  assert.equal(dialog.open,false);
  c.cloudUser={uid:'fresh'};
  c.state.locked=true;
  c.maybeStartWalletTour();
  assert.equal(dialog.open,false);
  c.state.locked=false;
  c.location.hash='#inbox';
  c.maybeStartWalletTour();
  assert.equal(dialog.open,false);
  c.location.hash='';
  c.maybeStartWalletTour();
  assert.equal(dialog.open,true);
  events.cancel({preventDefault(){}});
  assert.equal(storage.get('wl:intro-v1:fresh'),'skipped');
  c.maybeStartWalletTour();
  assert.equal(dialog.open,false);
  c.startWalletTour();
  assert.equal(dialog.open,true,'tour can be replayed manually');
});
