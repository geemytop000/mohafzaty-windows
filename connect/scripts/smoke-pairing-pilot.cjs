const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const assert = require('node:assert/strict');
(async () => {
  const server = spawn(process.execPath, ['../scripts/run-pairing-pilot.cjs'], { stdio: ['ignore','pipe','inherit'] });
  let fixturePath;
  let browser;
  try {
    fixturePath = await new Promise((resolve,reject) => {
      server.once('exit', code=>reject(new Error('Pilot server exited with '+code)));
      server.stdout.on('data', chunk=>{
        const match = String(chunk).match(/Synthetic credentials \(local file\): (.+)/);
        if (match) resolve(match[1].trim());
      });
    });
    const fixture=JSON.parse(fs.readFileSync(fixturePath,'utf8'));
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width:390,height:900},serviceWorkers:'block'});
    page.setDefaultTimeout(10000);
    await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1' ? r.continue() : r.abort());
    await page.goto('http://127.0.0.1:8788/app/');
    await page.locator('#auEmail').fill(fixture.email);
    await page.locator('#auPw').fill(fixture.password);
    await page.locator('#auGo').click();
    await page.locator('#frShop').fill('محل تجريبي');
    await page.locator('#frP1').fill('synthetic-ledger-password');
    await page.locator('#frP2').fill('synthetic-ledger-password');
    await page.locator('#frOk').click();
    await page.locator('[data-act="mobileMore"]').click();
    await page.locator('.wallet-extra [data-tab="connect"]').click();
    const issueResponse = page.waitForResponse(r=>r.url().endsWith('/api/pairing'));
    await page.locator('[data-act="pilotIssue"]').click();
    assert.equal((await issueResponse).status(),200);
    const qr = await page.locator('#pilot-qr').inputValue();
    const device = async (endpoint, body) => fetch('http://127.0.0.1:8788/api/pair/'+endpoint,{
      method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+fixture.deviceToken},
      body:JSON.stringify(body)
    });
    const request=await device('request',{qr});
    assert.equal(request.status,201);
    const {requestId}=await request.json();
    assert.deepEqual(await (await device('request-status',{requestId})).json(),{paired:false});
    await page.locator('#pilot-request').fill(requestId);
    await page.locator('[data-act="pilotConfirm"]').click();
    await page.locator('[data-ac="yes"]').click();
    await page.getByText('تم تأكيد الربط في الخادم التجريبي.').waitFor();
    assert.equal((await (await device('request-status',{requestId})).json()).paired,true);
    console.log('PASS: real Chromium wallet, Firebase Auth and Firestore emulator, device HTTP client');
  } finally {
    if(browser) await browser.close();
    server.kill();
    if(fixturePath) fs.rmSync(require('node:path').dirname(fixturePath),{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
