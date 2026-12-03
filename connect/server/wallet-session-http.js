'use strict';

const { createServer } = require('node:http');
const { initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { createWalletSession } = require('./wallet-session');

function projectApp(env, projectId, name) {
  const credentials = JSON.parse(process.env[env]);
  if (credentials.project_id !== projectId) throw new Error(`Unexpected project for ${env}`);
  return initializeApp({ credential: cert(credentials), projectId }, name);
}

const wallet = projectApp('WALLET_ADMIN_JSON', 'mohafzaty-41a32', 'wallet');
const connect = projectApp('CONNECT_ADMIN_JSON', 'mohafzaty-pro', 'connect');
const session = createWalletSession({ walletAuth: getAuth(wallet), connectAuth: getAuth(connect), db: getFirestore(connect) });
const origin = 'https://mohafzatypro.com';

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body ? JSON.stringify(body) : undefined);
  };
  if (req.method === 'GET' && req.url === '/healthz') return send(200, { ok: true });
  const match = /^\/api\/wallet-session\/([A-Za-z0-9_-]{1,128})$/.exec(req.url);
  const approval = /^\/api\/wallet-capture\/([A-Za-z0-9_-]{1,128})\/([a-f0-9]{64})$/.exec(req.url);
  const redeem = req.url === '/api/wallet-capture/redeem';
  if (!match && !approval && !redeem) return send(404);
  if (req.headers.origin && req.headers.origin !== origin) return send(403);
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization');
  if (req.method === 'OPTIONS') return send(204);
  if (req.method !== 'POST') return send(405);
  const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
  if (!bearer) return send(401);
  try {
    if (approval) return send(await session.approveCapture(bearer[1], approval[1], approval[2]) ? 204 : 403);
    const result = redeem ? await session.redeemCapture(bearer[1]) : await session(bearer[1], match[1]);
    return result ? send(200, result) : send(403);
  } catch (error) {
    return send(error.code === 6 ? 409 : error.code?.startsWith('auth/') ? 401 : 503);
  }
}).listen(Number(process.env.PORT || 8788));
