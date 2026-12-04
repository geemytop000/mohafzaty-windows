'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');

const main = path.resolve(__dirname, '../../android/app/src/main');
const source = name => fs.readFileSync(path.join(main, 'java/com/mohafzatypro/app', name+'.java'), 'utf8');

test('native confirmation gate accepts only new, successful transfers', t => {
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin/java') : 'java';
  if (spawnSync(java, ['-version']).error) return t.skip('Java runtime unavailable');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-arrival-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const file = path.join(tmp, 'Main.java');
  const checks = [
    [true, 200, 'Pending Review', false, 'receive', 'in'],
    [true, 200, 'Reviewed', false, 'send', 'out'],
    [false, 200, 'Conflict', false, 'receive', 'in'],
    [false, 403, 'Pending Review', false, 'receive', 'in'],
    [false, 409, 'Pending Review', false, 'receive', 'in'],
    [false, 500, 'Pending Review', false, 'receive', 'in'],
    [false, 200, '', false, 'receive', 'in'],
    [false, 200, 'Pending Review', true, 'receive', 'in'],
    [false, 200, 'Pending Review', false, 'receive', 'out'],
    [false, 200, 'Pending Review', false, 'unknown', 'none'],
    [false, 200, 'Pending Review', false, 'deposit', 'in'],
  ].map(([expected, ...args]) =>
    'if (CaptureArrival.qualifies('+args.map(x=>JSON.stringify(x)).join(',')+') != '+expected+') throw new AssertionError();'
  ).join('\n');
  fs.writeFileSync(file, 'class Main { public static void main(String[] args) {\n'+checks+'\n} }\n'
    + source('CaptureArrival').replace(/^package .*;\r?\n/, ''));
  const result = spawnSync(java, [file], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
});

test('submit passes the actual create result, not the effective queue success synthesized after an idempotency lookup', () => {
  const client = source('ConnectClient');
  const submit = client.slice(client.indexOf('int submit('), client.indexOf('boolean alreadyStored('));
  assert.match(submit, /JSONObject committed = first/);
  assert.match(submit, /committed = send\(c, org, entry, false, serverTime\)/);
  assert.match(submit, /alreadyStored\(c, org, entry\.optString\("key"\)\)\) code = 200;/);
  assert.match(submit, /binding\.equals\(CaptureState\.binding\(c\)\)[\s\S]*?CaptureArrival\.qualifies\(committed\.optInt\("status"\), committed\.optString\("itemStatus"\),[\s\S]*?CaptureNotice\.arrived\(c\)/);
  assert.match(client, /w\.add\(write\(c, base \+ "\/items\/" \+ key, item, false,/);
});

test('generic private OS alert honors permission and uses the existing scoped inbox destination', () => {
  const notice = source('CaptureNotice');
  assert.match(notice, /checkSelfPermission\("android\.permission\.POST_NOTIFICATIONS"\)/);
  const arrival = notice.slice(notice.indexOf('static void arrived('), notice.indexOf('static void clearAll('));
  assert.match(arrival, /if \(!appAllowed\(c\)\) return/);
  assert.match(arrival, /IMPORTANCE_NONE/);
  assert.match(arrival, /NotificationAccessActivity\.inboxIntent\(c\)/);
  assert.match(arrival, /FLAG_IMMUTABLE/);
  assert.match(arrival, /setVisibility\(Notification\.VISIBILITY_PRIVATE\)/);
  assert.match(arrival, /setContentText\(c\.getString\(R\.string\.notice_arrival_text\)\)/);
  assert.match(source('NotificationAccessActivity'), /static Intent inboxIntent[\s\S]*?BuildConfig\.WEB_BASE_URL \+ "\/app\/\?walletAndroid=official#inbox"/);
});
