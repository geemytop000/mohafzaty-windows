'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {parseMessage} = require('../src/parse');
const {summaryKey} = require('../src/key');
const {SyncQueue} = require('../src/syncQueue');
const {Inbox} = require('../src/inbox');
const {Flags} = require('../src/flags');
const ledger = require('../../site/app/connect-ledger');
const pack = require('../rules/synthetic-test-pack.json');
const {positives} = require('./corpus/synthetic-corpus');

test('fixture: capture, offline queue restore, lost acknowledgement, review and posting plan', async () => {
  let now = Date.parse('2026-12-01T15:00:00+02:00');
  const inbox = new Inbox({
    membership: (uid, org) => org === 'test-shop' ? {phone:'staff', owner:'owner'}[uid] : null,
    flags: new Flags({orgs:['test-shop']})
  });
  let online = false;
  let itemId;
  const send = async (key, summary) => {
    if (!online) throw Error('offline');
    const item = await inbox.submit({uid:'phone',orgId:'test-shop',idempotencyKey:key,summary});
    if (!itemId) { itemId = item.id; throw Error('ack lost'); }
    assert.equal(item.id,itemId);
  };
  const fixture = positives.find(row => row.id === 'vf-receive-canonical');
  const result = parseMessage(fixture.text, pack, {receivedAt:new Date(now).toISOString(),orgSalt:'fixture'});
  assert.equal(result.status,'parsed');
  const options = {send,now:()=>now,random:()=>0};
  let queue = new SyncQueue(options);
  const key = summaryKey(result.summary,'fixture-device');
  assert.equal(queue.enqueue(key,result.summary),'queued');
  assert.equal(queue.enqueue(key,result.summary),'already_queued');
  assert.equal((await queue.flush()).pending,1);
  const snapshot = JSON.parse(JSON.stringify(queue.snapshot()));
  assert(!JSON.stringify(snapshot).includes(fixture.text));
  queue = new SyncQueue(options);
  assert.equal(queue.restore(snapshot).restored,1);
  online = true; now += 60000;
  assert.equal((await queue.flush()).pending,1);
  now += 60000;
  assert.equal((await queue.flush()).pending,0);
  const [pending] = [...inbox.items.values()];
  const wallets = [{id:'test-line',phone:'01099998888'}];
  assert.equal(ledger.plan(pending,wallets,[]).reason,'not_reviewed');
  await assert.rejects(inbox.decide({uid:'phone',orgId:'test-shop',id:itemId,expectedVersion:1,decision:'review'}));
  await inbox.decide({uid:'owner',orgId:'test-shop',id:itemId,expectedVersion:1,decision:'review'});
  const reviewed = inbox.items.get(itemId);
  assert.equal(ledger.plan(reviewed,wallets.concat({id:'ambiguous',phone:'01111118888'}),[]).reason,'ambiguous_wallet');
  const draft = ledger.plan(reviewed,wallets,[]).draft;
  assert.deepEqual(draft,{type:'سحب',amount:250.5,date:'2026-12-01',walletId:'test-line',sourceImportId:'connect:ref-vodafone_cash-in-'+reviewed.summary.refHash});
  assert.equal(ledger.plan(reviewed,wallets,[{sourceImportId:draft.sourceImportId}]).reason,'already_posted');
  assert.equal(ledger.plan({...reviewed,status:'Rejected'},wallets,[]).reason,'rejected');
});
