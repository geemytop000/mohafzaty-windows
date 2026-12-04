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
    document,window:{addEventListener(type,fn){events[type]=fn;}},PROFILE:'main',cloudUser:{uid:'first'},
    state:{connect:{source,items:[],noticeItems:[]},txns:[],tab:'home'},
    ConnectLedger:{alreadyPosted: (txns,it)=>txns.includes(it.id)},
    esc:value=>String(value).replace(/[<>&]/g,ch=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[ch])),
    $:id=>views[id]||null, lsGet:key=>storage.get(key),lsSet:(key,value)=>storage.set(key,value),
    getCurrentUser:()=>({role:'owner'}),walletTourDialog:null,captureApprovalBusy:false,
    goTab:id=>tabs.push(id), render:()=>{},connectLoadPrivate:async()=>false,connectUpdateBadge:()=>{},
    connectBellCount:()=>({toPost:[]})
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
  reopened.c.cloudUser={uid:'second'};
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
  const content=c.desktopConnectNoticeDetails([older,newer]);
  assert.match(content,/تفاصيل آخر عملية وصلت/);
  assert.match(content,/٢٤٠٫٥/);
  assert.match(content,/تحويل صادر/);
  assert.match(content,/فودافون كاش/);
  assert.match(content,/آخر ٤ أرقام: 2222/);
  assert.match(content,/وقت العملية/);
  assert.doesNotMatch(content,/أورنج|01000002222|PRIVATE|sensitive-ref/);
  const bad=record('x',{summary:{kind:'receive',direction:'in',amountMinor:100,provider:'<script>',walletLast4:'01000002222',occurredAt:'unknown'}});
  assert.match(c.desktopConnectNoticeDetails([bad]),/وقت الوصول[\s\S]*?غير متاح/);
  assert.doesNotMatch(c.desktopConnectNoticeDetails([bad]),/<script>|01000002222/);
});
