'use strict';

const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const android=path.join(__dirname,'../android/app/src/main');
const mount=require(android+'/assets/connect/pending-review.js').mount;
const ID='2c5675a6-c9cc-46fd-9c88-7964b2483db0';
const ID2='3c5675a6-c9cc-46fd-9c88-7964b2483db1';
class Element {
  constructor(tag='div'){this.tag=tag;this.children=[];this.events={};this.attrs={};this.textContent='';}
  append(...children){this.children.push(...children);}
  replaceChildren(){this.children=[];}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(k,fn){this.events[k]=fn;}
}
function setup(start, startResult='started', withExclude=false){
  const names=['pending-review','pending-feedback','pending-rows','pending-pages','pending-prev','pending-next','pending-position'];
  const map=Object.fromEntries(names.map(id=>[id,new Element()]));
  const calls=[], offsets=[], exclusions=[], timers=[];
  let data=start; const bridge={pendingReview(offset){offsets.push(offset);return JSON.stringify(typeof data==='function'?data(offset):data);},
    retryPending(id){calls.push(id);return startResult;}};
  if (withExclude) bridge.confirmExcludePending=id=>exclusions.push(id);
  const doc={getElementById:id=>map[id],createElement:tag=>new Element(tag)};
  const ui=mount({document:doc,setTimeout(fn){return timers.push(fn);}},bridge);
  const open=()=>{map['pending-review'].open=true;map['pending-review'].events.toggle();};
  return {map,calls,offsets,exclusions,timers,ui,open,setData(v){data=v;},rows:()=>map['pending-rows'].children,feedback:()=>map['pending-feedback'].textContent};
}
const p=(id=ID,k='receive')=>({id,kind:k,queuedAt:1760000000000,attemptAt:1760000100000,reason:'denied'});
const page=(rows,opts={})=>({ready:true,rows,busy:false,total:rows.length,offset:0,step:20,...opts});

test('details opens a local, minimal list with a real timestamp and last refusal',()=>{
  const t=setup(page([{...p(),private:{counterpartyPhone:'SECRET_PHONE'},rawText:'SECRET_SMS'}]));
  assert.equal(t.offsets.length,0);
  t.open();
  assert.equal(t.rows()[0].children[0].children[0].textContent,'استلام');
  assert.match(t.rows()[0].children[0].children[1].textContent,/اتضافت على الموبايل:/);
  assert.match(t.rows()[0].children[0].children[2].textContent,/السيرفر رفض حفظ المعاملة/);
  const dom=JSON.stringify(t.rows());
  assert.doesNotMatch(dom,/SECRET_PHONE|SECRET_SMS|2c5675a6/);
});
test('retry sends only the chosen ID, blocks a double click and keeps a failed row',()=>{
  const t=setup(page([p(),p(ID2,'send')]));
  t.open(); const clicked=t.rows()[1].children[1];
  clicked.onclick(); clicked.onclick();
  assert.deepEqual(t.calls,[ID2]);
  assert.match(t.feedback(),/جارِ إعادة/);
  assert.ok(t.rows().every(row=>row.children[1].disabled));
  t.ui.onResult('failed');
  assert.match(t.feedback(),/لسه محفوظة/);
  assert.equal(t.rows().length,2);
  assert.ok(t.rows().every(row=>!row.children[1].disabled));
});
test('accepted retry refreshes the projection without removing any other row',()=>{
  const t=setup(page([p(),p(ID2,'send')]));
  t.open(); t.rows()[0].children[1].onclick();
  t.setData(page([p(ID2,'send')])); t.ui.onResult('sent');
  assert.match(t.feedback(),/وصلت أو كانت موجودة/);
  assert.equal(t.rows().length,1);
  assert.equal(t.rows()[0].children[0].children[0].textContent,'تحويل صادر');
});
test('unavailable binding does not expose controls; old pending items need no invented result',()=>{
  const t=setup({ready:false,rows:[]});
  t.open(); assert.equal(t.rows()[0].textContent,'قائمة المعاملات غير متاحة للربط الحالي.');
  t.setData(page([{id:ID,kind:'<script>',queuedAt:0,attemptAt:0}]));
  t.ui.onSync({pending:1,sync:{at:1}});
  assert.equal(t.rows()[0].children[0].children[0].textContent,'عملية غير محددة');
  assert.match(t.rows()[0].children[0].children[2].textContent,/مفيش نتيجة/);
});
test('busy sync disables retry and switching pages keeps batches bounded',()=>{
  const t=setup(offset=>page([p()],{offset,total:43,busy:true}));
  t.open();
  assert.equal(t.rows()[0].children[1].disabled,true);
  assert.equal(t.map['pending-pages'].hidden,false);
  t.setData(offset=>page([offset ? p(ID2,'send') : p()],{offset,total:43}));
  t.ui.onSync({pending:43,sync:{at:3,running:false}}); t.map['pending-next'].onclick();
  assert.equal(t.offsets.at(-1),20);
  assert.equal(t.rows()[0].children[0].children[0].textContent,'تحويل صادر');
});
test('native integration shares the mutex, checks binding, reuses submit without auto-post, and skips bulk/purge',()=>{
  const src=fs.readFileSync(android+'/java/com/mohafzatypro/app/ConnectClient.java','utf8');
  const single=src.slice(src.indexOf('static String retryPending'),src.indexOf('static String excludePending'));
  assert.match(single,/syncLock\.compareAndSet\(false,true\)/);
  assert.match(single,/PendingReview\.find\(PendingStore\.list\(app\),binding,id\)/);
  assert.match(single,/binding\.equals\(CaptureState\.binding\(app\)\)/);
  assert.match(single,/submit\(app,item,false\)/);
  assert.match(single,/syncLock\.set\(false\)/);
  assert.doesNotMatch(single,/syncSoon|syncNow|purgeExpired|reportCaptureContact|PendingStore\.remove/);
  assert.match(src,/if \(code == 200\) \{[\s\S]{0,160}PendingStore\.remove/);
  const native=fs.readFileSync(android+'/java/com/mohafzatypro/app/PendingReview.java','utf8');
  assert.match(native,/id\.equals\(o\.optString\("id"\)\) && binding\.equals\(o\.optString\("binding"\)\)/);
  const projection=native.slice(native.indexOf('JSONObject row ='),native.indexOf('list.put(row)'));
  assert.doesNotMatch(projection,/counterparty|balance|amount|raw|reference|binding/);
});


test('exclude asks native confirmation for only the selected entry before any list change',()=>{
  const t=setup(page([p(),p(ID2,'send')]),'started',true);
  t.open();
  assert.equal(t.rows()[1].children[2].textContent,'استبعاد من المعلّقات');
  t.rows()[1].children[2].onclick();
  assert.deepEqual(t.exclusions,[ID2]);
  assert.deepEqual(t.calls,[]);
  assert.equal(t.rows().length,2);
  t.setData(page([p()]));
  t.ui.onResult('excluded');
  assert.equal(t.rows().length,1);
  assert.equal(t.rows()[0].children[0].children[0].textContent,'استلام');
  assert.match(t.feedback(),/الدفتر والرصيد زي ما هما/);
});

test('busy and failed exclusion do not remove or retry any row',()=>{
  const t=setup(page([p()],{busy:true}),'started',true);
  t.open();
  assert.equal(t.rows()[0].children[2].disabled,true);
  t.rows()[0].children[2].onclick();
  assert.deepEqual(t.exclusions,[]);
  t.setData(page([p()]));
  t.ui.onResult('exclude_failed');
  assert.equal(t.rows().length,1);
  assert.match(t.feedback(),/ما قدرناش نستبعد/);
  assert.deepEqual(t.calls,[]);
});

test('native confirm is positive-only and exclusion is local and locked to the selected binding',()=>{
  const java=android+'/java/com/mohafzatypro/app/';
  const activity=fs.readFileSync(java+'NotificationAccessActivity.java','utf8');
  const dialog=activity.slice(activity.indexOf('void confirmExcludePending'),activity.indexOf('public void requestNotifications'));
  assert.match(dialog,/setNegativeButton\("رجوع", null\)/);
  assert.match(dialog,/setPositiveButton[\s\S]*ConnectClient\.excludePending\(NotificationAccessActivity\.this,binding,id/);
  const src=fs.readFileSync(java+'ConnectClient.java','utf8');
  const excluded=src.slice(src.indexOf('static String excludePending'),src.indexOf('static JSONObject syncStatus'));
  assert.match(excluded,/syncLock\.compareAndSet\(false,true\)/);
  assert.match(excluded,/confirmedBinding\.equals\(CaptureState\.binding\(app\)\)/);
  assert.match(excluded,/PendingStore\.exclude\(app,confirmedBinding,id\)/);
  assert.doesNotMatch(excluded,/\bsubmit\(|\brequest\(|lastSuccessAt|PendingStore\.remove/);
  const js=fs.readFileSync(android+'/assets/connect/notification-access.js','utf8');
  assert.match(js,/else if \(s.pending && sy.reason\)/);
});


test('exclusion becomes available when a background send finishes without a screen event',()=>{
  const t=setup(page([p()],{busy:true}),'started',true);
  t.open();
  assert.equal(t.rows()[0].children[2].disabled,true);
  assert.equal(t.timers.length,1);
  t.setData(page([p()]));
  t.timers.shift()();
  assert.equal(t.rows()[0].children[2].disabled,false);
  assert.equal(t.timers.length,0);
});
