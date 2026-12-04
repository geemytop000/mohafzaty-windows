'use strict';

const { createServer } = require('node:http');
const path = require('node:path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { createWalletSession } = require('./wallet-session');

const { readPilotConfig } = require('./wallet-session-pilot');

const config = readPilotConfig(process.env);
const wallet = initializeApp({ credential: cert(config.wallet.credentials), projectId: config.wallet.projectId }, 'wallet');
const connect = initializeApp({ credential: cert(config.connect.credentials), projectId: config.connect.projectId }, 'connect');
const session = createWalletSession({
  walletAuth: getAuth(wallet), connectAuth: getAuth(connect), db: getFirestore(connect),
  pilotScope: config.scope
});
const { RAILWAY_PILOT_ORIGIN, createPilotWeb } = require('./wallet-session-web');
const origin = 'https://pilot.mohafzatypro.com';
const allowedOrigins = new Set([origin]);
const web = process.env.PILOT_WEB_DIR && createPilotWeb(path.resolve(process.env.PILOT_WEB_DIR));
if (web) allowedOrigins.add(RAILWAY_PILOT_ORIGIN);

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body ? JSON.stringify(body) : undefined);
  };
  if (req.method === 'GET' && req.url === '/healthz') return send(200, { ok: true });
  if (web && web(req, res)) return;
  const match = /^\/api\/wallet-session\/([A-Za-z0-9_-]{1,128})$/.exec(req.url);
  const approval = /^\/api\/wallet-capture\/([A-Za-z0-9_-]{1,128})\/([a-f0-9]{64})$/.exec(req.url);
  const redeem = req.url === '/api/wallet-capture/redeem';
  const status = /^\/api\/wallet-capture-status\/([A-Za-z0-9_-]{1,128})$/.exec(req.url);
  const report = req.url === '/api/wallet-capture-status';
  if (!match && !approval && !redeem && !status && !report) return send(404);
  if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return send(403);
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization');
  if (req.method === 'OPTIONS') return send(204);
  if (req.method !== 'POST') return send(405);
  const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
  if (!bearer) return send(401);
  try {
    if (report) return send(await session.reportCaptureStatus(bearer[1], req.headers['x-capture-model']) ? 204 : 403);
    if (status) {
      const health = await session.readCaptureStatus(bearer[1], status[1]);
      return health ? send(200, health) : send(403);
    }
    if (approval) return send(await session.approveCapture(bearer[1], approval[1], approval[2]) ? 204 : 403);
    const result = redeem ? await session.redeemCapture(bearer[1]) : await session(bearer[1], match[1]);
    return result ? send(200, result) : send(403);
  } catch (error) {
    return send(error.code === 6 ? 409 : error.code?.startsWith('auth/') ? 401 : 503);
  }
}).listen(Number(process.env.PORT || 8788));
