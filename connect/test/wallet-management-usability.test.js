'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const app=fs.readFileSync(path.resolve(__dirname,'../../site/app/index.html'),'utf8');
const css=fs.readFileSync(path.resolve(__dirname,'../../site/app/wallet-shell.css'),'utf8');
const brands=require('../../site/app/wallet-provider-brands.js');
const helpers=app.slice(app.indexOf('function normalizeWalletNumber(value)'),app.indexOf('function getWallets()'));
const escape = x=>String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function setup(wallets, confirm=()=>true) {
  const ctx=vm.createContext({esc:escape, WalletProviderBrands:brands, getWallets:()=>wallets, normBotText:x=>String(x||'').trim().toLowerCase(), askConfirm: confirm});
  vm.runInContext(helpers,ctx);
  return ctx;
}
const placeholder={id:'w_default',label:'المحفظة الأساسية',phone:'الخط الرئيسي'};
const vf={id:'v1',phone:'٠١٠٠٠٠٠٠٢٢٢',providerType:'vodafone'};
const bm={id:'b1',phone:'01000000992',providerType:'instapay',bank:'بنك مصر'};
const nbe={id:'b2',phone:'01000000993',providerType:'instapay',bank:'البنك الأهلي المصري'};

test('count excludes the unsaved default and provider and bank filters do not change the ledger', () => {
  const rows=[placeholder,vf,bm,nbe];
  const c=setup(rows);
  assert.equal(c.walletAddedCount(),3);
  assert.equal(c.filteredWalletLines(rows,'vodafone')[0],vf);
  assert.deepEqual(Array.from(c.filteredWalletLines(rows,'bank:بنك مصر'), w=>w.id), ['b1']);
  assert.equal(c.filteredWalletLines(rows,'instapay').length,2);
  assert.deepEqual(Array.from(c.filteredWalletLines(rows,'unassigned'), w=>w.id), ['w_default']);
  assert.equal(c.filteredWalletLines(rows,'we').length,0);
  assert.equal(c.walletFilterOptions(rows).filter(([id])=>id.startsWith('bank:')).length,2);
  assert.equal(c.walletAddedCount(),3);
});

test('brand badges show provider and bank logos and escape custom labels', () => {
  const c=setup([]);
  assert.match(c.walletBrandBadge(vf,true),/فودافون كاش/);
  assert.match(c.walletBrandBadge(bm,true),/data:image\/webp;base64,/);
  assert.match(c.walletBrandBadge(bm,true),/بنك مصر/);
  const custom=c.walletBrandBadge({providerType:'custom',customProvider:'<img src=x onerror=a>'},true);
  assert.match(custom,/&lt;img/);
  assert.doesNotMatch(custom,/<img src=x/);
});

test('add form normalizes Arabic digits, reports missing fields and preserves existing duplicate rules', async () => {
  let asked=0;
  const c=setup([placeholder,vf,bm],()=>{asked++;return true;});
  const good={phone:'٠١٠٠٠٠١١٢٢٢',providerType:'orange'};
  assert.equal(await c.validateWalletDetails(good,''),true);
  assert.equal(good.phone,'01000011222');
  assert.match(await c.validateWalletDetails({phone:'12',providerType:'we'},''),/١١ رقم/);
  assert.match(await c.validateWalletDetails({phone:'01000000994',providerType:'instapay'},''),/البنك/);
  assert.match(await c.validateWalletDetails({phone:'01000000992',providerType:'instapay',bank:'بنك مصر'},''),/بالفعل/);
  const second={phone:'01000000992',providerType:'instapay',bank:'بنك آخر',bankOther:'بنك مختلف'};
  assert.equal(await c.validateWalletDetails(second,''),true);
  assert.equal(asked,1);
  assert.equal(second.bank,'بنك مختلف');
});

test('wallet sheet constrains the mobile viewport, scrolls fields and keeps its action footer separate', () => {
  assert.match(app,/wallet-form-body[\s\S]*?wallet-form-extra[\s\S]*?<footer class="wallet-form-actions">/);
  assert.match(app,/window\.visualViewport/);
  assert.match(app,/viewport\?\.removeEventListener\('resize', matchViewport\)/);
  assert.match(css,/\.wallet-form-body\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css,/\.wallet-form-actions\s*\{[^}]*flex:\s*none/);
  assert.match(css,/height:\s*var\(--wallet-visible-height,100dvh\)/);
  assert.match(app,/اختار نوع الخط أو المحفظة قبل الحفظ/);
});

test('wallet and settings styles are not nested inside a desktop media query', () => {
  const source=css.replace(/\/\*[\s\S]*?\*\//g,'');
  let depth=0;
  const shared=new Set(['#app .wallet-settings-group > summary','.mdl-ov.wallet-form-overlay','.wallet-form-body','.wallet-form-actions','.wallet-brand-icon']);
  const found=new Set();
  for (const line of source.split('\n')) {
    const selector=line.split('{')[0].trim();
    if (depth===0 && shared.has(selector) && line.includes('{')) found.add(selector);
    depth+=(line.match(/\{/g)||[]).length-(line.match(/\}/g)||[]).length;
    assert.ok(depth>=0,'no extra CSS closing brace');
  }
  assert.equal(depth,0,'all styles and media blocks close');
  assert.deepEqual(found,shared);
});

test('new ledgers start at zero commission and low cash threshold, saved settings override the defaults', () => {
  const declaration=app.match(/const DEFAULTS = \{[\s\S]*?^\};/m)?.[0];
  assert.ok(declaration);
  const defaults=vm.runInNewContext(declaration+'; DEFAULTS');
  const keys=['withdrawRate','depositRate','minCommission','lowCash'];
  assert.deepEqual(keys.map(k=>defaults[k]),[0,0,0,0]);
  assert.match(app,/state\.settings = Object\.assign\(\{\}, DEFAULTS, st\)/);
});
