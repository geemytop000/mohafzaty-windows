'use strict';
const fs = require('fs');
const path = require('path');
const { isPlatformOwner, isRecent } = require('./auth');
const { toCsv } = require('./csv');
const { accountStats } = require('./stats');

const SEC_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const PUBLIC = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function createApp({ verifier, store, rateLimit = { max: 120, windowMs: 60000 }, now = () => Date.now() }) {
  const hits = new Map();
  function limited(key) {
    const t = now(); const e = hits.get(key) || { n: 0, reset: t + rateLimit.windowMs };
    if (t > e.reset) { e.n = 0; e.reset = t + rateLimit.windowMs; }
    e.n++; hits.set(key, e); return e.n > rateLimit.max;
  }
  const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(code, Object.assign({ 'Content-Type': type }, SEC_HEADERS, extra));
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const reqId = () => require('crypto').randomUUID();

  async function readBody(req) {
    return new Promise((resolve, reject) => {
      let s = ''; req.on('data', c => { s += c; if (s.length > 4096) { reject(new Error('too large')); req.destroy(); } });
      req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
    });
  }
  // Auth runs on every API request: signature, then platform-owner claim. No UI-only gating.
  async function authenticate(req) {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) return null;
    try { const u = await verifier.verify(h.slice(7)); return isPlatformOwner(u) ? u : null; } catch (e) { return null; }
  }
  const publicUser = u => ({ uid: u.uid, name: u.name, email: u.email, phone: u.phone, providers: u.providers,
    createdAt: u.createdAt, lastSignIn: u.lastSignIn, disabled: u.disabled, emailVerified: u.emailVerified, onboarded: u.onboarded });

  async function api(req, res, url) {
    const ip = req.socket.remoteAddress || 'x';
    if (limited(ip)) return send(res, 429, { error: 'rate_limited' });
    const admin = await authenticate(req);
    // Same response for missing, invalid or non-admin: don't reveal that the area exists.
    if (!admin) return send(res, 404, { error: 'not_found' });
    if (limited('admin:' + admin.uid)) return send(res, 429, { error: 'rate_limited' });
    const id = reqId(); const p = url.pathname; const m = req.method;
    const audit = (action, target, result, extra) => store.appendAudit(Object.assign({ requestId: id, adminUid: admin.uid, action, targetUid: target || null, result }, extra || {}));
    const needRecent = async (action, target) => {
      if (isRecent(admin)) return true;
      await audit(action, target, 'denied_stale_auth'); send(res, 403, { error: 'recent_login_required' }); return false;
    };
    let mm;
    if (m === 'GET' && p === '/api/stats') {
      const users = await store.listUsers();
      return send(res, 200, { accounts: accountStats(users), subscriptions: (await store.subscriptionStats()) || { status: 'unavailable', reason: 'المشروع مجاني ومفيش نظام دفع.' } });
    }
    if (m === 'GET' && (p === '/api/customers' || p === '/api/customers.csv')) {
      const csv = p.endsWith('.csv');
      if (csv && !(await needRecent('export_customers'))) return;
      const q = (url.searchParams.get('q') || '').toLowerCase().slice(0, 100);
      const st = url.searchParams.get('status') || '';
      const sort = ['createdAt', 'lastSignIn', 'name'].includes(url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'createdAt';
      const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
      const size = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') || '20', 10) || 20));
      let rows = (await store.listUsers()).filter(u => !q || [u.name, u.email, u.phone, u.uid].join(' ').toLowerCase().includes(q));
      if (st === 'disabled') rows = rows.filter(u => u.disabled);
      if (st === 'active') rows = rows.filter(u => !u.disabled);
      if (st === 'incomplete') rows = rows.filter(u => !u.onboarded);
      rows.sort((a, b) => sort === 'name' ? String(a.name).localeCompare(b.name, 'ar') : b[sort] - a[sort]);
      if (csv) {
        const out = rows.map(u => ({ uid: u.uid, name: u.name, email: u.email, phone: u.phone, providers: u.providers.join('|'),
          createdAt: new Date(u.createdAt).toISOString(), disabled: u.disabled, emailVerified: u.emailVerified, onboarded: u.onboarded }));
        await audit('export_customers', null, 'ok', { rows: out.length });
        return send(res, 200, toCsv(out, Object.keys(out[0] || { uid: 1 })), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="customers.csv"' });
      }
      return send(res, 200, { total: rows.length, page, pageSize: size, rows: rows.slice((page - 1) * size, page * size).map(publicUser) });
    }
    if (m === 'GET' && (mm = p.match(/^\/api\/customers\/([\w-]{1,64})$/))) {
      const u = await store.getUser(mm[1]); if (!u) return send(res, 404, { error: 'not_found' });
      return send(res, 200, { user: publicUser(u), audit: (await store.listAudit()).filter(a => a.targetUid === u.uid) });
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/customers\/([\w-]{1,64})\/(disable|enable)$/))) {
      const action = mm[2] + '_account';
      if (!(await needRecent(action, mm[1]))) return;
      let body; try { body = await readBody(req); } catch (e) { return send(res, 400, { error: 'bad_body' }); }
      const reason = String(body.reason || '').trim().slice(0, 300);
      if (!reason) return send(res, 400, { error: 'reason_required' });
      const u = await store.getUser(mm[1]); if (!u) return send(res, 404, { error: 'not_found' });
      const disabled = mm[2] === 'disable';
      await store.setDisabled(u.uid, disabled);
      await audit(action, u.uid, 'ok', { reason, before: { disabled: u.disabled }, after: { disabled } });
      return send(res, 200, { ok: true, requestId: id,
        note: disabled ? 'الحساب اتعطل. الجلسات اتلغت، لكن النسخة اللي شغالة أوفلاين على جهازه ممكن تفضل شغالة لحد ما تتصل بالإنترنت.' : undefined });
    }
    // Permanent deletion is intentionally not implemented.
    if (m === 'GET' && p === '/api/flags') return send(res, 200, { flags: await store.getFlags() });
    if (m === 'POST' && (mm = p.match(/^\/api\/flags\/([A-Za-z]{1,40})$/))) {
      if (!(await needRecent('change_flag', mm[1]))) return;
      const flags = await store.getFlags(); const f = flags[mm[1]]; if (!f) return send(res, 404, { error: 'not_found' });
      let body; try { body = await readBody(req); } catch (e) { return send(res, 400, { error: 'bad_body' }); }
      const patch = {};
      if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
      if (body.rollout !== undefined) { const r = Number(body.rollout); if (!(r >= 0 && r <= 100)) return send(res, 400, { error: 'bad_rollout' }); patch.rollout = r; }
      if (Array.isArray(body.orgs)) patch.orgs = body.orgs.map(String).slice(0, 50);
      if (!Object.keys(patch).length) return send(res, 400, { error: 'empty_patch' });
      // A flag never replaces a phase approval: unapproved features cannot be switched on.
      if ((patch.enabled === true || patch.rollout > 0) && !f.approved) {
        await audit('change_flag', mm[1], 'denied_not_approved'); return send(res, 403, { error: 'phase_not_approved' });
      }
      await store.setFlag(mm[1], patch);
      await audit('change_flag', mm[1], 'ok', { before: { enabled: f.enabled, rollout: f.rollout, orgs: f.orgs }, after: patch });
      return send(res, 200, { ok: true, requestId: id });
    }
    if (m === 'POST' && p === '/api/kill-switch') {
      // Emergency stop: not gated by recent sign-in so it is always fast; always audited.
      const flags = await store.getFlags();
      for (const k of Object.keys(flags)) if (flags[k].enabled) await store.setFlag(k, { enabled: false, rollout: 0 });
      await audit('kill_switch', null, 'ok'); return send(res, 200, { ok: true });
    }
    if (m === 'GET' && p === '/api/audit') return send(res, 200, { entries: (await store.listAudit()).slice(0, 200) });
    if (m === 'GET' && p === '/api/connect') {
      const s = await store.connectStats();
      return send(res, 200, s || { status: 'in_development', note: 'مزامنة Connect متعددة الأجهزة لسه متنفذتش. مفيش أرقام وهمية.' });
    }
    if (m === 'GET' && p === '/api/health') {
      const U = { status: 'Unknown', note: 'مفيش فحص أو مصدر موثوق متوصل لسه' };
      return send(res, 200, { site: U, auth: U, firestore: U, sync: U, connect: U, errorRate: U, latency: U, lastRelease: U });
    }
    if (m === 'GET' && p === '/api/alerts') {
      const users = await store.listUsers(); const t = now(); const a = [];
      const n = users.filter(u => u.createdAt > t - 86400000).length;
      if (n) a.push({ severity: 'info', kind: 'new_signups', count: n, at: new Date(t).toISOString(), text: `${n} تسجيل جديد في آخر 24 ساعة`, link: '#customers', read: false });
      return send(res, 200, { alerts: a, unavailable: ['failed_logins', 'firebase_usage', 'error_rate', 'sync_outage'] });
    }
    return send(res, 404, { error: 'not_found' });
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      // Static shell holds no data. Data access always goes through /api with a verified token.
      const f = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const full = path.join(PUBLIC, f);
      if (!full.startsWith(PUBLIC + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return send(res, 404, { error: 'not_found' });
      return send(res, 200, fs.readFileSync(full), TYPES[path.extname(full)] || 'application/octet-stream');
    } catch (e) { return send(res, 500, { error: 'server_error' }); }
  };
}
module.exports = { createApp };
