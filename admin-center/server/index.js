'use strict';
// Local dev only: mock data and a throwaway test verifier. Binds to localhost.
const http = require('http');
const crypto = require('crypto');
const { createApp } = require('./app');
const { TestVerifier } = require('./auth');
const { MockStore } = require('./store');
const verifier = new TestVerifier(crypto.randomBytes(32).toString('hex'));
const handler = createApp({ verifier, store: new MockStore() });
http.createServer(handler).listen(8787, '127.0.0.1', () => {
  const tok = verifier.sign({ uid: 'dev-owner', claims: { platformAdmin: true }, auth_time: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 });
  console.log('Admin Center (mock data) on http://127.0.0.1:8787  | dev token printed for local testing only:');
  console.log(tok);
});
