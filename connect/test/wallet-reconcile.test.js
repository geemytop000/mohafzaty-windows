'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../../site/app/wallet-reconcile');
const walletA = {id:'first', phone:'01000001001', label:'محفظة أولى'};
const walletB = {id:'second', phone:'٠١١٠٠٠٠٠٠٠٢', label:'<different>'};
const fallback = {id:'w_default', phone:'الخط الرئيسي', label:'غير مضافة'};
const fmt = n => n.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2});
const esc = v => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

test('balance parsing separates zero, negative amounts, Arabic digits, grouped decimal values and empty input', () => {
  for (const [value, minor] of [
    ['0',0], [' -٠٫٠٠  ',0], ['٠',0], ['−１２',null],
    ['-١٢٫٠٥',-1205], ['١٬٢٣٤٫٥٦',123456], ['۱۲۳۴.۵',123450],
    ['  1 234.56  ',123456], ['1\u202f234.56',123456], ['1,234.56',123456], ['.5',50], ['٢.٣',230]
  ]) {
    assert.deepEqual(W.readBalance(value), minor === null ? {kind:'invalid'} : {kind:'amount',minor}, value);
  }
  for (const value of ['', '  \u00a0 ', null]) assert.deepEqual(W.readBalance(value), {kind:'blank'});
});

test('balance parsing refuses monetary ambiguity, excessive precision and unsafe/fantastical balances', () => {
  for (const value of ['1e4','10 EGP','1.001','1.','1,23','12 34.00','1  234','1,234 567.00','NaN','-','--2','1000000000000.01','10\n20','0.0001']) {
    assert.deepEqual(W.readBalance(value), {kind:'invalid'}, value);
  }
});

test('difference uses exact piastres, with no implicit zero for missing input', () => {
  assert.deepEqual(W.compare('',2000), {kind:'blank'});
  assert.deepEqual(W.compare('0',2000), {kind:'shortfall',difference:-2000});
  assert.deepEqual(W.compare('١٢٣٫٤٥',12345), {kind:'matched',difference:0});
  assert.deepEqual(W.compare('0.30',10), {kind:'surplus',difference:20});
  assert.deepEqual(W.compare('-5.01',-500), {kind:'shortfall',difference:-1});
  assert.deepEqual(W.compare('12',null), {kind:'unavailable'});
});

test('renders only actual lines, isolating amounts and safely escaping labels', () => {
  const calls = [];
  const wallets = [fallback, walletA, walletB, walletA, {id:'bad',phone:'12'}];
  const values = new Map([['first','9.01']]);
  const markup = W.render({wallets, values, fmt, esc, getWalletStats(id) {
    calls.push(id); return {balance:id === 'first' ? 9 : 200};
  }});
  assert.deepEqual(calls,['first','second']);
  assert.doesNotMatch(markup,/الخط الرئيسي|غير مضافة|<different>/);
  assert.match(markup,/&lt;different&gt;/);
  assert.match(markup,/زيادة: 0\.01 ج\.م/);
  assert.match(markup,/لسه ما دخلتش الرصيد/);
  assert.match(markup,/data-expected-minor="900"/);
  assert.match(markup,/data-expected-minor="20000"/);
  assert.equal((markup.match(/aria-describedby/g)||[]).length,2);
  assert.equal((markup.match(/role="status"/g)||[]).length,2);
  assert.deepEqual([...values],[['first','9.01']]);
  assert.match(W.render({wallets:[fallback],values,fmt,esc,getWalletStats(){throw Error('not called');}}),/ضيف محفظة/);
});

test('live edits update only their row and clearing/rebinding tabs never fabricates a result', () => {
  const firstOutput = {textContent:''}, secondOutput = {textContent:''};
  const handlers = [];
  const box = {addEventListener:(event,fn) => handlers.push(fn)};
  const buffers = new Map();
  W.attach(box,buffers,fmt);
  W.attach(box,buffers,fmt);
  assert.equal(handlers.length,1);
  function edit(key,value,ledger,output) {
    const input = {value, dataset:{reconcileWallet:key,expectedMinor:String(ledger)}, closest:() => ({querySelector:() => output}), setAttribute:(name,val) => {input[name] = val;}};
    handlers[0]({target:input});
    return input;
  }
  assert.equal(edit('first','٠',900,firstOutput)['aria-invalid'],'false');
  assert.equal(firstOutput.textContent,'عجز: 9.00 ج.م');
  assert.equal(secondOutput.textContent,'');
  assert.equal(edit('second','1.001',20000,secondOutput)['aria-invalid'],'true');
  assert.match(secondOutput.textContent,/اكتب مبلغ صحيح/);
  edit('first',' ',900,firstOutput);
  assert.equal(buffers.has('first'),false);
  assert.match(firstOutput.textContent,/لسه ما دخلتش/);
  assert.equal(buffers.get('second'),'1.001');
  const replacement = new Map();
  W.attach(box,replacement,fmt);
  edit('second','200',20000,secondOutput);
  assert.deepEqual([...replacement],[['second','200']]);
  assert.equal(buffers.get('second'),'1.001');
  assert.equal(secondOutput.textContent,'مطابق لرصيد الدفتر');
});
