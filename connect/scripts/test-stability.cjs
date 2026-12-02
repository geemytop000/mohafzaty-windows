'use strict';
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const site = path.resolve(__dirname, '../../site');
const native = path.resolve(__dirname, '../../android/app/src/main/assets/connect');
const contentTypes = {'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png'};

function command(args, env = process.env) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, args, {stdio:'inherit', env});
    proc.on('error', reject);
    proc.on('exit', code => code === 0 ? resolve() : reject(new Error('Test stopped with code ' + code)));
  });
}

async function test() {
  const server = createServer((req, res) => {
    const raw = new URL(req.url, 'http://localhost').pathname;
    const nativeAsset = /^\/native-setup\/(notification-access\.(?:html|js|css)|theme\.css)$/.exec(raw);
    if (nativeAsset) {
      res.setHeader('Content-Type', contentTypes[path.extname(nativeAsset[1])]);
      fs.createReadStream(path.join(native, nativeAsset[1])).pipe(res);
      return;
    }
    const route = raw === '/connect' ? '/connect.html' : raw.endsWith('/') ? raw + 'index.html' : raw;
    const file = path.resolve(site, '.' + route);
    if (!file.startsWith(site + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader('Content-Type', contentTypes[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  const fixtures = fs.readdirSync(path.join(__dirname,'../test')).filter(name => name.endsWith('.test.js'));
  await command(['--test', ...fixtures.map(name => path.join(__dirname,'../test',name))]);
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  try {
    await command([path.join(__dirname,'smoke-wallet.cjs')], {...process.env,WALLET_TEST_URL:'http://127.0.0.1:'+server.address().port});
  } finally { server.close(); }
}

test().catch(error => { console.error(error.message); process.exitCode = 1; });
