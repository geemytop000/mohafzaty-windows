'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const get=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');
const html=get('site/app/index.html');
test('wallet QR feature flag stays off in release source until the tested Rules and APK are available',()=>{
  assert.doesNotMatch(html,/<meta name="wallet-qr-only" content="on">/);
  const toggles=html.slice(html.indexOf('function walletQrMode'),html.indexOf('async function walletQrSource'));
  const ctx=vm.createContext({document:{querySelector:()=>null}});
  vm.runInContext(toggles,ctx);
  assert.equal(ctx.walletQrMode(),false);
  assert.equal(ctx.walletQrOrgId('owner1','main'),'owner1~main');
  assert.equal(ctx.walletQrOrgId('owner1~other','main'),'');
  assert.equal(ctx.walletQrOrgId('owner1','../main'),'');
  assert.equal(ctx.walletQrOrgId('owner2','main'),'owner2~main');
});
test('Android-started link only issues after explicit approval for the still-signed-in ledger',async()=>{
  const challenge='5'.repeat(64), uid='wallet-origin';
  let valid=true, approve=false;
  const requests=[];
  const location={hash:'#wallet-direct='+challenge,search:'',pathname:'/app/'};
  const ctx=vm.createContext({location,cloudUser:{uid},PROFILE:'main',history:{replaceState(){location.hash='';}},
    currentWalletQrOwner:(active,profile)=>valid && active===uid && profile==='main',
    dismissWalletTour(){},askConfirm:()=>Promise.resolve(approve),goTab:async()=>{},issueWalletQr:code=>requests.push(code)});
  vm.runInContext(html.slice(html.indexOf('let captureApprovalReady = false'),html.indexOf('function registerSW'))+'\ncaptureApprovalReady=true;',ctx);
  await ctx.openWalletDeepLink();
  assert.deepEqual(requests,[]);
  approve=true;
  location.hash='#wallet-direct='+challenge;
  await Promise.all([ctx.openWalletDeepLink(),ctx.openWalletDeepLink()]);
  assert.deepEqual(requests,[challenge]);
  valid=false;
  location.hash='#wallet-direct='+challenge;
  await ctx.openWalletDeepLink();
  assert.deepEqual(requests,[challenge]);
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
