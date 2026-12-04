'use strict';
const { test }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const html=fs.readFileSync(path.resolve(__dirname,'../../site/app/index.html'),'utf8');
const bell=vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../site/app/connect-bell-view.js'),'utf8')+';globalThis.ConnectBellView');
const escape=x=>String(x).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
test('header exposes six actions and no separate legacy Account tile or launcher',()=>{
  const code=html.slice(html.indexOf('function walletShortcut('),html.indexOf('function currentLegacyReview'));
  const c={esc:escape, document:{body:{classList:{contains:()=>false}}}, currentTenant:()=>({name:'<فرع>'}),
    getCurrentUser:()=>({role:'admin',name:'اختبار'}), S:()=>({shopName:'محل'}),
    navIcon:()=>'<svg></svg>', connectBellChip:()=>bell.connectBellChip({state:{connect:{source:{}}},connectBellCount:()=>({count:3})})};
  const result=vm.runInNewContext(code+';headerHtml()',c);
  assert.equal((result.match(/<button/g)||[]).length,6);
  for(const action of ['bell','tenantModal','userModal','acct','toggleDark','openAssistant']) assert.ok(result.includes('data-act="'+action+'"'));
  assert.match(result,/الإشعارات/);
  assert.match(result,/aria-pressed="false"/);
  assert.match(result,/&lt;فرع&gt;/);
  assert.doesNotMatch(result,/openProfiles|>الحسابات</);
  assert.doesNotMatch(html,/walletProfilesLauncher|إدارة الفروع والمؤسسات \(Multi-Tenancy\)/);
});
test('bell routes to setup if unlinked for an owner and preserves hidden unlinked cashier button',()=>{
  const htmlFor=(source,role,count)=>bell.connectBellChip({state:{connect:{source}},getCurrentUser:()=>({role}),connectBellCount:()=>({count})});
  assert.equal(htmlFor(null,'cashier',0),'');
  assert.match(htmlFor(null,'admin',0),/data-act="tab" data-tab="connect"/);
  assert.match(htmlFor({},'admin',0),/id="bellBadge"[^>]* hidden/);
  assert.match(htmlFor({},'admin',103),/>99\+</);
});
test('old local ledgers remain selectable under branches without mutation or duplicates',()=>{
  const code=html.slice(html.indexOf('function legacyTenantChoices('),html.indexOf('function showTenantModal('));
  const previous=[{id:'p1',name:'دفتر سابق'},{id:'p2',name:'موجود بالفعل'},{id:'p1',name:'تكرار'},{id:'broken"',name:'تالف'}];
  const c={lsGet:key=>{assert.equal(key,'wl:profiles');return JSON.stringify(previous);}};
  vm.runInNewContext(code,c);
  assert.deepEqual(Array.from(c.legacyTenantChoices([{id:'p2'}]),x=>x.name),['دفتر سابق']);
});
