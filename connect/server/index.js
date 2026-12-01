'use strict';
// Local pilot server: the review UI talks to the real engine. All Connect flags are OFF unless an org is
// listed in CONNECT_ORGS, so a fresh start answers 403 everywhere.
const fs = require('fs');
const crypto = require('crypto');
const { createApp } = require('./app');

const port = Number(process.env.PORT || 8788);
const orgs = String(process.env.CONNECT_ORGS || '').split(',').map(s => s.trim()).filter(Boolean);
const privateExportOrgs = String(process.env.CONNECT_PRIVATE_EXPORT_ORGS || '').split(',').map(s => s.trim()).filter(Boolean);

let members = {}; const tokens = new Map();
if (process.env.CONNECT_USERS) {
  const cfg = JSON.parse(fs.readFileSync(process.env.CONNECT_USERS, 'utf8'));
  members = cfg.members || {};
  for (const [token, uid] of Object.entries(cfg.tokens || {})) tokens.set(token, uid);
} else {
  // Demo accounts only: synthetic users, random one-time tokens printed here and never written to disk.
  members = { owner: { orgId: 'demo', role: 'owner' }, reviewer: { orgId: 'demo', role: 'reviewer' }, staff: { orgId: 'demo', role: 'staff' } };
  for (const uid of Object.keys(members)) { const t = crypto.randomBytes(18).toString('hex'); tokens.set(t, uid); console.log('token ' + uid + ' ' + t); }
}

const { server, inbox } = createApp({ members, tokens, orgs, privateExportOrgs, log: l => console.log(JSON.stringify(l)) });
server.listen(port, '127.0.0.1', () => {
  console.log('connect ui server on http://127.0.0.1:' + port + ' | flag orgs: ' + (orgs.join(',') || 'none (everything is 403 until you set CONNECT_ORGS)'));
});
setInterval(() => { const out = inbox.purgeExpired(); if (out.total) console.log(JSON.stringify({ at: Date.now(), action: 'purge_expired', total: out.total })); }, 60 * 60 * 1000).unref();
