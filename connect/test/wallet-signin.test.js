'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const signin = require('../../site/app/wallet-signin.js');

function form(phoneEnabled = true) {
  const node = () => ({
    value:'', hidden:true, disabled:false, style:{}, attributes:{},
    setAttribute(k,v) { this.attributes[k]=v; },
    focus() { assert.equal(this.disabled,false); this.focused=true; }
  });
  const nodes = Object.fromEntries(['google','phone','panel','number','send','captcha','verify','code','confirm','status'].map(key => [key,node()]));
  const root = {...node(), isConnected:true, querySelector(selector) {
    return nodes[/^\[data-ws="(.*)"\]$/.exec(selector)?.[1]];
  }};
  const events = [];
  let clock=1000, sends=0, sendReply, failure;
  const googleCredential = {user:{uid:'mock-google'},additionalUserInfo:{isNewUser:true}};
  const phoneCredential = {user:{uid:'mock-phone'},additionalUserInfo:{isNewUser:false}};
  const auth = {
    async signInWithPopup(provider) {
      assert.equal(provider instanceof firebase.auth.GoogleAuthProvider,true);
      events.push('popup');
      if (failure) throw failure;
      return googleCredential;
    },
    async signInWithPhoneNumber(phone, verifier) {
      assert.equal(verifier instanceof firebase.auth.RecaptchaVerifier,true);
      assert.equal(verifier.cleared,false);
      sends++;
      events.push(['send',phone]);
      if (sendReply) return await sendReply;
      return { async confirm(pin) {
        events.push(['confirm',pin]);
        if (failure) throw failure;
        return phoneCredential;
      }};
    }
  };
  const firebase = {auth:{
    GoogleAuthProvider:class {},
    RecaptchaVerifier:class {
      constructor(target, options) {
        assert.equal(target,nodes.captcha);
        assert.deepEqual(options,{size:'invisible'});
        this.cleared=false;
        events.push('captcha');
      }
      clear() { this.cleared=true; events.push('clear'); }
    }
  }};
  const dispose = signin.mount(root,{auth,firebase, now:()=>clock,phoneEnabled,
    setBusy: value=>events.push(['busy',value]),
    async runCredential(method,start) {
      events.push(['start',method]);
      const credential=await start();
      events.push(['done',credential]);
      return credential;
    }
  });
  return {root,nodes,events,dispose,sends:()=>sends,advance:ms=>{clock+=ms;},error:code=>{failure=code?{code,message:'raw-secret'}:null;},waitSend:promise=>{sendReply=promise;}};
}

test('phone numbers accept Egyptian and international forms without guessing invalid inputs', () => {
  assert.equal(signin.phoneNumber('٠١٠١٢٣٤٥٦٧٨'),'+201012345678');
  assert.equal(signin.phoneNumber('+٢٠ ١٠ ١٢٣٤ ٥٦٧٨'),'+201012345678');
  assert.equal(signin.phoneNumber('+44 (7700) 900-123'),'+447700900123');
  for (const bad of ['11223','010123456','01012345678x','++201012345678','+01234567890']) assert.equal(signin.phoneNumber(bad),'');
});

test('Google executes official popup via registration barrier and handles account collisions without linking',async()=>{
  const {nodes,events,error}=form();
  await nodes.google.onclick();
  assert.deepEqual(events.map(x=> typeof x === 'string' ? x : x[0]), ['busy','start','popup','done','busy']);
  error('auth/account-exists-with-different-credential');
  await nodes.google.onclick();
  assert.match(nodes.status.textContent,/الطريقة اللي استخدمتها أول مرة/);
  assert.doesNotMatch(nodes.status.textContent,/secret|auth\//);
  assert.equal(nodes.google.disabled,false);
});

test('SMS uses captcha, never issues a duplicate in cooldown, and only confirmation signs in',async()=>{
  const f=form(),{nodes,events}=f;
  nodes.phone.onclick();
  assert.equal(nodes.panel.hidden,false);
  nodes.number.value='01200000010';
  await nodes.send.onclick();
  assert.equal(nodes.verify.hidden,false);
  assert.equal(nodes.code.focused,true);
  assert.match(nodes.status.textContent,/الكود اتبعت/);
  assert.ok(!events.some(x=>x[0]==='start'));
  assert.ok(events.includes('captcha') && events.includes('clear'));
  await nodes.send.onclick();
  assert.equal(f.sends(),1);
  assert.match(nodes.status.textContent,/استنى 60 ثانية/);
  nodes.code.value='١٢٣٤٥٦';
  await nodes.confirm.onclick();
  assert.ok(events.some(x=>x[0]==='start' && x[1]==='phone'));
  assert.ok(events.some(x=>x[0]==='confirm' && x[1]==='123456'));
  assert.equal(nodes.code.value,'');
  assert.equal(nodes.verify.hidden,true);
});

test('wrong code can be retried; expiration, number changes, and cleanup drop old challenge',async()=>{
  const f=form(),{nodes}=f;
  nodes.phone.onclick();
  nodes.number.value='01200000010';
  await nodes.send.onclick();
  f.error('auth/invalid-verification-code');
  nodes.code.value='123456';
  await nodes.confirm.onclick();
  assert.match(nodes.status.textContent,/الكود مش صحيح/);
  assert.equal(nodes.code.value,'');
  assert.equal(nodes.verify.hidden,false);
  f.error('auth/code-expired');
  nodes.code.value='123456';
  await nodes.confirm.onclick();
  assert.equal(nodes.verify.hidden,true);
  f.advance(60001);
  f.error(null);
  await nodes.send.onclick();
  assert.equal(f.sends(),2);
  nodes.number.value='01200000011';
  nodes.number.oninput();
  assert.equal(nodes.verify.hidden,true);
  nodes.code.value='123456';
  await nodes.confirm.onclick();
  assert.match(nodes.status.textContent,/اطلب كود للرقم ده الأول/);
  f.dispose();
  assert.equal(nodes.number.value,'');
  assert.equal(nodes.code.value,'');
  assert.equal(nodes.google.onclick,null);
});

test('late SMS completion after form replacement cannot restore the challenge',async()=>{
  const f=form(),{nodes}=f;
  let settle;
  f.waitSend(new Promise(resolve=>{settle=resolve;}));
  nodes.number.value='01200000010';
  const pending=nodes.send.onclick();
  f.dispose();
  settle({confirm(){ throw Error('stale challenge'); }});
  await pending;
  assert.equal(nodes.verify.hidden,true);
  assert.equal(nodes.number.value,'');
  assert.equal(nodes.code.value,'');
  assert.deepEqual(f.events.filter(x=>x==='clear'),['clear']);
});

test('pilot-disabled phone method cannot request SMS and stays disabled after Google is clicked', async () => {
  const f = form(false);
  assert.match(signin.markup({phoneEnabled:false}), /الدخول برقم الموبايل لسه مش مفعّل/);
  f.nodes.number.value = '01000000001';
  await f.nodes.send.onclick();
  await f.nodes.confirm.onclick();
  assert.equal(f.sends(),0);
  await f.nodes.google.onclick();
  assert.equal(f.nodes.phone.disabled,true);
  assert.equal(f.nodes.google.disabled,false);
});
