'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm'); const fs = require('fs'); const path = require('path');
const D = path.join(__dirname, '../../android/app/src/main/assets/connect/');
function page(bundle) {
  const w = {}; w.window = w; vm.createContext(w);
  vm.runInContext(bundle === undefined ? fs.readFileSync(D + 'parse-bundle.js', 'utf8') : bundle, w);
  vm.runInContext(fs.readFileSync(D + 'parse-worker.js', 'utf8'), w);
  return w;
}
test('self test passes on the shipped bundle', () => {
  const r = JSON.parse(page().__selfTest());
  assert.strictEqual(r.ok, true, r.reason);
  assert.match(r.reason, /^rule vf-receive-sms-1-timefirst$/);
});
test('capture path returns a status for a normal, unknown and sensitive message', () => {
  const w = page();
  assert.strictEqual(JSON.parse(w.__parseForCapture('hello', '2026-12-01T07:00:00Z', '', 'Messages')).status, 'unknown');
  assert.strictEqual(JSON.parse(w.__parseForCapture('كود التحقق 1234', '2026-12-01T07:00:00Z', '', 'VF-Cash')).status, 'blocked');
  assert.strictEqual(JSON.parse(w.__parseForCapture('', '2026-12-01T07:00:00Z', '', '')).reason, 'empty');
});
test('a broken engine never throws: it answers with an error status and a reason code', () => {
  const w = page('window.WalletParse={parse:function(){throw new TypeError("boom")},key:function(){return "k"}};');
  const r = JSON.parse(w.__parseForCapture('x', '2026-12-01T07:00:00Z', '', ''));
  assert.strictEqual(r.status, 'error');
  assert.match(r.reason, /^js:TypeError: boom/);
  const st = JSON.parse(w.__selfTest());
  assert.strictEqual(st.ok, false);
  const none = page('window.x=1;');
  assert.strictEqual(JSON.parse(none.__parseForCapture('x', '', '', '')).reason, 'js:WalletParse missing');
});
test('the error reason carries no message text', () => {
  const w = page('window.WalletParse={parse:function(t){throw new Error("bad")}};');
  const r = JSON.parse(w.__parseForCapture('SECRETWORD 123', '', '', ''));
  assert.ok(!JSON.stringify(r).includes('SECRETWORD'));
});

test('Android capture ignores promotions, even from wallet senders or with transfer wording', () => {
  const w = page();
  const samples = [
    ['VF-Cash', 'فودافون كاش: عرض جديد! حول 200 جنيه إلى رقم 01000000001 واحصل على 50 جنيه هدية. رصيدك الحالي 300 جنيه'],
    ['VF-Cash', 'تم تحويل 50 جنيه هدية إلى محفظتك. رقم العملية 112233'],
    ['ET-Money', 'تم استلام 75 جنيه كاش باك على محفظتك. رصيدك الحالي 150 جنيه'],
    ['OrangeCash', 'تم إيداع مكافأة: احصل على 50 جنيه عند أول إيداع'],
    ['WEPay', 'Your transfer of EGP 100 can win a gift. Reference 12345'],
    ['VF-Cash', 'تم استلام قسيمة شراء من فودافون. رقم العملية 185200'],
  ];
  for (const [sender, text] of samples) {
    const result = JSON.parse(w.__parseForCapture(text, '2026-12-04T10:00:00Z', '', sender));
    assert.deepStrictEqual(result, {status:'unknown', reason:'promotional', reviewProvider:null});
  }
});

test('Android capture keeps real receipts with an advert at the end, preserving their id and scam checks', () => {
  const w = page();
  const fx = require('./fixtures/etisalat-receive-1');
  const vf = require('./fixtures/send-samples');
  const pairs = [[fx.headOnly,fx.full,'ET-Money'],[vf.vfDateFirst.split(' حول فلوس')[0],vf.vfDateFirst,'VF-Cash'],
    ['تم استلام 250 جنيه من رقم 01011112222.','تم استلام 250 جنيه من رقم 01011112222. استخدم الكود واكسب قسيمة 500 جنيه','VF-Cash']];
  for(const [bare, withPromo, sender] of pairs) {
    const run = text => JSON.parse(w.__parseForCapture(text, '2026-12-04T10:00:00Z', '', sender));
    const expected = run(bare);
    const found = run(withPromo);
    assert.strictEqual(expected.status, 'parsed');
    assert.strictEqual(found.status, 'parsed');
    assert.strictEqual(found.key, expected.key);
    assert.deepStrictEqual({...found.summary,scamFlags:[]},{...expected.summary,scamFlags:[]});
    assert.deepStrictEqual(found.private,expected.private);
    assert.ok(run(bare + ' هدية: اضغط على https://example.invalid الآن').summary.scamFlags.includes('link_with_click'));
  }
});

test('both reported Vodafone promotions are ignored by Android, including after a real receipt', () => {
  const w = page();
  const texts = [
    'مبروك كسبت ٤٠ جنيه دقايق لفودافون او ميجابيتس بمناسبة عرض التحويل',
    'متنساش فاضلك ٩٠ جنيه عشان تكسب ١٠٠٠ وحدة علي محفظتك في فودافون كاش',
  ];
  const run = text => JSON.parse(w.__parseForCapture(text, '2026-12-04T10:00:00Z', '', 'VF-Cash'));
  const receipt = 'تم استلام مبلغ 25 جنيه على رقم محفظتك 01000000002 رصيدك الحالي: 100 جنيه';
  const expected = run(receipt);
  assert.strictEqual(expected.status, 'parsed');
  assert.strictEqual(expected.summary.amountMinor, 2500);
  for (const ad of texts) {
    assert.deepStrictEqual(run(ad), {status:'unknown', reason:'promotional', reviewProvider:null});
    assert.deepStrictEqual(run(receipt + '\n' + ad), expected);
  }
});

test('Android carries reported balance privately for transfers and deposits without changing the amount', () => {
  const w=page();
  const samples = [
    ['VF-Cash','تم تحويل ١٥٠ جنيه لرقم 01000000004 مصاريف الخدمة 1 جنيه رصيد حسابك في فودافون كاش الحالي ٩١٢٫٧٥. تاريخ العملية: 29-11-26 20:05 رقم العملية: 026000000002', 'out',15000,91275],
    ['ET-Money',require('./fixtures/send-samples').eand, 'out',120000,305540],
    ['VF-Cash','تم إيداع مبلغ ٣٠٠ جنيه على رقم محفظتك 01000000002. الرصيد الحالي ١٬٢٥٠٫٥٠جنيه', 'in',30000,125050],
    ['VF-Cash','تم تحويل مبلغ ٢٥ جنيه إلى رقم 01000000004. رصيدك الحالي: ٠', 'out',2500,0],
    ['VF-Cash','تم استلام ٢٥ جنيه من رقم 01000000004. رصيدك الحالي: رقم العملية 1250', 'in',2500,undefined],
    ['VF-Cash','تم استلام ٢٥ جنيه من رقم 01000000004. الرصيد الحالي: 15:25', 'in',2500,undefined],
    ['VF-Cash','تم استلام ٢٥ جنيه من رقم 01000000004. الرصيد الحالي: 01000000013', 'in',2500,undefined],
    ['VF-Cash','تم استلام ٢٥ جنيه من رقم 01000000004. مبروك كسبت ٤٠ جنيه دقايق، الرصيد الحالي ٧٠٠ جنيه', 'in',2500,undefined],
  ];
  for(const [sender,text,direction,amount,balance] of samples){
    const r=JSON.parse(w.__parseForCapture(text,'2026-12-04T10:00:00Z','',sender));
    assert.strictEqual(r.status,'parsed',text);
    assert.strictEqual(r.summary.direction,direction,text);
    assert.strictEqual(r.summary.amountMinor,amount,text);
    assert.strictEqual(r.private.balanceAfterMinor,balance,text);
    assert.strictEqual(r.summary.balanceAfterMinor,undefined,text);
  }
});
