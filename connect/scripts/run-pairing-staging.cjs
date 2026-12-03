'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('node:http');
const { cert, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { createApp } = require('../server/app');
const { createLedgerPairing } = require('../server/ledger-pairing');
const { firestorePairing } = require('../server/firestore-pairing');

const site = path.resolve(__dirname, '../../site/app');
const sdk = path.dirname(require.resolve('firebase/package.json'));
const mime = { '.js': 'application/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const sdkNames = new Set(['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js']);
const apiPaths = new Set(['/api/pairing', '/api/pair/scan-code', '/api/pair/confirm', '/api/pair/request', '/api/pair/request-status']);
const productionProjects = new Set(['mohafzaty-41a32', 'mohafzaty-pro']);

function config(prefix) {
  const projectId = process.env[prefix + '_PROJECT_ID'];
  const apiKey = process.env[prefix + '_WEB_API_KEY'];
  const credential = JSON.parse(process.env[prefix + '_ADMIN_JSON']);
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId || '') || productionProjects.has(projectId) ||
      projectId.startsWith('demo-') || !/^[A-Za-z0-9_-]+$/.test(apiKey || '') || credential.project_id !== projectId) {
    throw new Error('invalid_staging_project');
  }
  return { web: { projectId, apiKey, authDomain: projectId + '.firebaseapp.com' }, credential };
}

function setup() {
  if (!process.env.PAIRING_STAGING_ENABLED || process.env.PAIRING_STAGING_ENABLED !== 'true') return null;
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('emulators_not_allowed');
  }
  const wallet = config('STAGING_WALLET');
  const connect = config('STAGING_CONNECT');
  if (wallet.web.projectId === connect.web.projectId) throw new Error('staging_projects_must_differ');
  const { STAGING_SHOP_ID: shop, STAGING_WALLET_UID: walletUid, STAGING_DEVICE_UID: deviceUid } = process.env;
  if (![shop, walletUid, deviceUid].every(value => /^[A-Za-z0-9_-]{1,128}$/.test(value || ''))) {
    throw new Error('invalid_staging_fixture');
  }

  const walletApp = initializeApp({ projectId: wallet.web.projectId, credential: cert(wallet.credential) }, 'wallet-staging');
  const connectApp = initializeApp({ projectId: connect.web.projectId, credential: cert(connect.credential) }, 'connect-staging');
  const identity = createLedgerPairing({
    walletAuth: getAuth(walletApp), deviceAuth: getAuth(connectApp), projectId: connect.web.projectId,
    ...firestorePairing(getFirestore(connectApp))
  });
  const { server: api } = createApp({ members: {}, tokens: new Map(), orgs: [shop], ledgerPairing: {
    ...identity,
    issueScanCode: process.env.STAGING_SCAN_RULES_READY === 'true' ? identity.issueScanCode : undefined,
    async verifyWallet(header) {
      const user = await identity.verifyWallet(header);
      return user?.uid === walletUid ? user : null;
    },
    async verifyDevice(header) {
      const user = await identity.verifyDevice(header);
      return user?.uid === deviceUid ? user : null;
    }
  } });

  const original = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  const html = original
    .replace('name="connect-pairing-pilot" content="off"', 'name="connect-pairing-pilot" content="staging"')
    .replace('name="wallet-scan-code" content="off"', 'name="wallet-scan-code" content="' +
      (process.env.STAGING_SCAN_RULES_READY === 'true' ? 'on' : 'off') + '"')
    .replaceAll('https://www.gstatic.com/firebasejs/10.14.1/', '/pilot-sdk/')
    .replace(/const CONNECT_CFG = \{[^\n]+\};/, 'const CONNECT_CFG = ' + JSON.stringify(connect.web) + ';')
    .replace(/var FB_CONFIG = \{[\s\S]+?\n\};/, 'var FB_CONFIG = ' + JSON.stringify(wallet.web) + ';');
  if (html.includes('mohafzaty-41a32') || html.includes('mohafzaty-pro.firebaseapp.com') ||
      !html.includes('name="connect-pairing-pilot" content="staging"')) {
    throw new Error('wallet_staging_config_not_applied');
  }
  return { api, html };
}

let staging;
try {
  staging = setup();
} catch (e) {
  // Keep the platform health page available without emitting credential details.
  console.error('Pairing staging configuration is invalid.');
}

const security = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com",
  "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'"
].join('; ');

createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const route = new URL(req.url, 'http://staging.local').pathname;
  if (req.method === 'GET' && route === '/healthz') return res.end('ok');
  if (!staging) return res.writeHead(503).end('Pairing staging is not configured.');
  if (req.method === 'POST' && apiPaths.has(route)) return staging.api.emit('request', req, res);
  if (req.method === 'GET' && ['/', '/app/', '/app/index.html'].includes(route)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': security });
    return res.end(staging.html);
  }

  const name = path.posix.basename(route);
  const type = mime[path.extname(name)];
  const asset = route === '/pilot-sdk/' + name && sdkNames.has(name) ? path.join(sdk, name)
    : route === '/app/' + name && type && name !== 'sw.js' ? path.join(site, name) : null;
  if (req.method !== 'GET' || !asset || !fs.existsSync(asset) || !fs.statSync(asset).isFile()) {
    return res.writeHead(404).end();
  }
  res.setHeader('Content-Type', type);
  fs.createReadStream(asset).pipe(res);
}).listen(Number(process.env.PORT || 3000), '0.0.0.0');
