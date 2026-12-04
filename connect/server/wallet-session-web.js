'use strict';

const { readFileSync } = require('node:fs');
const path = require('node:path');

const RAILWAY_PILOT_ORIGIN = 'https://mohafzaty-windows-production.up.railway.app';
// Only the exact signed, synthetic Android build delivered for this pilot is trusted.
const PILOT_ANDROID_ASSOCIATION = [{
  relation: ['delegate_permission/common.handle_all_urls'],
  target: {
    namespace: 'android_app',
    package_name: 'com.mohafzatypro.app.pilot.preview',
    sha256_cert_fingerprints: ['97:C6:91:21:C4:E9:80:F9:E1:01:58:84:10:8C:E6:FB:ED:CF:16:45:AF:1B:2D:C8:B6:D5:E3:5E:9D:51:11:AA']
  }
}, {
  relation: ['delegate_permission/common.handle_all_urls'],
  target: {
    namespace: 'android_app',
    package_name: 'com.mohafzatypro.app.pilot.v2.preview',
    sha256_cert_fingerprints: ['D8:DB:48:3C:31:60:E4:5A:67:5F:70:67:B9:E4:74:4E:02:F9:4A:18:6B:2B:CB:86:11:B1:43:FD:AB:F7:AA:31']
  }
}, {
  relation: ['delegate_permission/common.handle_all_urls'],
  target: {
    namespace: 'android_app',
    package_name: 'com.mohafzatypro.app.pilot.v3.preview',
    sha256_cert_fingerprints: ['19:0A:A8:62:03:9A:E7:10:76:E5:3E:19:42:55:AC:89:6C:04:A3:31:7A:FA:3E:00:0D:C4:31:EC:17:EF:9D:84']
  }
}, {
  relation: ['delegate_permission/common.handle_all_urls'],
  target: {
    namespace: 'android_app',
    package_name: 'com.mohafzatypro.app.pilot.v4.preview',
    sha256_cert_fingerprints: ['1D:5D:C7:2C:DF:D1:8B:44:91:A7:0D:19:84:1E:14:F8:89:48:7F:EF:1A:25:60:A8:B3:11:73:20:08:0D:2F:A5']
  }
}, {
  relation: ['delegate_permission/common.handle_all_urls'],
  target: {
    namespace: 'android_app',
    package_name: 'com.mohafzatypro.app.pilot.v5.preview',
    sha256_cert_fingerprints: ['51:9D:18:1D:F9:9C:EE:D4:3A:43:30:13:6A:F2:C1:3F:FB:36:8C:64:66:F3:8F:94:8A:1F:2E:80:00:68:A9:48']
  }
}];
const ASSETS = Object.freeze({
  'wallet-signin.js': 'text/javascript; charset=utf-8',
  'demo.html': 'text/html; charset=utf-8',
  'index.html': 'text/html; charset=utf-8',
  'wallet-provider-brands.js': 'text/javascript; charset=utf-8',
  'connect-bell-view.js': 'text/javascript; charset=utf-8',
  'connect-ledger.js': 'text/javascript; charset=utf-8',
  'wallet-reconcile.js': 'text/javascript; charset=utf-8',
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
  files.set('/.well-known/assetlinks.json', {type: 'application/json', content: Buffer.from(JSON.stringify(PILOT_ANDROID_ASSOCIATION))});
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
