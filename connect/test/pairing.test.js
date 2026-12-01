'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { Pairing, hashCode, payload, parsePayload, CODE_LEN } = require('../src/pairing');
const { Denied } = require('../src/inbox');

function fixedClock(start = 1000000) {
  let t = start;
  return { now: () => t, advance: ms => { t += ms; } };
}
const denied = (fn, code) => assert.throws(fn, e => e instanceof Denied && e.code === code);

test('pairing: a code is one-time, short-lived and stored only as a hash', () => {
  const clock = fixedClock();
  const p = new Pairing({ now: clock.now });
  const out = p.create({ orgId: 'demo', orgName: 'محل التجربة', byUid: 'owner1', role: 'owner' });
  assert.equal(out.code.length, CODE_LEN);
  assert.ok(out.payload.includes(out.code));
  const rec = [...p.codes.values()][0];
  assert.equal(rec.codeHash, hashCode(out.code));
  assert.ok(!JSON.stringify(rec).includes(out.code));

  const bind = p.redeem({ code: out.code, uid: 'device-uid-1', label: 'هاتف المحل' });
  assert.equal(bind.orgId, 'demo');
  assert.equal(bind.orgName, 'محل التجربة');
  assert.equal(bind.alreadyPaired, false);

  denied(() => p.redeem({ code: out.code, uid: 'device-uid-2' }), 'code_used');
});

test('pairing: expiry is enforced by the clock, not by the client', () => {
  const clock = fixedClock();
  const p = new Pairing({ now: clock.now, ttlMs: 60000 });
  const out = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner' });
  clock.advance(60001);
  denied(() => p.redeem({ code: out.code, uid: 'device-uid-1' }), 'code_expired');
});

test('pairing: a new code retires the previous unused one', () => {
  const p = new Pairing({ now: fixedClock().now });
  const first = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner' });
  const second = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner' });
  denied(() => p.redeem({ code: first.code, uid: 'd1' }), 'code_revoked');
  const ok = p.redeem({ code: second.code, uid: 'd1' });
  assert.equal(ok.orgId, 'demo');
});

test('pairing: only owner and reviewer mint codes, list devices or revoke', () => {
  const p = new Pairing();
  denied(() => p.create({ orgId: 'demo', byUid: 's1', role: 'staff' }), 'role_cannot_pair');
  const out = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner' });
  p.redeem({ code: out.code, uid: 'd1' });
  denied(() => p.listDevices({ orgId: 'demo', role: 'staff' }), 'role_cannot_pair');
  denied(() => p.revoke({ orgId: 'demo', deviceId: 'd1', byUid: 's1', role: 'staff' }), 'role_cannot_pair');
});

test('pairing: revocation from the shop side is visible to the phone', () => {
  const p = new Pairing();
  const out = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner' });
  p.redeem({ code: out.code, uid: 'd1' });
  assert.equal(p.deviceStatus({ orgId: 'demo', deviceId: 'd1' }).bound, true);
  p.revoke({ orgId: 'demo', deviceId: 'd1', byUid: 'owner1', role: 'owner' });
  const st = p.deviceStatus({ orgId: 'demo', deviceId: 'd1' });
  assert.equal(st.bound, false);
  assert.equal(st.reason, 'revoked');
  const list = p.listDevices({ orgId: 'demo', role: 'owner' });
  assert.equal(list.length, 1);
  assert.ok(list[0].revokedAt > 0);
});

test('pairing: repeated wrong codes are rate-limited per device account', () => {
  const p = new Pairing();
  for (let i = 0; i < 10; i++) denied(() => p.redeem({ code: '0123456789abcdef0123456789abcdef', uid: 'd1' }), 'unknown_code');
  denied(() => p.redeem({ code: '0123456789abcdef0123456789abcdef', uid: 'd1' }), 'too_many_attempts');
  const ok = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner' });
  assert.equal(p.redeem({ code: ok.code, uid: 'd2' }).orgId, 'demo');
});

test('pairing: the QR carries org, code and project id only (the shape the Firebase shop screen makes), parsed strictly', () => {
  const p = new Pairing();
  const out = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner', config: { projectId: 'proj-x' } });
  assert.match(out.code, /^[0-9a-f]{32}$/);
  assert.deepEqual(parsePayload(out.payload), { orgId: 'demo', code: out.code, projectId: 'proj-x' });
  assert.deepEqual(Object.keys(JSON.parse(out.payload)).sort(), ['code', 'org', 'project', 'v']);
  for (const bad of ['', 'not json', '{"v":2}', JSON.stringify({ v: 1, org: 'demo', code: 'short', project: 'x' }),
    JSON.stringify({ v: 1, org: '../etc', code: out.code, project: 'x' }), JSON.stringify({ v: 1, org: 'demo', code: out.code })]) {
    assert.equal(parsePayload(bad), null);
  }
});

test('pairing: re-pairing a revoked device with a fresh code works', () => {
  const p = new Pairing();
  const first = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner' });
  p.redeem({ code: first.code, uid: 'd1' });
  p.revoke({ orgId: 'demo', deviceId: 'd1', byUid: 'owner1', role: 'owner' });
  const second = p.create({ orgId: 'demo', byUid: 'owner1', role: 'owner' });
  const again = p.redeem({ code: second.code, uid: 'd1', label: 'هاتف جديد' });
  assert.equal(again.orgId, 'demo');
  assert.equal(p.deviceStatus({ orgId: 'demo', deviceId: 'd1' }).bound, true);
});
