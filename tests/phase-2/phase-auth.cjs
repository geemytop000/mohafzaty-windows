const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const base=process.env.PHASE2_BASE_URL || 'http://127.0.0.1:4175';
 const b=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox']});
 for (const width of [390,1440]) {
  const p=await b.newPage({viewport:{width,height:900}});
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if (u.origin===base) return r.continue();
   if (!u.pathname.includes('/firebasejs/')) return r.abort();
   if (!u.pathname.endsWith('/firebase-app-compat.js')) return r.fulfill({body:'',contentType:'application/javascript'});
   return r.fulfill({contentType:'application/javascript',body:`
    window.authCalls=[];
    window.firebase={apps:[{}],firestore:()=>({settings(){}}),auth:()=>({
     onAuthStateChanged(cb){cb(null)},
     async createUserWithEmailAndPassword(email){
      authCalls.push('create');
      await new Promise(resolve=>setTimeout(resolve,100));
      if(email.startsWith('used')) throw {code:'auth/email-already-in-use'};
      if(email.startsWith('offline')) throw {code:'auth/network-request-failed'};
      return {user:{uid:'fixture',updateProfile:async()=>{},sendEmailVerification:async()=>authCalls.push('verify')}};
     },
     async sendPasswordResetEmail(){ authCalls.push('reset'); }
    })};
   `});
  });
  await p.goto(base+'/app/#register',{waitUntil:'domcontentloaded'});
  await p.locator('#auName').fill('اسم اختبار');
  await p.locator('#auEmail').fill('invalid');
  await p.locator('#auPw').fill('abc123');
  await p.locator('#auShowPw').click();
  assert.equal(await p.locator('#auPw').getAttribute('type'),'text');
  await p.locator('#auGo').click();
  assert.match(await p.locator('#auMsg').textContent(),/صحيح/);
  assert.equal(await p.evaluate(()=>authCalls.length),0);
  for (const address of ['used@example.test','offline@example.test']) {
   await p.locator('#auEmail').fill(address);
   await p.locator('#auGo').click();
   await p.waitForFunction(()=>!document.querySelector('#auGo').disabled);
   assert.equal(await p.locator('#auEmail').inputValue(),address);
  }
  await p.locator('#auEmail').fill('new@example.test');
  await p.evaluate(()=>{
   const field=document.getElementById('auPw');
   field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
   field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
  });
  await p.waitForFunction(()=>authCalls.includes('verify'));
  assert.deepEqual(await p.evaluate(()=>authCalls),['create','create','create','verify']);
  assert.equal(await p.evaluate(()=>localStorage.getItem('mohafzaty-new-account:fixture')),'1');
  await p.locator('#auTabIn').click();
  await p.locator('#auEmail').fill('new@example.test');
  await p.locator('#auForgot').click();
  await p.waitForFunction(()=>authCalls.includes('reset'));
  await p.close();
 }
 const setup=await b.newPage({viewport:{width:390,height:900},serviceWorkers:'block'});
 await setup.addInitScript(() => {
  localStorage.setItem('wl:uid','fixture');
  localStorage.setItem('mohafzaty-new-account:fixture','1');
 });
 await setup.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===base) return route.continue();
  if(!url.pathname.includes('/firebasejs/')) return route.abort();
  const body=url.pathname.endsWith('/firebase-app-compat.js') ? `
   const user={uid:'fixture',emailVerified:true};
   const inner={doc:()=>({get:async()=>({exists:false})})};
   window.firebase={apps:[{}],auth:()=>({currentUser:user,onAuthStateChanged(cb){cb(user)}}),
    firestore:()=>({settings(){},collection:()=>({doc:()=>({collection:()=>inner})})})};
  ` : '';
  return route.fulfill({body,contentType:'application/javascript'});
 });
 await setup.goto(base+'/app/');
 await setup.locator('#frShop').fill('محل اختبار');
 await setup.locator('#frP1').fill('sample-lock');
 await setup.locator('#frP2').fill('sample-lock');
 await setup.locator('#frOk').click();
 await setup.getByRole('button',{name:'فتح الإعدادات'}).click();
 await setup.locator('[data-bind="draftSet.shopName"]').fill('محل اختبار');
 await setup.locator('[data-act="saveSettings"]').click();
 await setup.getByRole('button',{name:'تخطّ إضافة محفظة'}).click();
 await setup.locator('[data-bind="draftOpening.drawer"]').fill('300');
 await setup.locator('[data-act="saveOpening"]').click();
 await setup.waitForFunction(() => localStorage.getItem('mohafzaty-onboarding:fixture:main')?.includes('"opening":true'));
 assert.equal(await setup.getByRole('button',{name:'فتح الإعدادات'}).count(),0);
 assert.deepEqual(await setup.evaluate(()=>JSON.parse(localStorage.getItem('mohafzaty-onboarding:fixture:main'))),{shop:true,wallet:true,opening:true});
 await setup.reload();
 await setup.locator('[data-act="acct"]').first().waitFor();
 assert.equal(await setup.getByRole('button',{name:'فتح الإعدادات'}).count(),0);
 await setup.locator('[data-act="panel"][data-v="main"]').click();
 await setup.locator('[data-bind="draftMain.amount"]').fill('10');
 await setup.locator('[data-act="saveMain"]').click();
 await setup.waitForFunction(() => localStorage.getItem('mohafzaty-first-operation:fixture') === '1');
 await setup.close();
 await b.close();
 console.log('Auth mock: invalid, existing email, network error, duplicate submit, signup, verification request, password reset request on mobile and desktop; verified fixture onboarding, reload and first operation.');
})().catch(e=>{console.error(e);process.exit(1)});
