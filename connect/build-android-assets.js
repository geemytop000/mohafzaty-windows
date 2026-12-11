'use strict';
// Bundles the SAME parser sources into one script for the Android share screen.
// One engine, one behaviour: the phone parses with the code the tests cover, not a second copy.
const fs = require('fs'); const path = require('path');
const SRC = ['sha256', 'digits', 'redact', 'extract', 'rules', 'key', 'parse'];

const pack = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules/synthetic-test-pack.json'), 'utf8'));
delete pack._note;

const out = [];
out.push('(function(){');
out.push('var __m={},__c={};');
out.push('function req(id){if(__c[id])return __c[id].exports;var m={exports:{}};__c[id]=m;__m[id](m,m.exports,req);return m.exports;}');
for (const name of SRC) {
  const code = fs.readFileSync(path.join(__dirname, 'src', name + '.js'), 'utf8')
    .replace(/^'use strict';\n/, '')
    .replace(/require\('\.\/([a-zA-Z0-9_-]+)'\)/g, "req('$1')")
    .replace(/require\('crypto'\)/g, "req('crypto-shim')");
  out.push('__m[' + JSON.stringify(name) + ']=function(module,exports,require){\n' + code + '\n};');
}
out.push('__m["crypto-shim"]=function(module,exports,require){var s=req("sha256");' +
  'function stream(fn){var parts=[];return{update:function(d){parts.push(String(d));return this;},digest:function(){return fn(parts.join(""));}};}' +
  'module.exports={createHmac:function(alg,key){return stream(function(msg){return s.hmacHex(String(key),msg);});},' +
  'createHash:function(){return stream(function(msg){return s.hashHex(msg);});}};};');
out.push('var P=req("parse");');
// The phone ships the same rule pack the tests cover, so a template match behaves identically on device.
// A message no template covers falls through to the tolerance path, which is capped below the high band.
// A signed pack download (see src/pack.js) replaces this later.
out.push('var DEVICE_PACK=' + JSON.stringify(pack) + ';');
out.push('var KEY=req("key");');
out.push('window.WalletParse={parse:function(text,opts){opts=opts||{};return P.parseMessage(text,DEVICE_PACK,' +
  '{receivedAt:opts.receivedAt||new Date().toISOString(),orgSalt:opts.orgSalt||"",sender:opts.sender||null});},' +
  'key:function(summary,orgSalt){return KEY.summaryKey(summary,orgSalt||"");},version:2};');
out.push('})();');

const dir = path.join(__dirname, '../android/app/src/main/assets/connect');
fs.mkdirSync(dir, { recursive: true });
const target = path.join(dir, 'parse-bundle.js');
fs.writeFileSync(target, out.join('\n'));
console.log('wrote', target, fs.statSync(target).size, 'bytes');

// The Android pages use the same theme file as the web app, byte-identical, so the two cannot drift.
const theme = fs.readFileSync(path.join(__dirname, 'ui/theme.css'), 'utf8');
const themeTarget = path.join(dir, 'theme.css');
fs.writeFileSync(themeTarget, theme);
console.log('wrote', themeTarget, fs.statSync(themeTarget).size, 'bytes');

// The verified sender allowlist for the SMS path ships as an asset, the same file the tests read.
const senders = fs.readFileSync(path.join(__dirname, 'rules/trusted-senders.json'), 'utf8');
const sendersTarget = path.join(dir, 'trusted-senders.json');
fs.writeFileSync(sendersTarget, senders);
console.log('wrote', sendersTarget, fs.statSync(sendersTarget).size, 'bytes');

// The Firebase client config ships as an asset too, so the phone reads the same single source. It is
// generated from the environment (FIREBASE_* variables, or a local untracked config file) instead of
// being committed: the key is a client identifier, but the repository is not where it belongs.
const { load: loadFirebaseClientConfig, configured: firebaseConfigured } = require('./src/firebaseConfig');
const fbConfig = loadFirebaseClientConfig();
if (!firebaseConfigured(fbConfig)) {
  console.error('firebase client config is not configured: set FIREBASE_PROJECT_ID, FIREBASE_API_KEY and FIREBASE_APP_ID');
  process.exit(1);
}
const fbTarget = path.join(dir, 'firebase-config.json');
fs.writeFileSync(fbTarget, JSON.stringify(fbConfig, null, 2));
console.log('wrote', fbTarget, fs.statSync(fbTarget).size, 'bytes');
