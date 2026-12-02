'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { createApp } = require('../server/app');
const { parseMessage } = require('../src/parse');

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete raw._note;
const parse = t => parseMessage(t, raw, { receivedAt: '2026-12-01T10:00:00+02:00', orgSalt: 'server-salt' });
const MSG = 'تم استلام مبلغ 1850 جنيه من رقم 01000000001 المسجل بإسم Test User One على رقم محفظتك 01000000002 رصيدك الحالي: 4410.35 جنيه تاريخ العملية: 28-11-26 09:42 رقم العملية: 026000000001';

const MEMBERS = { owner1: { orgId: 'A', role: 'owner' }, rev1: { orgId: 'A', role: 'reviewer' }, staff1: { orgId: 'A', role: 'staff' }, ownerB: { orgId: 'B', role: 'owner' } };
const TOKENS = new Map([['t-owner', 'owner1'], ['t-rev', 'rev1'], ['t-staff', 'staff1'], ['t-b', 'ownerB']]);

async function start({ orgs = ['A'], privateExportOrgs = [], logs = [], ledgerPairing } = {}) {
  const app = createApp({ members: MEMBERS, tokens: TOKENS, orgs, privateExportOrgs, ledgerPairing, log: l => logs.push(l) });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (who, method, p, body) => {
    const res = await fetch(base + p, { method, headers: Object.assign({}, who ? { authorization: 'Bearer ' + who } : {}, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  };
  return { app, base, call, close: () => { app.server.closeAllConnections && app.server.closeAllConnections(); app.server.close(); } };
}

test('server: everything is refused while the org flag is off, and the UI is still served', async () => {
  const s = await start({ orgs: [] });
  const me = await s.call('t-owner', 'GET', '/api/me');
  assert.equal(me.status, 200); assert.equal(me.body.flags.connect, false);
  assert.equal((await s.call('t-owner', 'GET', '/api/items')).body.error, 'feature_disabled');
  assert.equal((await s.call('t-owner', 'GET', '/api/counts')).status, 403);
  assert.equal((await s.call(null, 'GET', '/api/items')).status, 401);
  const page = await s.call(null, 'GET', '/');
  assert.equal(page.status, 200); assert.ok(String(page.body).includes('صندوق الوارد'));
  s.close();
});

test('server: owner submits, staff sees no personal data, reviewer decides, stale version conflicts', async () => {
  const s = await start();
  const r = parse(MSG);
  const sub = await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'k1', summary: r.summary, private: r.private });
  assert.equal(sub.status, 200); assert.equal(sub.body.status, 'Pending Review');
  const ownerList = await s.call('t-owner', 'GET', '/api/items');
  assert.equal(ownerList.body.total, 1); assert.equal(ownerList.body.rows[0].private.counterpartyPhone, '01000000001');
  const staffList = await s.call('t-staff', 'GET', '/api/items');
  assert.equal(staffList.body.rows[0].private, undefined);
  const id = ownerList.body.rows[0].id, version = ownerList.body.rows[0].version;
  assert.equal((await s.call('t-staff', 'POST', '/api/items/' + id + '/decide', { decision: 'review', expectedVersion: version })).body.error, 'role_cannot_review');
  assert.equal((await s.call('t-owner', 'POST', '/api/items/' + id + '/decide', { decision: 'review', expectedVersion: version })).body.status, 'Reviewed');
  assert.equal((await s.call('t-rev', 'POST', '/api/items/' + id + '/decide', { decision: 'reject', expectedVersion: version })).body.error, 'version_conflict');
  assert.equal((await s.call('t-b', 'GET', '/api/items')).body.error, 'feature_disabled'); // the flag is per org
  s.close();
});

test('server: duplicate over HTTP closes the copy and keeps both records', async () => {
  const s = await start();
  const r = parse(MSG);
  const a = await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'a', summary: r.summary, private: r.private });
  const b = await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'b', summary: r.summary, private: r.private });
  assert.equal(b.body.status, 'Conflict'); assert.equal(b.body.conflict.reason, 'same_reference');
  const done = await s.call('t-owner', 'POST', '/api/items/' + b.body.id + '/decide', { decision: 'duplicate', duplicateOf: a.body.id, expectedVersion: 1 });
  assert.equal(done.body.status, 'Rejected');
  const rows = (await s.call('t-owner', 'GET', '/api/items')).body;
  assert.equal(rows.total, 2);
  s.close();
});

test('server: export is personal-data free by default, erase wipes the private block', async () => {
  const s = await start();
  const r = parse(MSG);
  const sub = await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'k', summary: r.summary, private: r.private });
  const csv = await s.call('t-owner', 'GET', '/api/export.csv');
  assert.equal(csv.status, 200); assert.ok(!csv.body.includes('01000000001')); assert.ok(!csv.body.includes('Test User One'));
  assert.equal((await s.call('t-owner', 'GET', '/api/export.csv?private=1')).body.error, 'private_export_not_allowed');
  const erased = await s.call('t-owner', 'POST', '/api/items/' + sub.body.id + '/erase', { reason: 'owner_request' });
  assert.equal(erased.body.erased, true);
  const rows = (await s.call('t-owner', 'GET', '/api/items')).body.rows;
  assert.equal(rows[0].private, null); assert.equal(rows[0].summary.amountMinor, 185000);
  s.close();
});

test('server: the request log records method, path and status only', async () => {
  const logs = []; const s = await start({ logs });
  const r = parse(MSG);
  await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'k', summary: r.summary, private: r.private });
  await s.call('t-owner', 'GET', '/api/items?q=01000000001');
  const blob = JSON.stringify(logs);
  assert.ok(logs.length >= 2);
  for (const secret of ['Test User One', '01000000001', '026000000001', '4410']) assert.ok(!blob.includes(secret), secret);
  assert.ok(!blob.includes('q='));
  s.close();
});

test('server: retention purges after 30 days and keeps the audit free of personal data', async () => {
  const s = await start();
  const old = parse(MSG).summary; old.receivedAt = '2026-10-01T10:00:00+02:00';
  await s.call('t-owner', 'POST', '/api/items', { idempotencyKey: 'old', summary: old, private: { counterpartyPhone: '01000000001' } });
  const out = s.app.inbox.purgeExpired({ now: Date.parse('2026-12-01T10:00:00+02:00') });
  assert.equal(out.total, 1);
  assert.equal((await s.call('t-owner', 'GET', '/api/items')).body.total, 0);
  const audit = JSON.stringify(s.app.inbox.audit);
  assert.ok(!audit.includes('01000000001'));
  s.close();
});

test('ledger pairing scopes a shared owner to the selected ledger and trusts only verified device identity', async () => {
  const { createLedgerPairing } = require('../server/ledger-pairing');
  const verified = [];
  const logs = [];
  const authFor = (tokens, kind) => ({
    async verifyIdToken(token, checkRevoked) {
      verified.push({kind, checkRevoked});
      if (tokens.has(token)) return {uid: tokens.get(token)};
      throw Object.assign(new Error('invalid fixture token'), {code:'auth/invalid-id-token'});
    }
  });
  const scopes = new Map([
    ['wallet-owner:ledger-a', {orgId:'A', role:'owner'}],
    ['wallet-owner:ledger-b', {orgId:'B', role:'owner'}],
    ['wallet-owner:ledger-revoked', {orgId:'B', role:'owner', revoked:true}],
    ['wallet-owner:ledger-staff', {orgId:'B', role:'staff'}],
    ['different-owner:ledger-b', {orgId:'B', role:'owner'}]
  ]);
  const projectId = require('../src/firebaseConfig').load().projectId;
  const app = createApp({ members:MEMBERS, tokens:TOKENS, orgs:['A','B'], log:entry=>logs.push(entry),
    ledgerPairing:createLedgerPairing({
      projectId,
      walletAuth:authFor(new Map([['wallet-token','wallet-owner'],['other-wallet-token','different-owner']]),'wallet'),
      deviceAuth:authFor(new Map([['device-token','verified-phone'],['second-device-token','second-phone']]),'device'),
      findMembership:async (uid, ledgerId) => scopes.get(uid + ':' + ledgerId)
    })
  });
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  try {
    const base = 'http://127.0.0.1:' + app.server.address().port;
    const post = (url, headers, body) => fetch(base + url, {
      method:'POST', headers:{'content-type':'application/json',...headers}, body:JSON.stringify(body)
    });
    const issued = await post('/api/pairing',{authorization:'Bearer t-b'},{});
    assert.equal(issued.status,200);
    const qr = (await issued.json()).payload;

    const redeem = (ledgerId, value, wallet='wallet-token', device='device-token') => post('/api/pair/redeem', {
      authorization:'Bearer '+wallet, 'x-connect-device-authorization':'Bearer '+device
    }, {ledgerId, qr:value, orgId:'B', deviceId:'caller-supplied-phone'});

    assert.equal((await redeem('ledger-a',qr)).status,403);
    assert.equal((await redeem('ledger-a',JSON.stringify({...JSON.parse(qr),org:'A'}))).status,403);
    assert.equal((await redeem('ledger-b',JSON.stringify({...JSON.parse(qr),project:'other-project'}))).status,403);
    assert.equal((await redeem('ledger-revoked',qr)).status,403);
    assert.equal((await redeem('ledger-staff',qr)).status,403);
    assert.equal((await redeem('ledger-a',qr,'other-wallet-token')).status,403);
    assert.equal((await redeem('ledger-b',qr,'t-b')).status,401);
    assert.equal((await redeem('ledger-b',qr,'wallet-token','fake-device')).status,401);
    assert.equal((await post('/api/pair/redeem',{}, {code:JSON.parse(qr).code,deviceId:'old-client'})).status,400);
    const results = await Promise.all([redeem('ledger-b',qr), redeem('ledger-b',qr,'wallet-token','second-device-token')]);
    assert.deepEqual(results.map(res=>res.status).sort(),[200,409]);
    const receipt = await results.find(res=>res.status===200).json();
    assert.deepEqual(Object.keys(receipt).sort(),['paired','pairedAt']);
    const devices = await fetch(base+'/api/devices', {headers:{authorization:'Bearer t-b'}});
    const list = (await devices.json()).devices;
    assert.deepEqual(list.map(device=>device.deviceId),[results[0].status===200 ? 'verified-phone' : 'second-phone']);
    assert.ok(verified.some(entry=>entry.kind==='wallet'));
    assert.ok(verified.some(entry=>entry.kind==='device'));
    assert.ok(verified.every(entry=>entry.checkRevoked));
    assert.doesNotMatch(JSON.stringify(logs), /wallet-token|device-token|ledger-b|caller-supplied-phone/);
  } finally {
    app.server.closeAllConnections();
    await new Promise(resolve=>app.server.close(resolve));
  }
});

test('configured issuance routes through the wallet membership and emits the scoped QR', async () => {
  const issued = [];
  const s = await start({ledgerPairing:{
    projectId:'demo-connect',
    verifyWallet:async authorization=>authorization === 'Bearer wallet-fixture' ? {uid:'verified-owner'} : null,
    findMembership:async (uid, ledgerId)=>uid === 'verified-owner' && ledgerId === 'ledger-a' ? {orgId:'A'} : null,
    issue:async request=>{issued.push(request);return {code:'a'.repeat(32),expiresAt:600000};}
  }});
  try {
    assert.equal((await s.call('t-owner','POST','/api/pairing',{ledgerId:'ledger-a'})).status,401);
    assert.equal((await s.call('wallet-fixture','POST','/api/pairing',{ledgerId:'unknown'})).status,403);
    const result = await s.call('wallet-fixture','POST','/api/pairing',{ledgerId:'ledger-a',orgId:'B'});
    assert.equal(result.status,200);
    assert.deepEqual(issued,[{walletUid:'verified-owner',ledgerId:'ledger-a',orgId:'A'}]);
    assert.deepEqual(JSON.parse(result.body.payload),{v:1,org:'A',code:'a'.repeat(32),project:'demo-connect'});
  } finally {
    s.close();
  }
});
