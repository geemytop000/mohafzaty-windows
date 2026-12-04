'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ledger = require('../../site/app/connect-ledger.js');
const app = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../../site/app/connect-bell-view.js'),'utf8'), app);

const date = '2026-12-04T13:00:00Z';
const wallet = (id, phone) => ({id, phone, label:id});
const receipt = (id, last4, extra = {}) => ({
  id, status:'Pending Review', summary:{direction:'in', amountMinor:5000, occurredAt:date, provider:'test', walletLast4:last4}, ...extra
});
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
function view({items=[], txns=[], wallets=[], feed='ready', refusal={}, customCount, canAddReceiptWallet, fields=[], role='admin'} = {}) {
  const c = ledger.classify(items, wallets, txns);
  return app.ConnectBellView.viewBell({
    state:{txns, connect:{feed, source:{}, refused:refusal}},
    connectBellCount:()=>customCount || {...c, refused:c.toPost.filter(x=>refusal[x.item.id])},
    getWallets:()=>wallets, ConnectLedger:ledger, connectReceiptFields:()=>fields, fmt:x=>x, CUR:'ج.م', esc,
    connectDraftFor:(_,p)=>p?.draft || {}, getCurrentUser:()=>({role}), active:()=>txns, canAddReceiptWallet
  });
}

test('review list shows missing, ambiguous and duplicate reasons together and cross-links manual lookalikes', () => {
  const wallets = [wallet('الف','01000001111'),wallet('باء','01100001111'),wallet('جيم','01200002222')];
  const missing = receipt('missing','3333');
  const ambiguous = receipt('ambiguous','1111');
  const conflict = receipt('conflict','3333',{status:'Conflict'});
  const manual = receipt('manual','2222');
  const txns = [{id:'u', type:'سحب', notes:ledger.MANUAL_NOTE, walletId:'جيم', date:'2026-12-04', amount:50}];
  const html = view({items:[missing,ambiguous,conflict,manual], wallets, txns, canAddReceiptWallet:(it, plan)=>it===missing && plan.reason==='no_wallet_match'});
  assert.match(html,/محتاج مراجعة <span class="num">\(4\)/);
  assert.match(html,/data-receipt-id="missing".*?مفيش محفظة عندك مطابقة لرقم الاستلام.*?data-act="addReceiptWallet" data-id="missing"/);
  assert.match(html,/data-receipt-id="ambiguous".*?في أكتر من محفظة محتملة/);
  assert.match(html,/data-receipt-id="conflict".*?ممكن تكون مكررة.*?مفيش محفظة عندك مطابقة/);
  assert.match(html,/data-receipt-id="manual".*?في تحويل يدوي مشابه.*?data-act="bellMatch"/);
  assert.equal((html.match(/data-act="addReceiptWallet"/g)||[]).length,1);
});

test('review list excludes applied, rejected, matched and repeated rows; preserves private fields and escaped actions', () => {
  const add = receipt('id"<test>', '3333');
  const applied = receipt('applied','3333');
  const refused = receipt('refused','2222',{status:'Reviewed'});
  const already = [{sourceImportId:'connect:applied'}];
  const html = view({txns:already,wallets:[wallet('جيم','01200002222')], refusal:{refused:'<المحاولة فشلت>'},
    customCount:{held:[],refused:[{item:refused}],pending:[add,add,applied,receipt('reject','3333',{status:'Rejected'}),receipt('match','3333',{status:'Matched'})]},
    fields:[['رقم محفظتك','01000009999','ltr','مش ظاهر']],
    canAddReceiptWallet:()=>true
  });
  assert.match(html,/محتاج مراجعة <span class="num">\(2\)/);
  assert.equal((html.match(/data-receipt-id="id&quot;&lt;test&gt;"/g)||[]).length,1);
  assert.match(html,/data-act="bellConfirm" data-id="id&quot;&lt;test&gt;"/);
  assert.match(html,/data-act="bellReject" data-id="id&quot;&lt;test&gt;"/);
  assert.match(html,/data-act="addReceiptWallet" data-id="id&quot;&lt;test&gt;"/);
  assert.match(html,/<bdi dir="ltr">01000009999<\/bdi>/);
  assert.match(html,/&lt;المحاولة فشلت&gt;/);
  assert.doesNotMatch(html,/data-receipt-id="(?:applied|reject|match)"/);
});

test('empty and unavailable inbox states do not render transaction controls', () => {
  assert.match(view(), /محتاج مراجعة <span class="num">\(0\)/);
  assert.match(view(), /مفيش عمليات محتاجة مراجعة/);
  for (const feed of ['loading','offline','denied','unavailable']) {
    const html = view({feed,items:[receipt('a','3333')],role:'cashier'});
    assert.doesNotMatch(html,/data-act="bell(?:Confirm|Reject|Manual)"|محتاج مراجعة/);
  }
});
