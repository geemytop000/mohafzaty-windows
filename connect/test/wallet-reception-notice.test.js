'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs'), path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,'../../site/app/index.html'),'utf8');
const src=html.slice(html.indexOf('const connectNoticeSeen'), html.indexOf('// Private receipt details'));
const ingest=html.slice(html.indexOf('async function connectApply('), html.indexOf('function connectBellChip('));
const record=(id, overrides={})=>({id,status:'Pending Review',expiresAt:Date.now()+60000,
  summary:{kind:'receive',direction:'in',amountMinor:9500,counterpartyName:'PRIVATE'},...overrides});
function setup(storage=new Map()) {
  const events={}, views={}, tabs=[];
  const document={
    hidden:false,activeElement:null,addEventListener(type,fn){events[type]=fn;},
    body:{appendChild(el){views[el.id]=el;}},
    createElement(){
      const children=new Map();
      return {setAttribute(){},remove(){delete views[this.id];},
        querySelector(sel){if(!children.has(sel)) children.set(sel,{});return children.get(sel);}};
    }
  };
  const source={noticeOrg:'shop'};
  const c=vm.createContext({
    document,window:{addEventListener(type,fn){events[type]=fn;}},PROFILE:'main',cloudUser:{uid:'first'},fbAuth:{currentUser:{uid:'first'}},
    state:{connect:{source,items:[],noticeItems:[]},txns:[],tab:'home'},
    ConnectLedger:{alreadyPosted: (txns,it)=>txns.includes(it.id)},
    esc:value=>String(value).replace(/[<>&]/g,ch=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[ch])),
    $:id=>views[id]||null, lsGet:key=>storage.get(key),lsSet:(key,value)=>storage.set(key,value),
    getCurrentUser:()=>({role:'owner'}),walletTourDialog:null,captureApprovalBusy:false,
    S:()=>({receiptBalanceSince:0}), fmt:n=>Number(n).toFixed(2), CUR:'ج.م', goTab:id=>tabs.push(id), render:()=>{},connectLoadPrivate:async()=>false,connectUpdateBadge:()=>{},
    paintCaptureStatus:()=>{},connectBellCount:()=>({toPost:[]})
  });
  vm.runInContext(src+ingest,c);
  c.state.connect.noticeScope=c.makeConnectNoticeScope('first','main','shop');
  return {c,storage,events,views,tabs};
}
test('only genuine, unexpired, unreviewed transfers or receipts from the inbox are announced',()=>{
  const {c}=setup();
  const one=record('receipt');
  const rows=[one,one,record('send',{summary:{kind:'send',direction:'out',amountMinor:2500}}),
    record('same',{duplicateOf:'receipt'}),record('conflict',{status:'Conflict'}),record('done',{status:'Reviewed'}),
    record('past',{expiresAt:1}),record('missing',{expiresAt:undefined}),
    record('bad',{summary:{kind:'receive',direction:'out',amountMinor:45}}),record('posted'),record('seen')];
  const ids=Array.from(c.unreadConnectNotices(rows,new Set(['seen']),it=>it.id==='posted'),it=>it.id);
  assert.deepEqual(ids,['receipt','send']);
});
test('first authoritative snapshot and background arrival both show on open, but cached snapshots never do',async()=>{
  const {c,views,events}=setup();
  await c.connectApply([record('a')],{fromCache:true});
  assert.equal(views.connBanner,undefined);
  c.document.hidden=true;
  await c.connectApply([record('a')],{fromCache:false});
  assert.equal(views.connBanner,undefined);
  c.document.hidden=false;
  events.visibilitychange();
  assert.match(views.connBanner.innerHTML,/وصل إشعار استلام/);
  assert.doesNotMatch(views.connBanner.innerHTML,/PRIVATE|9500/);
  const shown=views.connBanner;
  await c.connectApply([record('a')],{fromCache:false});
  assert.equal(views.connBanner,shown);
  c.state.locked=true;
  c.renderConnectNotice();
  assert.equal(views.connBanner,undefined);
  c.state.locked=false;
  await c.connectApply([record('a',{status:'Matched'})],{fromCache:false});
  assert.equal(views.connBanner,undefined);
});
test('acknowledgement survives reload, only applies to its account and ledger, and can open inbox',async()=>{
  const first=setup();
  await first.c.connectApply([record('a')],{fromCache:false});
  first.views.connBanner.querySelector('[data-inbox-open]').onclick();
  assert.deepEqual(first.tabs,['bell']);
  assert.equal(first.views.connBanner,undefined);
  const reopened=setup(first.storage);
  await reopened.c.connectApply([record('a')],{fromCache:false});
  assert.equal(reopened.views.connBanner,undefined);
  reopened.c.cloudUser={uid:'second'}; reopened.c.fbAuth.currentUser=reopened.c.cloudUser;
  reopened.c.renderConnectNotice();
  assert.equal(reopened.views.connBanner,undefined);
  reopened.c.state.connect.noticeScope=reopened.c.makeConnectNoticeScope('second','main','shop');
  reopened.c.renderConnectNotice();
  assert.match(reopened.views.connBanner.innerHTML,/وصل إشعار/);
  reopened.c.PROFILE='ledger-two';
  reopened.c.renderConnectNotice();
  assert.equal(reopened.views.connBanner,undefined);
});

test('desktop summary uses the newest receipt, money and Cairo time, and renders only masked account data',()=>{
  const {c}=setup();
  const older = record('a',{createdAt:200,summary:{kind:'receive',direction:'in',amountMinor:100,provider:'orange_cash'}});
  const newer = record('b',{createdAt:350,summary:{kind:'send',direction:'out',amountMinor:24050,provider:'vodafone_cash',
    walletLast4:'2222',walletPhone:'01000002222',counterpartyName:'PRIVATE',reference:'sensitive-ref',
    occurredAt:'2026-12-04T10:20:00+02:00'}});
  const content=c.connectNoticeDetails([older,newer]);
  assert.match(content,/تفاصيل آخر عملية وصلت/);
  assert.match(content,/٢٤٠٫٥/);
  assert.match(content,/تحويل صادر/);
  assert.match(content,/فودافون كاش/);
  assert.match(content,/آخر ٤ أرقام: 2222/);
  assert.match(content,/وقت العملية/);
  assert.doesNotMatch(content,/أورنج|01000002222|PRIVATE|sensitive-ref/);
  const bad=record('x',{summary:{kind:'receive',direction:'in',amountMinor:100,provider:'<script>',walletLast4:'01000002222',occurredAt:'unknown'}});
  assert.match(c.connectNoticeDetails([bad]),/وقت الوصول[\s\S]*?غير متاح/);
  assert.doesNotMatch(c.connectNoticeDetails([bad]),/<script>|010 0000 2222/);
});

test('a notice confirms only one strong, unmatched pending receipt with a canonical wallet',()=>{
  const {c}=setup();
  const item=record('clean',{version:1,summary:{kind:'receive',direction:'in',currency:'EGP',confidence:95,
    confidenceBand:'high',ruleId:'vf-t1',refHash:'a'.repeat(32),amountMinor:9900,walletLast4:'2222'}});
  const ledger={alreadyPosted:()=>false,possibleManualMatches:()=>[],preview:()=>({action:'post',draft:{walletId:'test'}})};
  const get=(items,opts=ledger)=>c.quickConnectNoticeCandidate(items,[],[],[],opts);
  assert.equal(get([item]).walletId,'test');
  assert.equal(get([item, {...item,id:'two'}]),null);
  assert.equal(get([{...item,status:'Reviewed'}]),null);
  assert.equal(get([{...item,conflict:{}}]),null);
  assert.equal(get([{...item,summary:{...item.summary,ruleId:'tolerant'}}]),null);
  assert.equal(get([{...item,summary:{...item.summary,refHash:''}}]),null);
  assert.equal(get([{...item,summary:{...item.summary,scamFlags:['risk']}}]),null);
  assert.equal(get([item],{...ledger,possibleManualMatches:()=>[{}]}),null);
  assert.equal(get([item],{...ledger,preview:()=>({action:'hold'})}),null);
});

test('quick confirmation awaits explicit verification and rejects changes during the prompt',async()=>{
  const {c}=setup();
  const item=record('clean',{version:1,summary:{kind:'receive',direction:'in',currency:'EGP',confidence:95,
    confidenceBand:'high',ruleId:'vf-t1',refHash:'a'.repeat(32),amountMinor:9900,walletLast4:'2222'}});
  c.getWallets=()=>[]; c.active=()=>[];
  c.ConnectLedger.preview=()=>({action:'post',draft:{walletId:'wallet'}});
  c.ConnectLedger.possibleManualMatches=()=>[];
  c.state.connect.items=[item];c.state.connect.noticeItems=[item];c.state.connect.feed='ready';
  const expected={source:c.state.connect.source,scope:c.state.connect.noticeScope,version:1,walletId:'wallet'};
  let called=0;
  c.bellConfirm=async(id,opts)=>{assert.equal(id,'clean');assert.equal(opts,expected);called++;};
  c.toast=()=>{};
  const button={disabled:false};
  c.askConfirm=async copy=>{assert.match(copy,/الإشعار لوحده مش دليل/);return false;};
  await c.confirmConnectFromNotice('clean',expected,button);
  assert.equal(called,0);
  c.askConfirm=async()=>{c.state.connect.items=[{...item,version:2}];return true;};
  await c.confirmConnectFromNotice('clean',expected,button);
  assert.equal(called,0);
  c.state.connect.items=[item];
  c.askConfirm=async()=>true;
  await c.confirmConnectFromNotice('clean',expected,button);
  assert.equal(called,1);
});

test('authorized private receipt fields keep the correct sender and recipient roles',()=>{
  const {c}=setup();
  const incoming=record('in',{hasPrivate:true,summary:{kind:'receive',direction:'in',amountMinor:100,
    walletLast4:'2222'}});
  const outgoing=record('out',{hasPrivate:true,summary:{kind:'send',direction:'out',amountMinor:100,
    walletLast4:'2222'}});
  c.state.connect.feed='ready';
  c.state.connect.priv={in:{name:'اسم <الراسل>',phone:'01000001111',walletPhone:'01000002222',reference:'REF-111'},
    out:{name:'اسم غير مطلوب',phone:'01000003333',walletPhone:'01000002222',reference:'REF-222'}};
  const inbound=c.connectNoticeDetails([incoming]);
  assert.match(inbound,/رقم محفظتك المستقبِلة[\s\S]*?010 0000 2222/);
  assert.match(inbound,/رقم المُرسِل[\s\S]*?010 0000 1111/);
  assert.match(inbound,/اسم الراسل[\s\S]*?اسم &lt;الراسل&gt;/);
  assert.match(inbound,/رقم العملية[\s\S]*?REF-111/);
  const outbound=c.connectNoticeDetails([outgoing]);
  assert.match(outbound,/رقم محفظتك المُرسِلة[\s\S]*?010 0000 2222/);
  assert.match(outbound,/رقم المستلِم[\s\S]*?010 0000 3333/);
  assert.match(outbound,/REF-222/);
  assert.doesNotMatch(outbound,/اسم الراسل|اسم غير مطلوب/);
  assert.doesNotMatch(c.connectNoticeDetails([{...incoming,privateErasedAt:1700000000000}]),/010 0000 1111|REF-111/);
  c.cloudUser={uid:'another'};
  assert.doesNotMatch(c.connectNoticeDetails([incoming]),/010 0000 1111|REF-111/);
  c.cloudUser={uid:'first'}; c.state.locked=true;
  assert.doesNotMatch(c.connectNoticeDetails([incoming]),/010 0000 1111|REF-111/);
});

function autoFixture(id, overrides = {}) {
  return record(id, {status:'Reviewed', autoCommitted:true, summary:{kind:'receive', direction:'in', amountMinor:9500, currency:'EGP'},...overrides});
}
function autoSetup(store) {
  const h=setup(store);
  const c=h.c;
  c.fbAuth={currentUser:c.cloudUser};
  c.state.connect.feed='ready';
  c.state.connect.refused={};
  c.state.connect.justPosted=0;
  c.toast=()=>{};
  c.connectBellCount=()=>({toPost:c.state.connect.items.map(item=>({item}))});
  return h;
}
test('only a verified successful automatic ledger write displays the amount, never pending or unsuccessful writes',async()=>{
  const {c,views}=autoSetup();
  for (const [item,result] of [
    [autoFixture('failed'),{ok:false,saved:false}],
    [autoFixture('already'),{ok:true,skipped:true,saved:false}],
    [autoFixture('in-memory'),{ok:true,saved:false}],
    [autoFixture('conflict',{conflict:{resolved:true}}),{ok:true,saved:true}],
    [autoFixture('not-reviewed',{status:'Pending Review'}),{ok:true,saved:true}],
    [autoFixture('manual',{autoCommitted:false}),{ok:true,saved:true}]
  ]) {
    c.postConnectItem=async()=>result;
    await c.connectApply([item],{fromCache:false});
    assert.doesNotMatch(views.connBanner?.innerHTML || '',/اتسجّلت تلقائيًا/);
  }
  c.postConnectItem=async()=>({ok:true,saved:true});
  await c.connectApply([autoFixture('new')],{fromCache:true});
  assert.equal(views.connBanner,undefined);
  await c.connectApply([autoFixture('new')],{fromCache:false});
  const markup=views.connBanner.innerHTML;
  assert.match(markup,/العملية اتسجّلت تلقائيًا في الدفتر/);
  assert.match(markup,/استلام: <bdi>٩٥٫٠٠<\/bdi> جنيه/);
  assert.doesNotMatch(markup,/تأكيد وتسجيل|افتح الوارد/);
  views.connBanner.querySelector('[data-auto-open]').onclick();
  assert.equal(views.connBanner,undefined);
});

test('automatic success notices wait for an open page and deduplicate per account and ledger across reloads',async()=>{
  const h=autoSetup(), {c,views,events}=h;
  c.document.hidden=true;
  c.postConnectItem=async()=>({ok:true,saved:true});
  await c.connectApply([autoFixture('one')],{fromCache:false});
  assert.equal(views.connBanner,undefined);
  c.document.hidden=false; events.visibilitychange();
  assert.match(views.connBanner.innerHTML,/٩٥٫٠٠/);
  const first=views.connBanner;
  await c.connectApply([autoFixture('one')],{fromCache:false});
  assert.equal(views.connBanner,first);
  first.querySelector('[data-auto-dismiss]').onclick();
  const r=autoSetup(h.storage);
  r.c.postConnectItem=async()=>({ok:true,saved:true});
  await r.c.connectApply([autoFixture('one')],{fromCache:false});
  assert.equal(r.views.connBanner,undefined);
  r.c.PROFILE='ledger-two';
  r.c.state.connect.noticeScope=r.c.makeConnectNoticeScope(r.c.cloudUser.uid,r.c.PROFILE,'shop');
  await r.c.connectApply([autoFixture('one')],{fromCache:false});
  assert.match(r.views.connBanner.innerHTML,/٩٥٫٠٠/);
});

test('an authentication or source change during save never displays a prior-account notice',async()=>{
  const {c,views}=autoSetup();
  c.postConnectItem=async()=>{
    c.fbAuth.currentUser={uid:'elsewhere'};
    return {ok:true,saved:true};
  };
  await c.connectApply([autoFixture('sensitive')],{fromCache:false});
  assert.equal(views.connBanner,undefined);
  c.fbAuth.currentUser=c.cloudUser;
  c.postConnectItem=async()=>{
    c.state.connect.source={noticeOrg:'other-shop'};
    return {ok:true,saved:true};
  };
  await c.connectApply([autoFixture('stale')],{fromCache:false});
  assert.equal(views.connBanner,undefined);
});

test('cross-device success requires matching confirmed cloud provenance, persisted active entry, and live receipt scope',()=>{
  const {c,views}=autoSetup();
  const now=Date.now(), id='a'.repeat(64), importId='connect:'+id;
  const receipt=autoFixture(id);
  const ledger={id:importId, sourceImportId:importId, automaticReceiptId:id, amount:95, at:now-1, type:'سحب'};
  c.ConnectLedger.alreadyPosted=([entry],it)=>entry?.sourceImportId==='connect:'+it.id;
  c.state.connect.noticeItems=[receipt];
  c.active=()=>[ledger];
  const queue=(row,args={})=>c.queueSyncedAutoPosts({txns:[row]},args.source || c.state.connect.source,
    args.scope || c.state.connect.noticeScope,args.uid || c.cloudUser.uid,now);
  assert.equal(queue({...ledger, automaticReceiptId:undefined}),false); // manual
  assert.equal(queue({...ledger, amount:96}),false);
  assert.equal(queue({...ledger, amount:96},{uid:'another-account'}),false);
  assert.equal(queue(ledger,{scope:'another-ledger'}),false);
  c.state.connect.feed='offline';
  assert.equal(queue(ledger),false);
  c.state.connect.feed='ready';
  c.active=()=>[];
  assert.equal(queue(ledger),false); // disappeared or was rolled back in local merge
  c.active=()=>[ledger];
  assert.equal(queue(ledger),true);
  c.renderConnectNotice();
  assert.match(views.connBanner.innerHTML,/٩٥٫٠٠/);
  views.connBanner.querySelector('[data-auto-dismiss]').onclick();
  assert.equal(queue(ledger),false); // repeated sync is not a second notification
});

test('ledger cloud evidence requires non-cached server metadata and complete non-pending chunks',async()=>{
  const tests=[
    [{fromCache:false,hasPendingWrites:false},{fromCache:false,hasPendingWrites:false},true],
    [{fromCache:true,hasPendingWrites:false},{fromCache:false,hasPendingWrites:false},false],
    [{fromCache:false,hasPendingWrites:false},{fromCache:false,hasPendingWrites:true},false]
  ];
  for(const [meta,chunk,expected] of tests) {
    const snapshot=(metadata,data)=>({exists:true,metadata,data:()=>data});
    const source={doc:id=>({read:()=>id.endsWith('_meta')?snapshot(meta,{n:1,t:11}):
      snapshot(chunk,{t:11,s:JSON.stringify({txns:[{id:'fixture'}]})})})};
    const c=vm.createContext({PROFILE:'main',cloudCache:{t:0,str:''},ledgerCol:()=>source,firestoreGet:async ref=>ref.read()});
    vm.runInContext(html.slice(html.indexOf('async function readCloudLedger('), html.indexOf('async function cloudPush(')),c);
    let evidence;
    const data=await c.cloudFetch(false, value=>{evidence=value;});
    assert.equal(data.txns[0].id,'fixture');
    assert.equal(evidence,expected);
  }
});

test('receipt numbers preserve all digits in readable groups and refuse masked or fabricated values',()=>{
  const {c}=setup(), phone=c.formatConnectReceiptPhone;
  assert.equal(phone('01012345678'),'010 1234 5678');
  assert.equal(phone('٠١١-۱۲۳۴-٥٦٧٨'),'011 1234 5678');
  assert.equal(phone('+20 (12) 1234-5678'),'+20 12 1234 5678');
  assert.equal(phone('0020 15 1234-5678'),'0020 15 1234 5678');
  assert.equal(phone('+1 (212) 555-0123'),'+12125550123');
  for (const invalid of ['***5678','5678','+20 *** 5678','010x12345678','1234567890123456','']) assert.equal(phone(invalid),'');
});

test('authenticated inbox and detailed app receipt show only a verified message balance, including zero, in both directions',()=>{
  const {c}=setup();
  const balanceLabel='رصيد الخط بعد العملية (من الإشعار)';
  const incoming=record('in',{hasPrivate:true});
  const outgoing=record('out',{hasPrivate:true,summary:{kind:'send',direction:'out',amountMinor:1200}});
  c.state.connect.feed='ready';
  c.state.connect.priv={in:{phone:'01012345678',balanceAfterMinor:10005},out:{phone:'+20 12 1234 5678',balanceAfterMinor:0}};
  const row=(item,detail=true)=>c.connectReceiptFields(item,detail).find(x=>x[0]===balanceLabel);
  assert.equal(row(incoming)[1],'100.05 ج.م');
  assert.equal(row(outgoing)[1],'0.00 ج.م');
  assert.equal(row(incoming,false),undefined); // generic notifications never request balance.
  const inbound=c.connectNoticeDetails([incoming]), outward=c.connectNoticeDetails([outgoing]);
  assert.match(inbound,/<bdi dir="ltr">010 1234 5678<\/bdi>/);
  assert.match(inbound,/100\.05 ج\.م/);
  assert.match(outward,/<bdi dir="ltr">\+20 12 1234 5678<\/bdi>/);
  assert.match(outward,/رصيد الخط بعد العملية[\s\S]*?0\.00 ج\.م/);
  c.state.connect.priv.in={balanceAfterMinor:null};
  assert.deepEqual(Array.from(row(incoming)),[balanceLabel,'','auto','غير متاح في الإشعار']);
  c.state.connect.priv.in=null;
  assert.equal(row(incoming)[3],'جارِ تحميل التفاصيل…');
  c.state.connect.priv.in={balanceAfterMinor:-1};
  assert.deepEqual(Array.from(row(incoming)),[balanceLabel,'','auto','غير متاح في الإشعار']);
  c.state.connect.priv.in={balanceAfterMinor:10005};
  assert.equal(row({...incoming,privateErasedAt:1})[1],'');
  c.fbAuth.currentUser={uid:'elsewhere'};
  assert.equal(row(incoming),undefined);
  assert.doesNotMatch(c.connectNoticeDetails([incoming]),/100\.05|رصيد الخط بعد العملية/);
});

test('Windows receives a payload-free recorded signal only for a new saved operation after the live baseline', async () => {
  const {c}=autoSetup();
  const calls=[];
  c.window.mohafzatyWindows={receptionRecorded:(...args)=>calls.push(args)};
  c.document.hidden=true;
  c.postConnectItem=async()=>({ok:true,saved:true});
  const now=Date.now();
  await c.connectApply([autoFixture('initial',{createdAt:now-2000})],{fromCache:false});
  assert.deepEqual(calls,[]);
  c.state.connect.windowsRecordedBaseline.started=now-1000;
  const current=autoFixture('live',{createdAt:now});
  await c.connectApply([current],{fromCache:false});
  await c.connectApply([current],{fromCache:false});
  assert.deepEqual(calls,[[]]);
  await c.connectApply([autoFixture('cached',{createdAt:now})],{fromCache:true});
  await c.connectApply([autoFixture('reconnect',{createdAt:now})],{fromCache:false});
  assert.deepEqual(calls,[[]]);
});
