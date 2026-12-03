'use strict';
// HTTP surface for the review UI. It is a thin layer over the same Inbox engine the tests cover:
// no business rule lives here, and every route goes through the same membership, flag and role checks.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Inbox, Denied, DEFAULT_RETENTION_DAYS } = require('../src/inbox');
const { Flags } = require('../src/flags');
const { AutoSave } = require('../src/autoSave');
const { Pairing, parsePayload, payload } = require('../src/pairing');

const CODES = {
  not_a_member: 403, feature_disabled: 403, role_cannot_submit: 403, role_cannot_review: 403,
  role_cannot_erase: 403, role_cannot_export: 403, private_export_not_allowed: 403,
  not_found: 404, version_conflict: 409, duplicate_of_required: 400, matched_op_required: 400,
  bad_decision: 400, bad_reason: 400, idempotency_key_required: 400, raw_text_not_allowed: 400,
  phase_not_approved: 403, role_cannot_configure: 403, acceptance_required: 400,
  policy_version_mismatch: 400, bad_setting: 400, bad_reason_code: 400,
  role_cannot_pair: 403, unknown_code: 404, code_expired: 410, code_used: 409, code_revoked: 410,
  too_many_attempts: 429, unauthenticated: 401, pairing_not_allowed: 403, device_already_bound: 409,
};

function send(res, code, payload, type) {
  const body = (typeof payload === 'string' || Buffer.isBuffer(payload)) ? payload : JSON.stringify(payload);
  res.writeHead(code, { 'content-type': type || 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

function readBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too_large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { const raw = Buffer.concat(chunks).toString('utf8'); if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('bad_json')); } });
    req.on('error', reject);
  });
}

// members: uid -> { orgId, role }. tokens: token -> uid. Both come from the caller's config, never from a request.
function createApp({ members, tokens, orgs = [], privateExportOrgs = [], orgNames = {}, ledgerPairing, now = () => Date.now(), log = () => {} }) {
  const flags = new Flags({ orgs, privateExportOrgs });
  const pairing = new Pairing({ now });
  const autoSave = new AutoSave({ flags });
  const inbox = new Inbox({ membership: (uid, orgId) => { const m = members[uid]; return m && m.orgId === orgId ? m.role : null; }, flags, autoSave });

  function user(req) {
    const h = String(req.headers.authorization || '');
    const m = h.match(/^Bearer (.+)$/);
    const uid = m ? tokens.get(m[1]) : null;
    const member = uid ? members[uid] : null;
    return member ? { uid, orgId: member.orgId, role: member.role } : null;
  }

  async function redeemForLedger(req, res, confirmation = false) {
    const body = await readBody(req, 4096);
    if (!body || typeof body.ledgerId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.ledgerId) ||
        typeof body.qr !== 'string' || (confirmation &&
          (typeof body.requestId !== 'string' || !/^[0-9a-f]{32}$/.test(body.requestId)))) return send(res, 400, { error: 'bad_pairing_request' });

    const wallet = await ledgerPairing.verifyWallet(req.headers.authorization);
    if (!wallet || typeof wallet.uid !== 'string' || !wallet.uid) return send(res, 401, { error: 'unauthenticated' });
    const device = confirmation ? null : await ledgerPairing.verifyDevice(req.headers['x-connect-device-authorization']);
    if (!confirmation && (!device || typeof device.uid !== 'string' || !device.uid)) {
      return send(res, 401, { error: 'unauthenticated' });
    }

    // Resolve the requested ledger in the verified user's scope. Only the trusted mapping picks the shop.
    const scope = await ledgerPairing.findMembership(wallet.uid, body.ledgerId);
    const qr = parsePayload(body.qr);
    if (!scope || scope.revoked || !['owner', 'reviewer'].includes(scope.role) ||
        typeof scope.orgId !== 'string' || !scope.orgId || !flags.connectEnabled(scope.orgId) ||
        !qr || qr.projectId !== ledgerPairing.projectId || qr.orgId !== scope.orgId) {
      return send(res, 403, { error: 'pairing_not_allowed' });
    }
    const receipt = ledgerPairing.redeem
      ? await ledgerPairing.redeem({ walletUid: wallet.uid, ledgerId: body.ledgerId,
        orgId: scope.orgId, code: qr.code, deviceUid: device?.uid, requestId: confirmation ? body.requestId : undefined })
      : pairing.redeem({ code: qr.code, uid: device.uid, expectedOrgId: scope.orgId });
    return send(res, 200, { paired: true, pairedAt: receipt.pairedAt });
  }

  // The UI is served from the same origin, so the token never has to cross a CORS boundary.
  const UI = path.join(__dirname, '..', 'ui');
  const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/api.js': ['api.js', 'text/javascript; charset=utf-8'],
    '/data.js': ['data.js', 'text/javascript; charset=utf-8'], '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
    '/vendor/qrcode.js': ['vendor/qrcode.js', 'text/javascript; charset=utf-8'] };

  async function route(req, res) {
    const url = new URL(req.url, 'http://local');
    const parts = url.pathname.split('/').filter(Boolean);
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      try { return send(res, 200, fs.readFileSync(path.join(UI, file)), type); }
      catch (e) { return send(res, 404, 'missing', 'text/plain'); }
    }
    if (req.method === 'POST' && ledgerPairing?.request && ledgerPairing?.status && ledgerPairing?.redeem) {
      if (url.pathname === '/api/pair/confirm') return redeemForLedger(req, res, true);
      if (url.pathname === '/api/pair/request' || url.pathname === '/api/pair/request-status') {
        const device = await ledgerPairing.verifyDevice(req.headers.authorization);
        if (!device || typeof device.uid !== 'string' || !device.uid) {
          return send(res, 401, { error: 'unauthenticated' });
        }
        const body = await readBody(req, 4096);
        if (url.pathname === '/api/pair/request-status') {
          return send(res, 200, await ledgerPairing.status({ deviceUid: device.uid, requestId: body?.requestId }));
        }
        const qr = typeof body?.qr === 'string' ? parsePayload(body.qr) : null;
        if (!qr || qr.projectId !== ledgerPairing.projectId) return send(res, 403, { error: 'pairing_not_allowed' });
        return send(res, 201, await ledgerPairing.request({ deviceUid: device.uid, orgId: qr.orgId, code: qr.code }));
      }
    }
    // Device side of pairing, pilot only: the phone is not a shop member, so it redeems a code without a
    // shop session and asks for its own binding status afterwards. In the Firebase backend the same two
    // calls run behind a Firebase Auth device account.
    if (req.method === 'POST' && url.pathname === '/api/pair/redeem') {
      if (ledgerPairing) return redeemForLedger(req, res);
      const body = await readBody(req);
      const deviceId = String(body.deviceId || '').slice(0, 64);
      if (!deviceId) return send(res, 400, { error: 'device_required' });
      const out = pairing.redeem({ code: body.code, uid: deviceId, label: body.label });
      return send(res, 200, Object.assign({}, out, { orgName: out.orgName || orgNames[out.orgId] || null }));
    }
    if (req.method === 'GET' && url.pathname === '/api/pair/status') {
      const q = url.searchParams;
      return send(res, 200, pairing.deviceStatus({ orgId: String(q.get('org') || ''), deviceId: String(q.get('device') || '') }));
    }
    const issuer = url.pathname === '/api/pairing' ? ledgerPairing?.issue
      : url.pathname === '/api/pair/scan-code' ? ledgerPairing?.issueScanCode : null;
    if (req.method === 'POST' && issuer) {
      const wallet = await ledgerPairing.verifyWallet(req.headers.authorization);
      if (!wallet || typeof wallet.uid !== 'string' || !wallet.uid) {
        return send(res, 401, { error: 'unauthenticated' });
      }
      const body = await readBody(req, 4096);
      if (!body || typeof body.ledgerId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.ledgerId)) {
        return send(res, 400, { error: 'bad_pairing_request' });
      }
      const scope = await ledgerPairing.findMembership(wallet.uid, body.ledgerId);
      if (!scope || !flags.connectEnabled(scope.orgId)) return send(res, 403, { error: 'pairing_not_allowed' });
      const issued = await issuer({ walletUid: wallet.uid, ledgerId: body.ledgerId, orgId: scope.orgId });
      return send(res, 200, { ...issued, payload: payload(issued.code, {
        orgId: scope.orgId, config: { projectId: ledgerPairing.projectId }
      }) });
    }
    const me = user(req);
    if (!me) return send(res, 401, { error: 'unauthenticated' });
    const ctx = { uid: me.uid, orgId: me.orgId, role: me.role };

    if (req.method === 'GET' && url.pathname === '/api/me') {
      return send(res, 200, { uid: me.uid, orgId: me.orgId, role: me.role,
        flags: { connect: flags.connectEnabled(me.orgId), privateExport: flags.allowPrivateExport(me.orgId),
          autoSave: autoSave.get(me.orgId).enabled },
        retentionDays: DEFAULT_RETENTION_DAYS });
    }
    if (req.method === 'GET' && url.pathname === '/api/items') {
      const q = url.searchParams;
      const out = inbox.list(Object.assign(ctx, { status: q.get('status') || undefined, q: q.get('q') || undefined,
        auto: q.get('auto') === '1',
        sort: q.get('sort') || 'receivedAt', page: Number(q.get('page') || 1), pageSize: Math.min(100, Number(q.get('pageSize') || 50)) }));
      return send(res, 200, out);
    }
    if (req.method === 'POST' && url.pathname === '/api/items') {
      const body = await readBody(req);
      const out = await inbox.submit(Object.assign(ctx, { deviceId: body.deviceId, idempotencyKey: body.idempotencyKey,
        summary: body.summary, private: body.private }));
      return send(res, 200, out);
    }
    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'items' && parts[3] === 'decide') {
      const body = await readBody(req);
      const out = await inbox.decide(Object.assign(ctx, { id: parts[2], expectedVersion: body.expectedVersion, decision: body.decision,
        matchedOpId: body.matchedOpId, duplicateOf: body.duplicateOf, note: body.note }));
      return send(res, 200, out);
    }
    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'items' && parts[3] === 'erase') {
      const body = await readBody(req);
      return send(res, 200, inbox.erasePrivate(Object.assign(ctx, { id: parts[2], reason: body.reason || 'owner_request' })));
    }
    if (req.method === 'GET' && url.pathname === '/api/counts') {
      if (!flags.connectEnabled(me.orgId)) return send(res, 403, { error: 'feature_disabled' });
      return send(res, 200, inbox.operationalCounts(me.orgId));
    }
    // Auto-save settings. The copy the owner accepts is served from the engine, so the words in the UI and the
    // version stored with an acceptance cannot drift apart.
    if (req.method === 'GET' && url.pathname === '/api/settings/autosave') {
      if (!flags.connectEnabled(me.orgId)) return send(res, 403, { error: 'feature_disabled' });
      return send(res, 200, { settings: autoSave.get(me.orgId), copy: autoSave.copy() });
    }
    if (req.method === 'POST' && url.pathname === '/api/settings/autosave') {
      const body = await readBody(req);
      if (body.enabled === false) return send(res, 200, { settings: autoSave.disable(ctx) });
      // Only the settings actually sent are changed; anything absent keeps its default.
      const patch = {};
      for (const k of ['amountCapMinor', 'directions', 'knownNumbersOnly', 'dailyCountCap', 'dailyAmountCapMinor'])
        if (body[k] !== undefined) patch[k] = body[k];
      const out = autoSave.enable(Object.assign(ctx, { accepted: body.accepted, policyVersion: body.policyVersion, patch }));
      return send(res, 200, { settings: out });
    }
    // QR pairing, shop side: mint a one-time code, list bound devices, revoke one.
    if (req.method === 'POST' && url.pathname === '/api/pairing') {
      const out = pairing.create({ orgId: me.orgId, orgName: orgNames[me.orgId] || null, byUid: me.uid, role: me.role, config: require('../src/firebaseConfig').load() });
      return send(res, 200, out);
    }
    if (req.method === 'GET' && url.pathname === '/api/devices') {
      return send(res, 200, { devices: pairing.listDevices({ orgId: me.orgId, role: me.role }) });
    }
    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'devices' && parts[3] === 'revoke') {
      return send(res, 200, pairing.revoke({ orgId: me.orgId, deviceId: decodeURIComponent(parts[2]), byUid: me.uid, role: me.role }));
    }
    if (req.method === 'GET' && url.pathname === '/api/export.csv') {
      const csv = inbox.exportCsv(Object.assign(ctx, { includePrivate: url.searchParams.get('private') === '1' }));
      return send(res, 200, csv, 'text/csv; charset=utf-8');
    }
    return send(res, 404, { error: 'no_route' });
  }

  const server = http.createServer(async (req, res) => {
    let code = 500;
    try {
      await route(req, res);
      code = res.statusCode;
    } catch (e) {
      if (e instanceof Denied) { code = CODES[e.code] || 400; send(res, code, { error: e.code }); }
      else if (e && (e.message === 'bad_json' || e.message === 'too_large')) { code = 400; send(res, 400, { error: e.message }); }
      else { send(res, 500, { error: 'server_error' }); }
    } finally {
      log({ at: now(), method: req.method, path: req.url.split('?')[0], status: code }); // no bodies, no query values
    }
  });
  return { server, inbox, flags, autoSave };
}

module.exports = { createApp, CODES };
