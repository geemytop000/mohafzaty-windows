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
 await b.close();
 console.log('Auth mock: invalid, existing email, network error, duplicate submit, signup, verification request, password reset request on mobile and desktop.');
})().catch(e=>{console.error(e);process.exit(1)});
