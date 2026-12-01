'use strict';
// Builds ui/data.js for the prototype from the REAL parser and inbox, on synthetic messages only.
// No real customer data, no message text in the output.
const fs = require('fs'); const path = require('path');
const { parseMessage } = require('../src/parse');
const { Inbox } = require('../src/inbox');
const { Flags } = require('../src/flags');

const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/synthetic-test-pack.json'), 'utf8'));
delete pack._note;
const MEMBERS = { owner: 'owner', staff: 'staff', rev: 'reviewer' };
const inbox = new Inbox({ membership: (u, o) => (o === 'demo' ? MEMBERS[u] || null : null), flags: new Flags({ orgs: ['demo'] }) });
const at = (m) => `2026-12-01T${m}:00+02:00`;
const parse = (text, receivedAt, sender) => parseMessage(text, pack, { receivedAt, orgSalt: 'demo-salt', sender });

const vfRecv = 'تم استلام مبلغ 1850 جنيه من رقم 01000000001 المسجل بإسم Test User One على رقم محفظتك 01000000002 رصيدك الحالي: 4410.35 جنيه تاريخ العملية: 28-11-26 09:42 رقم العملية: 026000000001 تابع كل مصروفاتك على تطبيق أنا فودافون';
const vfSend = 'تم تحويل 150 جنيه لرقم 01000000004 مصاريف الخدمة 1 جنيه رصيد حسابك فى فودافون كاش الحالي 912.75. تاريخ العملية : 29-11-26 20:05 : رقم العملية : 026000000002';
const eandRecv = 'تم إستلام مبلغ 3300.00 ج.م. من رقم 01100000001 المسجل بإسم Test User Two بنجاح. رصيد محفظتك الحالى 7201.18 ج.م. ';
const tolerant = 'تم استلام مبلغ 640 جنيه من رقم 01011112222 رصيدك 1640 جنيه. أنا فودافون';
const truncated = 'تم استلام مبلغ 500 جنيه من رقم 01011112222';
const weakA = 'تم تحويل 300 جنيه لرقم 01000000005 فودافون كاش';
const weakB = 'تم تحويل 300 جنيه لرقم 01000000005 فودافون كاش';

(async () => {
  const sub = async (uid, key, text, receivedAt, deviceId, sender) => {
    const r = parse(text, receivedAt, sender);
    return inbox.submit({ uid, orgId: 'demo', deviceId, idempotencyKey: key, summary: r.summary, private: r.private });
  };
  const a = await sub('owner', 'k1', vfRecv, at('09:44'), 'phone-1');
  await inbox.decide({ uid: 'rev', orgId: 'demo', id: a.id, expectedVersion: 1, decision: 'review', note: 'تم' });
  await sub('owner', 'k2', eandRecv, at('10:12'), 'phone-1');
  await sub('owner', 'k3', vfSend, at('10:31'), 'phone-1');
  await sub('owner', 'k4', tolerant, at('10:58'), 'phone-2');
  await sub('owner', 'k5', truncated, at('11:05'), 'phone-2');
  await sub('owner', 'k6', weakA, at('11:20'), 'phone-1');
  const b = await sub('owner', 'k7', vfSend, at('11:22'), 'phone-2'); // same SMS, second device
  await sub('owner', 'k8', weakB, at('11:25'), 'phone-2'); // same amount, same customer, 5 minutes later
  const owner = inbox.list({ uid: 'owner', orgId: 'demo', pageSize: 50 });
  const staff = inbox.list({ uid: 'staff', orgId: 'demo', pageSize: 50 });
  const data = { items: owner.rows, staffItems: staff.rows, counts: inbox.operationalCounts('demo'), conflictDemo: b.id,
    generatedAt: '2026-12-01T11:30:00+02:00' };
  fs.writeFileSync(path.join(__dirname, 'data.js'), 'window.MOCK = ' + JSON.stringify(data, null, 1) + ';\n');
  console.log('items', data.items.length, 'conflicts', data.items.filter(i => i.status === 'Conflict').length,
    'review', data.items.filter(i => i.status === 'Pending Review').length, 'counts', JSON.stringify(data.counts));
})();
