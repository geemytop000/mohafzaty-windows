'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const html=fs.readFileSync(path.resolve(__dirname,'../../site/app/index.html'),'utf8');
const code=html.slice(html.indexOf('const WALLET_RECEPTION_GUIDE'),html.indexOf('function viewConnectLink')) + html.slice(html.indexOf('const WALLET_TOUR_STEPS'),html.indexOf('function authOverlay'));
function setup() {
  const storage=new Map(), tabs=[], events={}, nodes=new Map();
  const win={};
  const groups=['business','balances','security','backup','audit'].map(id=>({dataset:{settingsGroup:id},open:false,scrollIntoView(){win.scrolled=id;}}));
  const get=key=>{
    if (!nodes.has(key)) {
      const classes=new Set();
      nodes.set(key,{setAttribute(k,v){this[k]=v;}, classList:classes,
        focus(){win.focused=key;}, scrollIntoView(){win.scrolled=key;}});
      classes.remove=classes.delete.bind(classes);
    }
    return nodes.get(key);
  };
  const dialog={
    open:false, dataset:{}, classList:{toggle(){}}, setAttribute(){}, querySelector:get, addEventListener(type,fn){events[type]=fn;},
    showModal(){this.open=true;}, close(){this.open=false;}, remove(){}
  };
  const c=vm.createContext({
    document:{createElement:()=>dialog,body:{append(){}}},
    HTMLDialogElement:class { showModal(){} },
    $:id=>id==='app'?{querySelector:key=>key==='.wallet-tour-anchor'
      ? [...nodes.values()].find(node=>node.classList.has('wallet-tour-anchor')) : get(key),querySelectorAll:()=>groups}:null,
    captureApprovalReady:true,renderConnectNotice:()=>{},getCurrentUser:()=>({role:win.role||'owner'}),
    goTab:async (id,stillWanted)=>{
      tabs.push(id);
      if(id==='set'){
        assert.equal(dialog.open,false,'password prompt cannot be underneath the tour');
        if(win.authorize && !(await win.authorize())) return false;
        if(stillWanted && !stillWanted()) return false;
      }
      c.state.tab=id;
      return true;
    }, location:{hash:''}, state:{},
    cloudUser:{uid:'fresh'}, lsGet:k=>storage.get(k), lsSet:(k,v)=>storage.set(k,v)
  });
  vm.runInContext(code,c);
  return {c,dialog,events,get,storage,tabs,win,groups};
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
  const {c,dialog,get,storage,tabs,win,groups}=setup();
  c.fbAuth={createUserWithEmailAndPassword:async()=>({user:{uid:'fresh'}})};
  const signup=c.registerWalletAccount('example@example.test','mock');
  await vm.runInContext('walletRegistration',c);
  await signup;
  c.maybeStartWalletTour();
  assert.equal(dialog.open,true);
  assert.equal(get('h2').textContent,'الاستقبال التلقائي على الموبايل');
  assert.equal(get('[data-intro="back"]').hidden,true);
  assert.equal(get('.wallet-intro-details').hidden,true);
  assert.match(get('#wallet-intro-brief').textContent,/السحب والإيداع/);
  assert.ok(get('.connect-overview > h2').classList.has('wallet-tour-anchor'));
  get('.wallet-intro-more').onclick();
  assert.equal(get('.wallet-intro-details').hidden,false);
  const next=get('[data-intro="next"]'), back=get('[data-intro="back"]');
  await next.onclick();
  assert.match(get('h2').textContent,/لِ?دفتر الكمبيوتر/);
  assert.match(get('.wallet-intro-tip').textContent,/نفس الموبايل اللي بتوصله إشعارات التحويلات/);
  assert.equal(get('.wallet-intro-details').hidden,true);
  await back.onclick();
  for(let i=0;i<7;i++) await next.onclick();
  for(const group of groups) {
    assert.equal(group.open,true);
    const selector='.wallet-settings [data-settings-group="' + group.dataset.settingsGroup + '"] > summary';
    assert.ok(get(selector).classList.has('wallet-tour-anchor'));
    assert.equal(groups.filter(g=>g.open).length,1);
    await next.onclick();
  }
  assert.deepEqual(tabs,['connect','connect','connect','connect','home','wallets','ops','cust','rep','set','connect']);
  assert.equal(dialog.open,false);
  assert.equal(storage.get('wl:intro-v1:fresh'),'complete');
  assert.ok(!get('.wallet-settings [data-settings-group="audit"] > summary').classList.has('wallet-tour-anchor'));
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

test('canceling Settings authentication leaves real settings closed but lets the tour continue',async()=>{
  const {c,dialog,get,tabs,win,groups}=setup();
  win.authorize=async()=>false;
  c.startWalletTour();
  const next=get('[data-intro="next"]');
  for(let i=0;i<7;i++) await next.onclick();
  assert.equal(dialog.open,true);
  assert.match(get('.wallet-intro-note').textContent,/ما اتفتحتش/);
  await next.onclick();
  assert.equal(tabs.filter(id=>id==='set').length,1);
  assert.equal(c.state.tab,'rep');
  assert.ok(groups.every(g=>!g.open));
});

test('a phone approval dismissing the tour during authentication cannot redirect back to settings',async()=>{
  const {c,dialog,get,win}=setup();
  let approve;
  win.authorize=()=>new Promise(resolve=>{approve=resolve;});
  c.startWalletTour();
  const next=get('[data-intro="next"]');
  for(let i=0;i<6;i++) await next.onclick();
  const pending=next.onclick();
  assert.equal(dialog.open,false);
  c.dismissWalletTour();
  approve(true);
  await pending;
  assert.equal(dialog.open,false);
  assert.equal(c.state.tab,'rep');
});

test('bubble chooses available space and its tail stays aimed toward the real target',()=>{
  const {c}=setup();
  const area={top:10,bottom:450,left:10,right:310};
  const bubble={width:282,height:132};
  const upper=c.walletBubblePlacement({top:42,bottom:70,left:175,right:295},bubble,area);
  assert.equal(upper.side,'below');
  assert.equal(upper.top,82);
  assert.equal(upper.left+upper.tail,235);
  const lower=c.walletBubblePlacement({top:362,bottom:405,left:15,right:112},bubble,area);
  assert.equal(lower.side,'above');
  assert.equal(lower.top+132,350);
  assert.equal(lower.left+lower.tail,63.5);
  const noTarget=c.walletBubblePlacement(null,bubble,area);
  assert.equal(noTarget.side,'edge');
  assert.equal(noTarget.top,318);
});
