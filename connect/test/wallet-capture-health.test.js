'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createWalletSession } = require('../server/wallet-session');

test('pilot status accepts only a bound capture token; exposes only model and time to the scoped Wallet', async () => {
  const scope = {walletUid:'alice', ledgerId:'main', orgId:'shop'};
  const link = {orgId:'shop', connectUid:'owner', role:'owner'};
  const challenge = 'a'.repeat(64);
  let member = {role:'owner'};
  let grant = {...scope, used:true};
  let device = {...scope, captureOrg:'shop', uid:'wallet-capture-' + challenge, walletCapture:true};
  let status, writes = 0;
  const make = pilotScope => createWalletSession({
    pilotScope,
    walletAuth:{verifyIdToken:async (token, revoked) => {
      assert.equal(revoked, true);
      return {uid:token};
    }},
    connectAuth:{verifyIdToken:async () => device},
    db:{
      doc(path) {
        if (path === 'orgs/shop') return {collection: () => ({doc: () => null})};
        if (path === 'walletPairingScopes/alice/ledgers/main') return {get:async () => ({data:() => link})};
        if (path === 'walletCaptureGrants/' + challenge) return {get:async () => ({data:() => grant})};
        assert.equal(path, 'walletPairingScopes/alice/ledgers/main/captureStatus/latest');
        return {get:async () => ({data:() => status})};
      },
      getAll: async () => [{data:() => ({flags:{connect:true}})}, {data:() => member}],
      runTransaction: async cb => cb({get:ref => ref.get(),set(ref,value) {
        writes++;
        status = {...value, at:{toMillis:() => value.at.getTime()}};
      }})
    }
  });
  const service = make(scope);
  const initial = await service.readCaptureStatus('alice','main');
  assert.deepEqual(Object.keys(initial), ['serverNow']);
  assert.equal(await service.readCaptureStatus('bob','main'), null);
  assert.equal(await service.readCaptureStatus('alice','other'), null);
  assert.equal(await make(null).reportCaptureStatus('capture','example'), false);

  device.walletInbox = true;
  assert.equal(await service.reportCaptureStatus('capture','example'), false);
  delete device.walletInbox;
  device.ledgerId = 'other';
  assert.equal(await service.reportCaptureStatus('capture','example'), false);
  device.ledgerId = 'main';
  grant.used = false;
  assert.equal(await service.reportCaptureStatus('capture','example'), false);
  grant.used = true;
  assert.equal(writes, 0);
  assert.equal(await service.reportCaptureStatus('capture','<Pixel  8>'), true);
  const read = await service.readCaptureStatus('alice','main');
  assert.equal(read.label, 'Pixel 8');
  assert.ok(read.lastContact > 0 && read.lastContact <= read.serverNow);
  assert.deepEqual(Object.keys(read).sort(), ['label','lastContact','serverNow']);
  assert.equal(await service.reportCaptureStatus('capture','new label'), true);
  assert.equal(writes, 1);
  member = {role:'owner', revoked:true};
  assert.equal(await service.reportCaptureStatus('capture','example'), false);
  assert.equal(await service.readCaptureStatus('alice','main'), null);
});

test('capture panel separates stale contact and server receipt, and suppresses cached/foreign/signed-out info', async () => {
  const html = fs.readFileSync(require.resolve('../../site/app/index.html'), 'utf8');
  const code = html.slice(html.indexOf('// The phone\'s last contact'), html.indexOf('function viewConnectLink()'));
  const now = Date.parse('2026-12-04T13:00:00Z');
  const el = {};
  let method, url, hits = 0, respond;
  const receipt = (createdAt,direction='in',amountMinor=50,expiresAt=now+1000) => ({createdAt, expiresAt, summary:{direction,amountMinor}});
  const env = {
    $: id => id === 'capture-health-details' ? el : id === 'pilot-banner',
    state:{connect:{source:{noticeOrg:'shop'},noticeScope:'alice/main/shop',walletInbox:true,feed:'ready',items:[receipt(now-60000),receipt(now-20000,'none'),receipt(now-1000,'in',0),receipt(now-5000,'in',50,now-1)]}},
    cloudUser:{uid:'alice'}, fbAuth:{currentUser:{uid:'alice',getIdToken:async ()=>'wallet-token'}}, PROFILE:'main',
    document:{addEventListener(){}}, setInterval(){}, getCurrentUser:()=>({role:'admin'}),
    makeConnectNoticeScope:(...args)=>args.join('/'), performance:{now:()=>1000}, Date:class extends Date { static now() { return now; } },
    esc:s => String(s).replace(/</g,'&lt;').replace(/>/g,'&gt;'),
    fetch:async (u,options) => {
      [url,method]=[u,options.method]; hits++;
      assert.equal(options.headers.Authorization,'Bearer wallet-token');
      return {ok:true,json:async()=> respond ? respond() : ({serverNow:now,lastContact:now-120*60000,label:'<Pixel>'})};
    }
  };
  vm.createContext(env);
  vm.runInContext(code,env);
  assert.match(env.viewCaptureStatusCard(), /حالة موبايل الاستقبال/);
  await env.refreshCaptureStatus();
  assert.equal(method,'POST');
  assert.equal(url,'/api/wallet-capture-status/main');
  assert.match(el.innerHTML, /مفيش اتصال حديث/);
  assert.match(el.innerHTML, /&lt;Pixel&gt;/);
  assert.match(el.innerHTML, /آخر عملية وصلت للوارد/);
  assert.equal(env.latestCaptureOperation(env.state.connect.items, now),now-60000);
  env.state.connect.feed='offline';
  env.paintCaptureStatus();
  assert.match(el.innerHTML, /الوارد مش متاح للتحقق/);
  await env.refreshCaptureStatus();
  assert.equal(hits,1);
  env.PROFILE='other';
  env.state.connect.noticeScope='alice/other/shop';
  env.paintCaptureStatus();
  assert.doesNotMatch(el.innerHTML,/Pixel/);
  respond=()=>({serverNow:now,lastContact:now-60000,label:'Samsung'});
  await env.refreshCaptureStatus();
  assert.match(el.innerHTML,/الموبايل اتصل مؤخرًا/);
  env.state.locked=true;
  assert.equal(env.viewCaptureStatusCard(),'');
  env.state.locked=false;
  env.cloudUser=null;
  assert.equal(env.viewCaptureStatusCard(),'');
});

test('explicit navigation reveals the inbox heading and highlights the active section, not during tour steps', async () => {
  const html = fs.readFileSync(require.resolve('../../site/app/index.html'),'utf8');
  const code = html.slice(html.indexOf('function revealWalletSection('),html.indexOf('async function handleClick('));
  const calls = [], frames = [];
  const el = id => ({focus:opts=>calls.push([id,'focus',opts.preventScroll]),
    classList:{add:style=>calls.push([id,style]),remove(){}},
    scrollIntoView:opts=>calls.push([id,opts.behavior])});
  const state = {tab:'home'};
  const env = {state,window:{requestAnimationFrame:fn=>frames.push(fn),matchMedia:()=>({matches:true}),setTimeout(){}},
    walletTourDialog:null,$:el, getCurrentUser:()=>({role:'admin'}),requireAuth:async()=>false,render(){},toast(){}};
  vm.createContext(env);
  vm.runInContext(code,env);
  assert.equal(await env.goTab('bell'),true);
  frames.shift()();
  assert.deepEqual(calls,[['wallet-inbox-start','focus',true],['wallet-inbox-start','wallet-section-revealed'],['wallet-inbox-start','instant']]);
  await env.goTab('ops');
  await env.goTab('connect');
  frames.shift()(); // queued ops navigation no longer matches the active section
  frames.shift()();
  assert.deepEqual(calls.at(-1),['wallet-section-start','instant']);
  assert.equal(await env.goTab('set'),false);
  assert.equal(state.tab,'connect');
  await env.goTab('home',undefined,false);
  assert.equal(frames.length,0);
});
