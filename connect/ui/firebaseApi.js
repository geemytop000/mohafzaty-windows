// Firebase adapter for the review UI: the same interface as api.js (ConnectApi.create), so the UI can
// swap the local pilot server for the Firebase backend by config. Reads come straight from Firestore
// under the security rules (a member sees only their org; the personal block only for owner/reviewer);
// every write goes through the callable functions that run the shared engine.
// Loaded as an ES module; the Firebase SDK comes from the official CDN.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, collection, getDocs, query, where, orderBy, limit as qlimit, getCountFromServer }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js';

export async function createFirebaseApi(config) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const fns = getFunctions(app, config.region || 'europe-west1');

  async function me() {
    const u = auth.currentUser;
    if (!u) throw new Error('unauthenticated');
    const m = await getDoc(doc(db, 'users', u.uid));
    if (!m.exists()) throw new Error('not_a_member');
    const d = m.data();
    const org = await getDoc(doc(db, 'orgs', d.orgId));
    const flags = org.exists() ? (org.data().flags || {}) : {};
    return { uid: u.uid, orgId: d.orgId, role: d.role,
      flags: { connect: flags.connect === true, privateExport: flags.privateExport === true },
      retentionDays: (org.exists() && org.data().retentionDays) || 30 };
  }

  async function withPrivate(orgId, role, item) {
    if (!item.hasPrivate || !['owner', 'reviewer'].includes(role)) return item;
    const p = await getDoc(doc(db, 'orgs', orgId, 'items', item.id, 'private', 'block'));
    item.private = p.exists() ? p.data() : null;
    return item;
  }

  async function list({ orgId, role, status, auto, page = 1, pageSize = 50 } = {}) {
    const items = collection(db, 'orgs', orgId, 'items');
    const clauses = [orderBy('receivedAtMs', 'desc'), qlimit(Math.min(100, pageSize))];
    if (status) clauses.unshift(where('status', '==', status));
    if (auto) clauses.unshift(where('autoCommitted', '==', true));
    const snap = await getDocs(query(items, ...clauses));
    const rows = [];
    for (const d of snap.docs) rows.push(await withPrivate(orgId, role, Object.assign({ id: d.id }, d.data())));
    return { total: rows.length, rows };
  }

  async function counts(orgId) {
    const items = collection(db, 'orgs', orgId, 'items');
    const total = await getCountFromServer(query(items));
    return { total: total.data().count };
  }

  const callable = name => httpsCallable(fns, name);
  return {
    signIn: (email, password) => signInWithEmailAndPassword(auth, email, password),
    signOut: () => signOut(auth),
    me,
    list,
    counts,
    decide: async (id, payload) => (await callable('decideItem')(Object.assign({ id }, payload))).data,
    erase: async (id, reason) => (await callable('eraseItem')({ id, reason: reason || 'owner_request' })).data,
    autoSaveSettings: async () => (await callable('autoSaveCopy')()).data,
    saveAutoSave: async payload => (await callable('saveAutoSave')(payload)).data,
  };
}
