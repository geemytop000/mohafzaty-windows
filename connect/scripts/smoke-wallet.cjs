const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const url = new URL(process.env.WALLET_TEST_URL || 'http://127.0.0.1:4188');
assert(['127.0.0.1', 'localhost'].includes(url.hostname), 'Use an isolated local test server');
const base = url.origin;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
 for(const width of [390,1440]){
  const p=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block'});
  await p.addInitScript(()=>{
   if(localStorage.getItem('fixture-seeded')) return;
   localStorage.setItem('fixture-seeded','1');
   localStorage.setItem('wl:uid','legacy-owner');
   localStorage.setItem('wallet:pending-imports:main:legacy-owner',JSON.stringify([
    {id:'first',fingerprint:'old1',createdAt:1796120000000,amount:42.5,type:'سحب',walletId:'test',raw:'MUST_NOT_RENDER'},
    {id:'copy',fingerprint:'old1',createdAt:1796120000000,amount:42.5,type:'سحب',walletId:'test'},
   ]));
  });
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.origin===base && u.pathname==='/app/'){
    const response=await r.fetch();
    const body=(await response.text()).replace('function connectErrMsg(e) {',`
      window.pilotHarness = {state, bellConfirm, connectApply, connectAttach, connectDetach, connectBoot};
      function connectErrMsg(e) {
    `);
    return r.fulfill({response,body});
   }
   if (u.origin===base && ['/api/pairing','/api/pair/confirm'].includes(u.pathname)) {
    const data = r.request().postDataJSON();
    assert.equal(r.request().headers().authorization,'Bearer synthetic-wallet-session');
    assert.equal(data.ledgerId,'main');
    const qr = JSON.stringify({v:1,org:'fixture-shop',code:'a'.repeat(32),project:'demo-mohafzaty'});
    if (u.pathname==='/api/pairing') return r.fulfill({json:{payload:qr,expiresAt:Date.now()+60000}});
    assert.equal(data.requestId,'b'.repeat(32));
    assert.equal(data.qr,qr);
    return r.fulfill({json:{paired:true}});
   }
   if(u.origin===base) return r.continue();
   if(!u.pathname.includes('/firebasejs/')) return r.abort();
   const body=u.pathname.endsWith('/firebase-app-compat.js')?`
    const u={uid:'legacy-owner',emailVerified:true,getIdToken:async()=> 'synthetic-wallet-session'};
    const inner={doc:()=>({get:async()=>({exists:false})})};
    window.firebase={apps:[{}],auth:()=>({currentUser:u,onAuthStateChanged(cb){cb(u)}}),
      firestore:()=>({settings(){},collection:()=>({doc:()=>({collection:()=>inner})})})};
   `:'';
   return r.fulfill({body,contentType:'application/javascript'});
  });
  assert.equal((await p.goto(base+'/connect')).status(),200);
  assert.equal(await p.locator('h1').count(),1);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await p.goto(base+'/app/');
  await p.locator('#frShop').fill('محل اختبار');
  await p.locator('#frP1').fill('fixture-password');
  await p.locator('#frP2').fill('fixture-password');
  await p.locator('#frOk').click();
  const nav = p.getByRole('navigation',{name:'أقسام التطبيق'});
  const more = nav.getByRole('button',{name:'المزيد'});
  for (const layoutWidth of (width === 390 ? [360,390,768] : [1024,1366,1920])) {
   await p.setViewportSize({width:layoutWidth,height:900});
   assert.equal(await p.evaluate(()=>document.querySelector('#app').dir),'rtl');
   await p.waitForFunction(expected=>{
    const liveNav = document.querySelector('.wallet-nav');
    return liveNav && getComputedStyle(liveNav).position === expected;
   },layoutWidth < 1024 ? 'fixed' : 'sticky');
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),layoutWidth);
  }
  await p.setViewportSize({width,height:900});
  for (const dark of [false,true]) {
   if (dark) await p.locator('[data-act="toggleDark"]').click();
   assert.equal(await p.evaluate(()=>document.body.classList.contains('dark-mode')),dark);
   if (process.env.WALLET_SCREENSHOT_DIR) {
    await p.screenshot({path:`${process.env.WALLET_SCREENSHOT_DIR}/home-${width}-${dark ? 'dark' : 'light'}.png`});
   }
   for (const id of ['ops','cust','rep','home']) {
    await nav.locator(`[data-tab="${id}"]`).click();
    assert.equal(await nav.locator(`[data-tab="${id}"]`).getAttribute('aria-current'),'page');
   }
  }
  await p.evaluate(()=>{
   const state = pilotHarness.state;
   state.txns.push(
    {id:'customer-receivable', type:'دائن', name:'عميل ألف', amount:500, date:'2026-12-01', phone:'01000000001'},
    {id:'customer-payable', type:'مدين', name:'عميل باء', amount:100, date:'2026-12-01'}
   );
  });
  await nav.locator('[data-tab="cust"]').click();
  const group = p.locator('.wallet-customers');
  const search = group.getByRole('searchbox',{name:'بحث بالاسم أو رقم الهاتف'});
  const totals = await group.locator('.stats').innerText();
  assert.match(totals,/500/);
  assert.match(totals,/100/);
  assert.equal(await group.locator('.cust').count(),2);
  assert.match(await group.getByRole('link',{name:/تذكير واتساب/}).getAttribute('href'),/^https:\/\/wa\.me\//);
  await search.fill('٠١٠٠٠٠٠٠٠٠١');
  assert.equal(await group.locator('.cust').count(),1);
  assert.equal(await group.getByRole('button',{name:'عميل ألف'}).count(),1);
  assert.equal(await group.locator('.stats').innerText(),totals);
  await search.fill('باء');
  assert.equal(await group.getByRole('button',{name:'عميل باء'}).count(),1);
  await search.fill('نتيجة غير موجودة');
  await group.getByText('مفيش عملاء مطابقين للبحث.').waitFor();
  await search.fill('');
  if (process.env.WALLET_SCREENSHOT_DIR) {
   await p.screenshot({path:`${process.env.WALLET_SCREENSHOT_DIR}/customers-${width}-dark.png`});
   await p.locator('[data-act="toggleDark"]').click();
   await p.screenshot({path:`${process.env.WALLET_SCREENSHOT_DIR}/customers-${width}-light.png`});
   await p.locator('[data-act="toggleDark"]').click();
  }
  await group.getByRole('button',{name:'عميل باء'}).press('Enter');
  assert.equal(await p.locator('#searchBox').inputValue(),'عميل باء');
  await p.evaluate(()=>{
   pilotHarness.state.txns = pilotHarness.state.txns.filter(t=>!t.id.startsWith('customer-'));
  });
  await p.locator('[data-act="resetFilters"]').click();
  await nav.getByRole('button',{name:'العمليات',exact:true}).click();
  await p.getByRole('button',{name:'+ عملية إيداع / سحب',exact:true}).click();
  await p.locator('select[data-bind="draftMain.type"]').waitFor();
  assert.equal(await p.locator('#searchBox').count(),1);
  await p.getByRole('button',{name:'إغلاق',exact:true}).click();
  assert.equal(await p.locator('select[data-bind="draftMain.type"]').count(),0);
  await nav.getByRole('button',{name:'الرئيسية'}).click();
  await nav.getByRole('button',{name:'التقارير',exact:true}).click();
  await p.emulateMedia({media:'print'});
  await p.evaluate(()=>document.body.classList.add('print-rep'));
  assert.equal(await p.locator('.rep-print').isVisible(),true);
  assert.equal(await nav.isVisible(),false);
  await p.evaluate(()=>document.body.classList.remove('print-rep'));
  await p.emulateMedia({media:'screen'});
  await p.evaluate(()=>{pilotHarness.state.authUntil = 0;});
  if (width < 1024) await more.click();
  const settingsLink = nav.locator('[data-tab="set"]');
  await settingsLink.click();
  await p.locator('#pwCancel').click();
  assert.equal(await p.locator('#wallet-settings-title').count(),0);
  await settingsLink.click();
  await p.locator('#pwModalInput').fill('fixture-password');
  await p.locator('#pwOk').click();
  await p.locator('#wallet-settings-title').waitFor();
  const section = key => p.locator(`details[data-settings-group="${key}"]`);
  assert.equal(await p.locator('.wallet-settings details[open]').count(),0);
  for (const [key, action] of [
   ['business','saveSettings'], ['balances','saveOpening'],
   ['security','togglePwMode'], ['backup','restorePick']
  ]) {
   const summary = section(key).locator('summary');
   await summary.focus();
   await summary.press('Enter');
   await section(key).locator(`[data-act="${action}"]`).first().waitFor();
  }
  await section('audit').locator('summary').click();
  await section('audit').locator('.wallet-settings-content').waitFor();
  await section('balances').locator('[data-act="adjflow"]').last().click();
  assert.equal(await p.locator('.wallet-settings details[open]').count(),5);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  for (const dark of [true,false]) {
   if (!dark) await p.locator('[data-act="toggleDark"]').click();
   assert.equal(await p.evaluate(()=>document.body.classList.contains('dark-mode')),dark);
   assert.equal(await p.locator('.wallet-settings details[open]').count(),5);
   if (process.env.WALLET_SCREENSHOT_DIR) {
    await p.evaluate(()=>window.scrollTo(0,0));
    await p.screenshot({path:`${process.env.WALLET_SCREENSHOT_DIR}/settings-${width}-${dark ? 'dark' : 'light'}.png`});
   }
  }
  await nav.getByRole('button',{name:'الرئيسية'}).click();
  if (width < 1024) await more.click();
  await nav.getByRole('button',{name:/الاستقبال التلقائي/}).click();
  assert.equal(await p.locator('[data-act="pilotIssue"]').count(),0);
  await p.evaluate(()=>{document.querySelector('meta[name="connect-pairing-pilot"]').content='local';});
  await nav.getByRole('button',{name:'الرئيسية'}).click();
  if (width < 1024) await more.click();
  await nav.getByRole('button',{name:/الاستقبال التلقائي/}).click();
  await p.locator('[data-act="pilotIssue"]').click();
  await p.locator('#pilot-qr').waitFor();
  assert.doesNotMatch(await p.locator('#pilot-qr').inputValue(),/synthetic-wallet-session/);
  await p.locator('#pilot-request').fill('b'.repeat(32));
  await p.locator('[data-act="pilotConfirm"]').click();
  await p.locator('[data-ac="no"]').click();
  await p.locator('#pilot-qr').waitFor();
  await p.locator('[data-act="pilotConfirm"]').click();
  await p.locator('[data-ac="yes"]').click();
  await p.getByText('تم تأكيد الربط في الخادم التجريبي.').waitFor();
  assert.equal(await p.locator('#pilot-qr').count(),0);

  await p.getByRole('button',{name:'ربط',exact:true}).waitFor();
  await nav.getByRole('button',{name:'الرئيسية'}).click();
  await p.getByRole('button',{name:'ربط الإشعارات للدفتر'}).click();
  await p.getByRole('button',{name:'ربط',exact:true}).waitFor();
  await p.evaluate(()=>{
   pilotHarness.connectAttach({subscribe(update, error){
    window.denyInbox=()=>error({code:'permission-denied'});
    window.allowInbox=()=>update([],{fromCache:false});
    return ()=>{};
   }});
  });
  assert.equal(await p.getByRole('link',{name:'افتح إعداد الالتقاط'}).count(),0);
  await p.getByRole('status').filter({hasText:'جارِ تحميل صندوق الوارد'}).waitFor();
  if (process.env.WALLET_SCREENSHOT_DIR) {
   await p.screenshot({path:`${process.env.WALLET_SCREENSHOT_DIR}/connect-${width}-dark.png`});
  }
  await p.getByRole('button',{name:'افتح صندوق الوارد'}).click();
  await p.getByText('جارِ تحميل صندوق الوارد…').waitFor();
  await p.evaluate(()=>denyInbox());
  await p.getByText(/السيرفر رفض قراءة صندوق الوارد/).waitFor();
  await p.getByRole('button',{name:'إعادة تحميل صندوق الوارد'}).click();
  await p.evaluate(()=>allowInbox());
  await p.getByText('مفيش عمليات محتاجة مراجعة في القائمة الحالية.').waitFor();
  await p.evaluate(()=>pilotHarness.connectDetach());
  const restored = await p.evaluate(async () => {
   const key = 'wl:connect:legacy-owner';
   localStorage.setItem(key, 'connect-fixture');
   let available = false;
   const user = {uid:'connect-fixture',email:'fixture@example.test'};
   const auth = {currentUser:user,onAuthStateChanged(cb){queueMicrotask(() => cb(available ? user : null)); return ()=>{};}};
   const query = {where(){return this;},orderBy(){return this;},limit(){return this;},onSnapshot(){return ()=>{};}};
   firebase.firestore.Timestamp = {now(){return 1;}};
   const db = {collection: name => ({doc: () => name === 'users'
    ? {get:async()=>({exists:true,data:()=>({orgId:'shop-fixture',role:'reviewer'})})}
    : {collection:()=>query}})};
   firebase.apps.push({name:'connect',auth:()=>auth,firestore:()=>db});
   await pilotHarness.connectBoot();
   const retained = localStorage.getItem(key);
   available = true;
   await pilotHarness.connectBoot();
   const linked = Boolean(pilotHarness.state.connect.source);
   pilotHarness.connectDetach();
   return {retained,linked};
  });
  assert.deepEqual(restored,{retained:'connect-fixture',linked:true});
  await p.getByRole('button',{name:'عرض القائمة القديمة'}).click();
  assert.equal(await p.locator('section.card ul li').count(),1);
  assert.doesNotMatch(await p.locator('body').innerText(),/MUST_NOT_RENDER/);
  const recovery=await p.evaluate(()=>({entries:JSON.parse(localStorage.getItem('wallet:pending-imports:main:legacy-owner')).length, txns:pilotHarness.state.txns.length}));
  assert.deepEqual(recovery,{entries:2,txns:0});
  const flow=await p.evaluate(async()=>{
   const {state,bellConfirm,connectApply}=pilotHarness;
   const item={id:'mock-item',status:'Pending Review',summary:{direction:'in',amountMinor:2500,walletLast4:'2222',occurredAt:'2026-12-01T08:00:00Z'}};
   state.opening.drawer=1000;
   state.settings.wallets=[{id:'fixture-wallet',phone:'01000002222',label:'محفظة اختبار',openingBalance:0}];
   state.connect.items=[item];
   state.connect.source={decide:async()=>{throw Error('mock-rejection')}};
   await bellConfirm(item.id);
   const afterReject=state.txns.length;
   const reviewed={...item,status:'Reviewed'};
   await connectApply([reviewed],{fromCache:true});
   const afterCache=state.txns.length;
   state.connect.items=[item];
   state.connect.source={decide:async()=>reviewed};
   await bellConfirm(item.id);
   await connectApply([reviewed],{fromCache:false});
   return {afterReject,afterCache,posted:state.txns.filter(t=>t.sourceImportId==='connect:mock-item').length};
  });
  assert.deepEqual(flow,{afterReject:0,afterCache:0,posted:1});
  const countBeforeSuggestions = await p.evaluate(() => pilotHarness.state.txns.length);
  await p.evaluate(async () => {
   const {state,connectAttach}=pilotHarness;
   state.settings.wallets=[
    {id:'line-a',phone:'01000002222',label:'خط اختبار أول',openingBalance:0},
    {id:'line-b',phone:'01100003333',label:'خط اختبار ثانٍ',openingBalance:0},
    {id:'line-c',phone:'01200004444',label:'خط اختبار ثالث',openingBalance:0},
    {id:'line-d',phone:'01500004444',label:'خط اختبار رابع',openingBalance:0}
   ];
   const items=[['sim1','in','2222'],['sim2','out','3333'],['same_suffix','in','4444'],['no_sim','out',null]]
    .map(([id,direction,walletLast4])=>({id,status:'Pending Review',
     summary:{direction,walletLast4,amountMinor:5000,confidenceBand:'review',occurredAt:'2026-12-01T08:00:00Z'}}));
   connectAttach({subscribe(update){queueMicrotask(()=>update(items,{fromCache:false})); return ()=>{};}});
  });
  await p.locator('[data-act="bell"]').click();
  for (const [id, wallet, type] of [['sim1','line-a','سحب'],['sim2','line-b','ايداع'],['same_suffix','','سحب'],['no_sim','','ايداع']]) {
   assert.equal(await p.locator('select[data-bind="connect.drafts.'+id+'.walletId"]').inputValue(),wallet);
   assert.equal(await p.locator('select[data-bind="connect.drafts.'+id+'.type"]').inputValue(),type);
  }
  assert.equal(await p.evaluate(()=>pilotHarness.state.txns.length),countBeforeSuggestions);
  await p.getByRole('button',{name:'إضافة تحويل يدويًا'}).click();
  await p.locator('#mf0').selectOption('سحب');
  await p.locator('#mf1').selectOption('line-a');
  await p.locator('#mf2').fill('50');
  await p.locator('#mf3').fill('2026-12-01');
  await p.getByRole('button',{name:'مراجعة',exact:true}).click();
  await p.getByRole('button',{name:'تأكيد',exact:true}).click();
  await p.waitForFunction(()=>pilotHarness.state.txns.some(t=>t.notes==='تحويل اتسجل يدويًا من الجرس'));
  const manual = await p.evaluate(()=>pilotHarness.state.txns.filter(t=>t.notes==='تحويل اتسجل يدويًا من الجرس'));
  assert.equal(manual.length,1);
  const before = await p.evaluate(async () => {
   const {state,connectAttach} = pilotHarness;
   const item = {id:'match-fixture',status:'Reviewed',version:2,summary:{direction:'in',walletLast4:'2222',
     amountMinor:5000,occurredAt:'2026-12-01T10:00:00Z'}};
   connectAttach({
    subscribe(update){queueMicrotask(()=>update([item],{fromCache:false}));return ()=>{};},
    async decide(entry,status,note,id){window.matches=[entry.id,status,id];}
   });
   return state.txns.length;
  });
  await p.getByRole('button',{name:'اربط بتحويل يدوي متسجّل'}).click();
  await p.locator('#mf0').selectOption(manual[0].id);
  await p.getByRole('button',{name:'ربط',exact:true}).click();
  await p.waitForFunction(() => Array.isArray(window.matches));
  assert.deepEqual(await p.evaluate(()=>window.matches),['match-fixture','Matched',manual[0].id]);
  assert.equal(await p.evaluate(()=>pilotHarness.state.txns.length),before);
  await p.evaluate(async () => {
   const {state,connectApply} = pilotHarness;
   await connectApply([...state.connect.items, {
    id:'new-notice-fixture',status:'Pending Review',
    summary:{direction:'in',walletLast4:'2222',amountMinor:5750,occurredAt:'2026-12-01T11:00:00Z'}
   }], {fromCache:false});
  });
  const notice = p.locator('#connBanner');
  await notice.getByText('محتاجة تأكيدك، دوس هنا').waitFor();
  await notice.click();
  await p.locator('[data-act="bellConfirm"][data-id="new-notice-fixture"]').waitFor();
  assert.equal(await p.evaluate(()=>pilotHarness.state.txns.length),before);
  await p.close();

  const device = await browser.newPage({viewport:{width,height:900}});
  await device.addInitScript(()=>{
   window.AndroidBridge = {
    status:()=>JSON.stringify({}),
    pairingPilotEnabled:()=>true,
    requestPilotPairing(qr, token) {
     window.pilotDeviceCall = {qr, token};
     return JSON.stringify(token === 'expired-fixture' ? {error:'http_401'} : {requestId:'b'.repeat(32)});
    },
    readPilotPairing:()=>JSON.stringify({paired:true})
   };
  });
  await device.goto(base+'/native-setup/notification-access.html');
  await device.locator('#pilot-qr').fill('synthetic-qr');
  await device.locator('#pilot-token').fill('expired-fixture');
  await device.locator('#pilot-request-start').click();
  await device.getByText(/HTTP 401/).waitFor();
  assert.equal(await device.locator('#pilot-token').inputValue(),'');
  assert.doesNotMatch(await device.locator('#pilot-result').innerText(),/expired-fixture/);
  await device.locator('#pilot-token').fill('synthetic-device-token');
  await device.locator('#pilot-request-start').click();
  assert.equal(await device.locator('#pilot-token').inputValue(),'');
  assert.deepEqual(await device.evaluate(()=>window.pilotDeviceCall),{
   qr:'synthetic-qr',token:'synthetic-device-token'
  });
  assert.equal(await device.locator('#pilot-request-id').inputValue(),'b'.repeat(32));
  await device.locator('#pilot-check').click();
  await device.getByText('الخادم أكد نجاح الربط التجريبي.').waitFor();
  assert.equal(await device.locator('#pilot-request-id').inputValue(),'');
  await device.close();

  const offline = await browser.newContext({viewport:{width,height:900}});
  try {
   await offline.route('**/*', route => {
    if (new URL(route.request().url()).origin === base) return route.continue();
    return route.abort();
   });
   const page = await offline.newPage();
   await page.goto(base+'/app/',{waitUntil:'domcontentloaded'});
   await page.evaluate(async () => {
    await navigator.serviceWorker.register('/app/sw.js');
    await navigator.serviceWorker.ready;
   });
   await page.waitForFunction(async () => !!navigator.serviceWorker.controller &&
    Boolean(await caches.match('/app/wallet-shell.css')) &&
    Boolean(await caches.match('/app/connect-bell-view.js')));
   await offline.setOffline(true);
   await page.reload({waitUntil:'domcontentloaded'});
   await page.waitForFunction(() => typeof window.ConnectBellView?.viewBell === 'function' &&
    getComputedStyle(document.documentElement).getPropertyValue('--wallet-accent').trim().length > 0);
  } finally {
   await offline.close();
  }
 }
 await browser.close();
 console.log('Real Chromium 390/1440: settings access, grouped controls, report print, RTL navigation, light/dark, guide, legacy recovery, same inbox, review failure, cached snapshot, sequential repost, SIM hints, manual match and new arrival notice. Firebase responses mocked.');
})().catch(e=>{console.error(e);process.exit(1)});
