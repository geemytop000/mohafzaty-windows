'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const get=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');
const html=get('site/app/index.html');
test('wallet QR requires the explicit release flag and safe owner/ledger identifiers',()=>{
  assert.equal((html.match(/<meta name="wallet-qr-only" content="on">/g)||[]).length,1);
  const toggles=html.slice(html.indexOf('function walletQrMode'),html.indexOf('async function walletQrSource'));
  const ctx=vm.createContext({document:{querySelector:()=>null}});
  vm.runInContext(toggles,ctx);
  assert.equal(ctx.walletQrMode(),false);
  assert.equal(ctx.walletQrOrgId('owner1','main'),'owner1~main');
  assert.equal(ctx.walletQrOrgId('owner1~other','main'),'');
  assert.equal(ctx.walletQrOrgId('owner1','../main'),'');
  assert.equal(ctx.walletQrOrgId('owner2','main'),'owner2~main');
});
function directPage(overrides = {}) {
  const challenge='5'.repeat(64), uid='wallet-origin', profile='main';
  let valid=true, now=100, cancelled=false, click, resolvePair;
  const handlers={}, timers=[];
  const location={hash:'#wallet-direct='+challenge,search:'',pathname:'/app/'};
  const link={hidden:true,removeAttribute(){delete this.href;},addEventListener(name,fn){click=fn;}};
  const status={dataset:{}}, cancel={focus(){}}, card={setAttribute(){}};
  const ov={style:{},classList:{add(){}},isConnected:true,querySelector(selector){return ({
    '[data-direct-status]':status,'[data-direct-link]':link,'[data-direct-cancel]':cancel,'.modal-card':card
  })[selector];},addEventListener(name,fn){handlers[name]=fn;},remove(){this.isConnected=false;cancelled=true;}};
  let opened=0;
  const ctx=vm.createContext({location,cloudUser:{uid},PROFILE:profile,history:{replaceState(){location.hash='';}},
    currentWalletQrOwner:(active,ledger)=>valid && active===uid && ledger===profile,
    dismissWalletTour(){},goTab:async()=>{},esc:String,currentTenant:()=>({name:'الدفتر الرئيسي'}),walletQrOrgId:()=>uid+'~'+profile,
    state:{connect:{source:{walletQr:true,noticeOrg:uid+'~'+profile}}},
    modalShell(markup){assert.match(markup,/>ربط الموبايل<\/a>/);opened++;return ov;},
    prepareWalletPairing:()=>new Promise(resolve=>{resolvePair=resolve;}),
    btoa:v=>Buffer.from(v).toString('base64'),encodeURIComponent,performance:{now:()=>now},
    setTimeout(fn,ms){timers.push({fn,ms});return timers.length;},clearTimeout(){},...overrides});
  vm.runInContext(html.slice(html.indexOf('let captureApprovalReady = false'),html.indexOf('function registerSW'))+'\ncaptureApprovalReady=true;',ctx);
  return {ctx,challenge,uid,link,status,cancel,handlers,timers,opened:()=>opened,cancelled:()=>cancelled,
    ownerChanged:()=>{valid=false;},advance:()=>{now=8000;},
    ready:()=>resolvePair({deadline:5000,payload:{v:2,org:uid+'~main',code:'7'.repeat(64),project:'wallet'}}),
    tap:(extras={})=>{let prevented=false;click({isTrusted:true,preventDefault(){prevented=true;},...extras});return prevented;}};
}
test('direct pairing has one explicit tap; it opens the app in that same click without revealing the code first',async()=>{
  const p=directPage(), running=p.ctx.openWalletDeepLink();
  assert.equal(p.link.hidden,true);assert.equal(p.link.href,undefined);
  p.ctx.location.hash='#wallet-direct='+p.challenge;
  await p.ctx.openWalletDeepLink();
  assert.equal(p.opened(),1);
  p.ready();await new Promise(setImmediate);
  assert.equal(p.link.hidden,false);
  assert.equal(p.link.href,'#'); // no code or automatic launch before explicit approval
  assert.equal(p.tap({isTrusted:false}),true);
  assert.equal(p.link.href,'#');
  assert.equal(p.tap(),false);
  const intent=p.link.href, index=intent.lastIndexOf('#Intent;');
  const destination=new URL(intent.slice(0,index).replace(/^intent:/,'https:'));
  assert.equal(destination.origin,'https://mohafzatypro.com');
  assert.equal(destination.pathname,'/capture-link/');
  assert.equal(destination.search,'');
  const data=JSON.parse(Buffer.from(destination.hash.slice(1),'base64url').toString());
  assert.equal(data.challenge,p.challenge);
  const fallback=encodeURIComponent(destination.origin+destination.pathname);
  assert.equal(intent.slice(index),'#Intent;scheme=https;package=com.mohafzatypro.app;S.browser_fallback_url='+fallback+';end');
  assert.equal(p.tap(),true);
  p.timers.find(t=>t.ms===0).fn();await running;
  assert.equal(p.cancelled(),true);
  assert.doesNotMatch(html,/افتح التطبيق وكمل الربط/);
});
test('cancelling, changing accounts, or allowing the approval to expire never hands a code to Android',async()=>{
  const cancelled=directPage(), one=cancelled.ctx.openWalletDeepLink();
  cancelled.cancel.onclick();
  cancelled.ready();await one;await new Promise(setImmediate);
  assert.equal(cancelled.link.href,undefined);
  assert.equal(cancelled.link.hidden,true);

  const switched=directPage(), two=switched.ctx.openWalletDeepLink();
  switched.ready();await new Promise(setImmediate);
  switched.ownerChanged();
  assert.equal(switched.tap(),true);
  await two;assert.equal(switched.link.href,undefined);

  const expired=directPage(), three=expired.ctx.openWalletDeepLink();
  expired.ready();await new Promise(setImmediate);
  expired.advance();
  assert.equal(expired.tap(),true);
  assert.equal(expired.link.href,undefined);
  assert.equal(expired.link.hidden,true);
  expired.cancel.onclick();await three;
});
test('native callback is constrained to the official App Link and the sealed locally started verifier',()=>{
  const java=get('android/app/src/main/java/com/mohafzatypro/app/NotificationAccessActivity.java');
  const pending=get('android/app/src/main/java/com/mohafzatypro/app/WalletDirectPairing.java');
  const manifest=get('android/app/src/main/AndroidManifest.xml');
  assert.match(java,/WalletDirectPairing.take\(this, env.optString\("challenge"\)\)/);
  assert.match(java,/pairWithReason\(this,contents\[0\],contents\[1\],contents\[2\],proof\)/);
  assert.match(java,/finishWalletDirect\(getIntent\(\)\)/);
  assert.match(pending,/SecretBox.seal/);
  assert.match(manifest,/android:host="mohafzatypro.com" android:path="\/capture-link\/"/);
  assert.doesNotMatch(java,/@JavascriptInterface public boolean saveDevice|@JavascriptInterface public boolean pair\(/);
});

test('pairing panel keeps QR scoped to the current ledger and does not print the raw code',()=>{
  const source={walletQr:true,noticeOrg:'owner~main'};
  const ctx=vm.createContext({cloudUser:{uid:'owner'},getCurrentUser:()=>({role:'admin'}),
    state:{connect:{source}},devicePairing:{walletUid:'owner',source,qr:'<svg id="sentinel"/>',code:'raw-code'},
    walletQrMode:()=>true,esc:String});
  vm.runInContext(html.slice(html.indexOf('function viewDevicePairing'),html.indexOf('var CAPTURE_SETUP_LINK')),ctx);
  const matched=ctx.viewDevicePairing();
  assert.match(matched,/مسح كود الربط/);
  assert.match(matched,/id="sentinel"/);
  assert.match(matched,/صالح ٨ دقائق ولمرة واحدة/);
  assert.doesNotMatch(matched,/raw-code/);
  ctx.state.connect.source={noticeOrg:'owner~second'};
  assert.doesNotMatch(ctx.viewDevicePairing(),/id="sentinel"/);
  assert.match(ctx.viewDevicePairing(),/اعرض رمز الربط/);
});

test('navigation still brings the section into view without the browser default viewport-sized focus ring',()=>{
  const sheet=get('site/app/wallet-shell.css');
  assert.match(sheet,/#wallet-section-start:focus, #wallet-inbox-start:focus \{ outline: none; \}/);
  assert.match(sheet,/\.wallet-section-revealed::before/);
  assert.match(sheet,/:is\(button,a,input,select,textarea\):focus-visible/);
  const fn=html.slice(html.indexOf('function revealWalletSection'),html.indexOf('async function goTab'));
  const seen=[];
  const target={focus:o=>seen.push(o.preventScroll),scrollIntoView:o=>seen.push(o.block),classList:{add:()=>seen.push('marker'),remove:()=>seen.push('removed')}};
  const ctx=vm.createContext({window:{requestAnimationFrame:f=>f(),matchMedia:()=>({matches:true}),setTimeout:f=>f()},
    state:{tab:'connect'},walletTourDialog:null,$:()=>target});
  vm.runInContext(fn,ctx);
  ctx.revealWalletSection('connect');
  assert.deepEqual(seen,[true,'marker','start','removed']);
});
