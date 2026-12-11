'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync(require.resolve('../../site/app/index.html'),'utf8');
const code=html.slice(html.indexOf('let walletQrRestore = null;'),html.indexOf('async function connectBoot'));
const status=html.slice(html.indexOf('function viewWalletQrStatusFallback'),html.indexOf('function paintCaptureStatus'));
const flush=()=>new Promise(setImmediate);
function setup(){
  let read, scans=0;const state={locked:true,tab:'connect',connect:{}};
  const ctx=vm.createContext({setTimeout,clearTimeout,state,cloudUser:{uid:'owner'},PROFILE:'main',
    performance:{now:()=>1000},document:{hidden:false,addEventListener(){}},window:{addEventListener(){}},esc:String,
    currentWalletQrOwner:(uid,profile)=>uid===ctx.cloudUser.uid&&profile===ctx.PROFILE&&!state.locked,
    getCurrentUser:()=>({role:'admin'}),walletQrMode:()=>true,captureStatusContext:()=>state.connect.source,
    walletQrSource:(uid,profile,create)=>{assert.equal(create,false);scans++;return new Promise((resolve,reject)=>{read={uid,profile,resolve,reject};});},
    connectAttach:source=>{state.connect.source=source;},render(){}});
  vm.runInContext(code+status,ctx);
  return {state,ctx,read:()=>read,count:()=>scans};
}
test('locked boot does not query; unlocking then entering reception restores only the verified read-only source',async()=>{
  const p=setup();p.ctx.ensureWalletQrReception();assert.equal(p.count(),0);
  p.state.locked=false;p.ctx.retryWalletQrReception();p.ctx.retryWalletQrReception();assert.equal(p.count(),1);
  assert.match(p.ctx.viewCaptureStatusCard(),/جارِ التحقق من ربط الموبايل/);
  p.read().resolve({verified:true});await flush();
  assert.equal(p.state.connect.source.verified,true);
  assert.match(p.ctx.viewCaptureStatusCard(),/اختبر الاتصال/);
});
test('offline lookup is not described as an unpaired phone, and explicit retry can recover', async()=>{
  const p=setup();p.state.locked=false;p.ctx.retryWalletQrReception();
  p.read().reject(Error('offline'));await flush();
  assert.match(p.ctx.viewCaptureStatusCard(),/مش معناه إن الموبايل اتفصل/);
  p.ctx.ensureWalletQrReception(true);assert.equal(p.count(),2);
  p.read().resolve(null);await flush();
  assert.match(p.ctx.viewCaptureStatusCard(),/نفس الحساب ونفس الدفتر/);
});
test('an account change during restoration cannot attach the prior owner to this ledger', async()=>{
  const p=setup();p.state.locked=false;p.ctx.retryWalletQrReception();p.ctx.cloudUser={uid:'anotherOwner'};
  p.read().resolve({verified:true});await flush();
  assert.equal(p.state.connect.source,undefined);
});
