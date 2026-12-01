'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const {chromium} = require('playwright');
const {createApp} = require('../server/app');
const {MockStore} = require('../server/store');
const {TestVerifier} = require('../server/auth');

(async () => {
  const verifier = new TestVerifier('local-only-fixture');
  const server = http.createServer(createApp({verifier, store: new MockStore()}));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
    try {
      const page = await browser.newPage({viewport: {width: 390, height: 844}});
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      const now = Math.floor(Date.now() / 1000);
      await page.locator('#tok').fill(verifier.sign({uid: 'fixture', claims: {platformAdmin: true}, auth_time: now, exp: now + 600}));
      await page.locator('#go').click();
      await page.locator('#period').selectOption('30');
      assert.equal(await page.locator('progress').count(), 2);
      await page.locator('#theme').click();
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
      await page.getByRole('button', {name: 'الصحة', exact: true}).click();
      await page.getByText('Unknown', {exact: true}).first().waitFor();
      assert.equal(await page.locator('.card b:not(.Unknown)').count(), 0);
      assert.doesNotMatch(await page.locator('body').innerText(), /@example\.test|عميل تجريبي/);
      console.log('PASS Chromium: owner fixture, mobile period filter, theme and unknown health indicators.');
    } finally { await browser.close(); }
  } finally { server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
