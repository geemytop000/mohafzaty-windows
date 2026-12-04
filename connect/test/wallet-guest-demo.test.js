'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const html = fs.readFileSync(require.resolve('../../site/app/demo.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

test('guest demo is standalone and links back to the main app', () => {
  assert.match(html, /lang="ar" dir="rtl"/);
  assert.match(html, /تجربة كضيف/);
  assert.match(html, /href="\.\/">افتح حسابك/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link|(?:https?:)?\/\/|\b(?:fetch|XMLHttpRequest|localStorage|sessionStorage|indexedDB|serviceWorker|firebase)\b/);
});

test('guest receipt can increase only its linked mock balance and exactly once', () => {
  const nodes = new Map();
  const events = new Map();
  const document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {
        classList:{toggle(){}},
        addEventListener(_, callback) { events.set(id,callback); }
      });
      return nodes.get(id);
    }
  };
  vm.runInNewContext(script,{document});
  const balance = () => nodes.get('main-balance').textContent;
  assert.equal(balance(),'١٬٢٠٠٫٠٠');
  events.get('confirm')();
  assert.equal(balance(),'١٬٤٥٠٫٠٠');
  assert.equal(nodes.get('confirm').disabled,true);
  events.get('confirm')();
  assert.equal(balance(),'١٬٤٥٠٫٠٠');
  events.get('reset')();
  assert.equal(balance(),'١٬٢٠٠٫٠٠');
  assert.equal(nodes.get('confirm').disabled,false);
});
