'use strict';

const { readFileSync } = require('node:fs');
const path = require('node:path');

const RAILWAY_PILOT_ORIGIN = 'https://mohafzaty-windows-production.up.railway.app';
const ASSETS = Object.freeze({
  'index.html': 'text/html; charset=utf-8',
  'connect-bell-view.js': 'text/javascript; charset=utf-8',
  'connect-ledger.js': 'text/javascript; charset=utf-8',
  'connect-qrcode.js': 'text/javascript; charset=utf-8',
  'wallet-shell.css': 'text/css; charset=utf-8',
  'sw.js': 'text/javascript; charset=utf-8',
  'manifest.webmanifest': 'application/manifest+json',
  'favicon.svg': 'image/svg+xml',
  'icon-192.png': 'image/png',
  'icon-512.png': 'image/png',
  'icon-maskable-512.png': 'image/png'
});

function createPilotWeb(root) {
  const files = new Map(Object.entries(ASSETS).map(([name, type]) => [
    '/app/' + name, { type, content: readFileSync(path.join(root, name)) }
  ]));
  files.set('/app/', files.get('/app/index.html'));
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const url = req.url.split('?', 1)[0];
    const file = files.get(url);
    if (!file && url !== '/' && url !== '/app') return false;
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    if (!file) {
      res.writeHead(302, { Location: '/app/' });
      res.end();
    } else {
      res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.content.length });
      res.end(req.method === 'GET' ? file.content : undefined);
    }
    return true;
  };
}

module.exports = { RAILWAY_PILOT_ORIGIN, createPilotWeb };
