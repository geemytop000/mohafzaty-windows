// Firebase adapter for the review UI: the same interface as api.js (ConnectApi.create). There is no server
// code on the Spark plan: every write is a Firestore batch from the signed-in user, and the security rules
// (firebase/firestore.rules) are the server. Each write set is built by connectWrites.mjs, and the rules
// re-check it. Loaded as an ES module; the Firebase SDK comes from the official CDN.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, collection, getDocs, query, where, orderBy, limit as qlimit, getCountFromServer,
  writeBatch, serverTimestamp, Timestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { SERVER_TIME, POLICY_VERSION, utcDayId } from './connectWrites.mjs';

const REASONS = ['auto_reversal', 'not_a_transaction', 'scam_suspected'];
const sha256hex = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

export async function createFirebaseApi(config) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  let ident = null;

  async function me() {
    const u = auth.currentUser;
    if (!u) throw new Error('unauthenticated');
    if (ident && ident.uid === u.uid) return ident;
    const m = await getDoc(doc(db, 'users', u.uid));
    if (!m.exists()) throw new Error('not_a_member');
    const d = m.data();
    const org = await getDoc(doc(db, 'orgs', d.orgId));
    const flags = org.exists() ? (org.data().flags || {}) : {};
    ident = { uid: u.uid, orgId: d.orgId, role: d.role,
      flags: { connect: flags.connect === true, privateExport: flags.privateExport === true },
      retentionDays: (org.exists() && org.data().retentionDays) || 30 };
    return ident;
  }
  const base = orgId => ['orgs', orgId];
  const ref = (orgId, ...p) => doc(db, ...base(orgId), ...p);
  const live = () => where('expiresAt', '>', Timestamp.now());
  const ms = t => (t && t.toMillis ? t.toMillis() : t);
  const clean = (id, d) => { const o = Object.assign({ id }, d); for (const k of ['createdAt', 'expiresAt', 'privateErasedAt']) if (o[k] && o[k].toMillis) o[k] = o[k].toMillis(); return o; };

  async function withPrivate(orgId, role, item) {
    if (!item.hasPrivate || !['owner', 'reviewer'].includes(role)) return item;
    try { const p = await getDoc(ref(orgId, 'items', item.id, 'private', 'block')); item.private = p.exists() ? p.data() : null; }
    catch (e) { item.private = null; }
    return item;
  }

  // Retention. A record is unreadable by fetch from the second it expires; this deletes what has expired.
  // Runs when the app opens. Anyone signed in as a member can run it, and the rules allow a delete only when
  // the record's own expiry time has passed.
  async function purge(orgId) {
    const snap = await getDocs(query(collection(db, ...base(orgId), 'expiry'), where('expiresAt', '<=', Timestamp.now()), qlimit(100)));
    let n = 0;
    for (const e of snap.docs) {
      const id = e.id, d = e.data(), b = writeBatch(db);
      if (d.hasPrivate) b.delete(ref(orgId, 'items', id, 'private', 'block'));
      b.delete(ref(orgId, 'items', id));
      if (d.refKey) b.delete(ref(orgId, 'refs', d.refKey));
      b.delete(e.ref);
      try { await b.commit(); n++; } catch (err) { /* another client got there first, or not yet due: harmless */ }
    }
    return { purged: n };
  }

  async function list({ orgId, role, status, auto, pageSize = 50 } = {}) {
    const items = collection(db, ...base(orgId), 'items');
    const clauses = [live(), orderBy('expiresAt', 'desc'), qlimit(Math.min(100, pageSize))];
    if (status) clauses.unshift(where('status', '==', status));
    if (auto) clauses.unshift(where('autoCommitted', '==', true));
    const snap = await getDocs(query(items, ...clauses));
    const now = Date.now(), rows = [];
    for (const d of snap.docs) { if (ms(d.data().expiresAt) <= now) continue; rows.push(await withPrivate(orgId, role, clean(d.id, d.data()))); }
    rows.sort((a, b) => b.receivedAtMs - a.receivedAtMs);
    return { total: rows.length, rows };
  }

  async function counts(orgId) {
    const total = await getCountFromServer(query(collection(db, ...base(orgId), 'items'), live()));
    return { total: total.data().count };
  }

  async function decide(id, p) {
    const { orgId, uid } = await me();
    const it = await getDoc(ref(orgId, 'items', id));
    if (!it.exists()) throw new Error('not_found');
    const cur = it.data();
    if (cur.version !== p.expectedVersion) throw new Error('version_conflict');
    if (p.reasonCode != null && !REASONS.includes(p.reasonCode)) throw new Error('bad_reason_code');
    const next = { review: 'Reviewed', reject: 'Rejected', match: 'Matched', duplicate: 'Rejected' }[p.decision];
    if (!next) throw new Error('bad_decision');
    if (p.decision === 'duplicate' && !p.duplicateOf) throw new Error('duplicate_of_required');
    const version = cur.version + 1, b = writeBatch(db);
    const rec = { status: next, version, decisions: [...cur.decisions, { by: uid, from: cur.status, to: next,
      at: Date.now(), note: String(p.note || '').slice(0, 200), reasonCode: p.reasonCode || null }] };
    if (p.decision === 'match') rec.matchedOpId = String(p.matchedOpId);
    if (p.decision === 'duplicate') rec.duplicateOf = String(p.duplicateOf);
    if (cur.conflict) rec.conflict = Object.assign({}, cur.conflict, { resolved: true });
    const reversal = cur.autoCommitted && p.decision === 'reject' && !!p.reasonCode;
    if (reversal) { rec.autoReversedAt = Date.now(); rec.autoReversedBy = uid; }
    b.update(ref(orgId, 'items', id), rec);
    b.set(ref(orgId, 'audit', id + '_' + version), { uid, at: SERVER_TIME_(), orgId, action: reversal ? 'auto_reversal' : 'decide', id, status: next });
    if (p.decision === 'duplicate') {
      const canon = await getDoc(ref(orgId, 'items', String(p.duplicateOf)));
      if (!canon.exists() || String(p.duplicateOf) === id) throw new Error('not_found');
      b.update(canon.ref, { duplicates: [...(canon.data().duplicates || []), id] });
    }
    if (p.decision === 'review' && cur.summary && cur.summary.counterpartyHash) {
      b.set(ref(orgId, 'knownNumbers', cur.summary.counterpartyHash), { addedAt: SERVER_TIME_(), by: uid, itemId: id });
    }
    try { await b.commit(); } catch (e) { throw new Error(e.code === 'permission-denied' ? 'version_conflict' : e.message); }
    return { id, status: next, version };
  }
  const SERVER_TIME_ = () => serverTimestamp();

  async function erase(id) {
    const { orgId, uid } = await me();
    const it = await getDoc(ref(orgId, 'items', id));
    if (!it.exists() || !it.data().hasPrivate) return { id, erased: false };
    const version = it.data().version + 1, b = writeBatch(db);
    b.update(ref(orgId, 'items', id), { hasPrivate: false, privateErasedAt: serverTimestamp(), version });
    b.delete(ref(orgId, 'items', id, 'private', 'block'));
    b.set(ref(orgId, 'audit', id + '_' + version), { uid, at: serverTimestamp(), orgId, action: 'erase_private', id });
    await b.commit();
    return { id, erased: true };
  }

  async function autoSaveSettings() {
    const { orgId } = await me();
    const copy = await (await fetch(new URL('./autosave-copy.json', import.meta.url))).json();
    const s = await getDoc(ref(orgId, 'settings', 'autosave'));
    const d = s.exists() ? s.data() : {};
    const settings = Object.assign({ enabled: false, amountCapMinor: 500000, directions: ['in'], knownNumbersOnly: true,
      dailyCountCap: 20, dailyAmountCapMinor: 2000000 }, d);
    if (settings.acceptedAt && settings.acceptedAt.toMillis) settings.acceptedAt = settings.acceptedAt.toMillis();
    return { settings, copy };
  }

  async function saveAutoSave(p) {
    const { orgId, uid } = await me();
    const cur = await getDoc(ref(orgId, 'settings', 'autosave'));
    const rev = ((cur.exists() && cur.data().rev) || 0) + 1, b = writeBatch(db);
    if (p.enabled === true) {
      if (p.policyVersion !== POLICY_VERSION || p.accepted !== true) throw new Error('policy_version_mismatch');
      b.set(ref(orgId, 'settings', 'autosave'), { enabled: true, acceptedBy: uid, acceptedAt: serverTimestamp(), policyVersion: POLICY_VERSION,
        amountCapMinor: p.amountCapMinor, directions: p.directions, knownNumbersOnly: p.knownNumbersOnly,
        dailyCountCap: p.dailyCountCap, dailyAmountCapMinor: p.dailyAmountCapMinor, rev });
      b.set(ref(orgId, 'audit', 'as_' + rev), { uid, at: serverTimestamp(), orgId, action: 'autosave_enable' });
    } else {
      b.update(ref(orgId, 'settings', 'autosave'), { enabled: false, rev });
      b.set(ref(orgId, 'audit', 'as_' + rev), { uid, at: serverTimestamp(), orgId, action: 'autosave_disable' });
    }
    await b.commit();
    return autoSaveSettings();
  }

  // Pairing: a reviewer or owner makes a one-time code (10 minutes, one use). The shop screen shows it as a QR
  // with the org id. The code never leaves memory; only its SHA-256 is stored.
  // The rules compare expiresAt with the SERVER's request time (at most 10 minutes ahead), so a computer whose
  // clock is a minute or more off would be refused. Measure the offset from the hosting server's Date header first.
  async function serverOffsetMs() {
    try {
      const r = await fetch(location.pathname || '/', { method: 'HEAD', cache: 'no-store' });
      const d = Date.parse(r.headers.get('date') || '');
      return Number.isFinite(d) ? d - Date.now() : 0;
    } catch (e) { return 0; }
  }
  async function createPairing() {
    const { orgId, uid } = await me();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const code = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    const offset = await serverOffsetMs();
    const ttl = 8 * 60000;                                   // under the 10 minute cap, with room for network delay
    const expiresAt = Timestamp.fromMillis(Date.now() + offset + ttl);
    const b = writeBatch(db);
    b.set(ref(orgId, 'pairings', await sha256hex(code)), { createdBy: uid, createdAt: serverTimestamp(), expiresAt, usedBy: null });
    await b.commit();
    // the screen counts down on the local clock, so hand back the expiry in local time
    return { orgId, code, expiresAt: Date.now() + ttl, payload: JSON.stringify({ v: 1, org: orgId, code, project: config.projectId }) };
  }
  // Paired phones: the device members of this shop. Nothing personal: a label the phone chose, join time, revoked flag.
  async function devices() {
    const { orgId } = await me();
    const snap = await getDocs(query(collection(db, ...base(orgId), 'members'), where('role', '==', 'device')));
    const ms = d => (d && d.toMillis ? d.toMillis() : 0);
    const out = snap.docs.map(s => { const d = s.data(); return { deviceId: s.id, label: d.label || 'هاتف', pairedAt: ms(d.joinedAt), revokedAt: d.revoked ? (ms(d.joinedAt) || 1) : 0 }; });
    out.sort((a, b) => b.pairedAt - a.pairedAt);
    return { devices: out };
  }
  async function revokeDevice(uid, revoked = true) {
    const { orgId } = await me();
    const b = writeBatch(db); b.update(ref(orgId, 'members', uid), { revoked }); await b.commit();
  }

  return {
    signIn: (email, password) => signInWithEmailAndPassword(auth, email, password),
    signOut: () => signOut(auth),
    me, list, counts, purge, decide, erase, autoSaveSettings, saveAutoSave, createPairing, devices, revokeDevice,
  };
}
