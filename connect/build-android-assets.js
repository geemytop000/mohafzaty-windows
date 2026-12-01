'use strict';
// Bundles the SAME parser sources into one script for the Android share screen.
// One engine, one behaviour: the phone parses with the code the tests cover, not a second copy.
const fs = require('fs'); const path = require('path');
const SRC = ['sha256', 'digits', 'redact', 'extract', 'rules', 'parse'];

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
out.push('window.WalletParse={parse:function(text,opts){opts=opts||{};return P.parseMessage(text,DEVICE_PACK,' +
  '{receivedAt:opts.receivedAt||new Date().toISOString(),orgSalt:opts.orgSalt||"",sender:opts.sender||null});},version:1};');
out.push('})();');

const dir = path.join(__dirname, '../android/app/src/main/assets/connect');
fs.mkdirSync(dir, { recursive: true });
const target = path.join(dir, 'parse-bundle.js');
fs.writeFileSync(target, out.join('\n'));
console.log('wrote', target, fs.statSync(target).size, 'bytes');
