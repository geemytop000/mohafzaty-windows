'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { createApp } = require('../server/app');
const { createLedgerPairing } = require('../server/ledger-pairing');
const { firestorePairing } = require('../server/firestore-pairing');
const { pairingMembership } = require('../server/pairing-membership');

const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST || '';
if (authHost !== '127.0.0.1:8999' || firestoreHost !== '127.0.0.1:8899') {
  throw new Error('Run with the loopback Auth and Firestore pairing emulators.');
}

const walletProject = 'demo-mohafzaty-wallet';
const connectProject = 'demo-mohafzaty';
const shopId = 'pilot-shop';
const ledgerId = 'main';
const site = path.resolve(__dirname, '../../site/app');
const sdk = path.dirname(require.resolve('firebase/package.json'));
const sdkFiles = new Set(['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js']);
const mime = { '.html':'text/html; charset=utf-8', '.js':'application/javascript', '.css':'text/css',
  '.png':'image/png', '.svg':'image/svg+xml', '.webmanifest':'application/manifest+json' };

function pilotHtml() {
  return fs.readFileSync(path.join(site, 'index.html'), 'utf8')
    .replace('name="connect-pairing-pilot" content="off"', 'name="connect-pairing-pilot" content="local"')
    .replaceAll('https://www.gstatic.com/firebasejs/10.14.1/', '/pilot-sdk/')
    .replace(/const CONNECT_CFG = \{[^\n]+\};/, 'const CONNECT_CFG = { apiKey: "fixture", projectId: "' + connectProject + '" };')
    .replace(/var FB_CONFIG = \{[\s\S]+?\n\};/, 'var FB_CONFIG = { apiKey: "fixture", projectId: "' + walletProject + '" };')
    .replace('fbAuth = firebase.auth(); fbDb = firebase.firestore();',
      'fbAuth = firebase.auth(); fbDb = firebase.firestore(); ' +
      'fbAuth.useEmulator("http://127.0.0.1:8999",{disableWarnings:true}); fbDb.useEmulator("127.0.0.1",8899);')
    .replace("const a = firebase.initializeApp(CONNECT_CFG, 'connect');",
      "const a = firebase.initializeApp(CONNECT_CFG, 'connect'); " +
      'a.auth().useEmulator("http://127.0.0.1:8999",{disableWarnings:true}); a.firestore().useEmulator("127.0.0.1",8899);');
}

async function main() {
  const walletApp = initializeApp({ projectId: walletProject }, 'wallet-pilot');
  const connectApp = initializeApp({ projectId: connectProject }, 'connect-pilot');
  const walletAuth = getAuth(walletApp), deviceAuth = getAuth(connectApp);
  const walletDb = getFirestore(walletApp), connectDb = getFirestore(connectApp);
  const suffix = randomBytes(8).toString('hex'), password = randomBytes(16).toString('hex');
  const email = 'wallet-' + suffix + '@example.test';
  const owner = await walletAuth.createUser({ email, password, emailVerified: true });
  const device = await deviceAuth.createUser({ uid: 'pilot-device-' + suffix });
  const admin = await deviceAuth.createUser({ uid: 'pilot-owner-' + suffix });
  const tokenResponse = await fetch('http://' + authHost + '/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fixture', {
    method:'POST', headers:{ 'content-type':'application/json', authorization:'Bearer owner' },
    body:JSON.stringify({ targetProjectId:connectProject, token:JSON.stringify({ uid:device.uid }), returnSecureToken:true })
  });
  if (!tokenResponse.ok) throw new Error('Could not create the local device session');
  const { idToken } = await tokenResponse.json();
  await walletDb.doc(`users/${owner.uid}/ledger/${ledgerId}_meta`).set({ n: 0 });
  await connectDb.doc('orgs/' + shopId).set({ flags:{ connect:true } });
  await connectDb.doc(`orgs/${shopId}/members/${admin.uid}`).set({ role:'owner' });
  await pairingMembership({ walletDb, connectDb }).grant({ walletUid:owner.uid, ledgerId, orgId:shopId, connectUid:admin.uid });
  const { server: api } = createApp({
    members:{}, tokens:new Map(), orgs:[shopId],
    ledgerPairing:createLedgerPairing({ walletAuth, deviceAuth, projectId:connectProject, ...firestorePairing(connectDb) })
  });
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mohafzaty-local-pairing-'));
  const fixtureFile = path.join(fixtureDir, 'fixture.json');
  fs.writeFileSync(fixtureFile, JSON.stringify({ email, password, deviceToken:idToken }, null, 2), { mode:0o600 });

  createServer((req, res) => {
    const route = new URL(req.url, 'http://127.0.0.1').pathname;
    if (route.startsWith('/api/')) return api.emit('request', req, res);
    if (req.method === 'GET' && (route === '/' || route === '/app/' || route === '/app/index.html')) {
      res.writeHead(200, { 'content-type':mime['.html'], 'cache-control':'no-store',
        'content-security-policy': [
          "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:", "connect-src 'self' http://127.0.0.1:8999 http://127.0.0.1:8899",
          "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'"
        ].join('; ') });
      return res.end(pilotHtml());
    }
    const name = path.posix.basename(route);
    const asset = route === '/pilot-sdk/' + name && sdkFiles.has(name) ? path.join(sdk, name)
      : route === '/app/' + name && mime[path.extname(name)] && name !== 'sw.js' ? path.join(site, name) : null;
    if (!asset || !fs.existsSync(asset) || !fs.statSync(asset).isFile()) return res.writeHead(404).end();
    res.setHeader('content-type', mime[path.extname(name)]);
    fs.createReadStream(asset).pipe(res);
  }).listen(8788, '127.0.0.1', () => {
    console.log('Wallet pilot: http://127.0.0.1:8788/app/');
    console.log('Synthetic credentials (local file): ' + fixtureFile);
  });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
