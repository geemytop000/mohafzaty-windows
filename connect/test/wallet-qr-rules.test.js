'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
if(!process.env.FIRESTORE_EMULATOR_HOST || process.env.WALLET_QR_RULES_TEST!=='1'){
  test('Wallet QR rules use their own emulator suite',()=>assert.ok(true)); return;
}
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {getDoc,setDoc,doc,updateDoc,getDocs,collection,writeBatch,serverTimestamp,Timestamp}=require('firebase/firestore');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const project='demo-wallet-qr';
const uid='wallet-user', org=uid+'~main', anotherLedger=uid+'~branch';
const p=(db,org,s='')=>doc(db,'qrWalletOrgs/'+org+s);
const id=(proof)=>createHash('sha256').update(proof).digest('hex');
const deviceClaims={email:'dev-1234567890abcdef@devices.mohafzaty.app',firebase:{sign_in_provider:'password'}};
let env;
const user=(id)=>env.authenticatedContext(id,{email:id+'@example.test',firebase:{sign_in_provider:'google.com'}}).firestore();
const phone=(id)=>env.authenticatedContext(id,deviceClaims).firestore();
const create=(db,uid,profile='main')=>setDoc(p(db,uid+'~'+profile),{ownerUid:uid,ledgerId:profile,flags:{connect:true},retentionDays:30});
const mint=(db,org,code,expiry=120000,deviceChallenge=null)=>setDoc(p(db,org,'/pairings/'+id(code)),{
  createdBy:uid,createdAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+expiry),usedBy:null,...(deviceChallenge?{deviceChallenge}:{})
});
function redeem(db,org,device,code,proof=code,role='device',deviceProof=null){
  const b=writeBatch(db), hash=id(code);
  b.update(p(db,org,'/pairings/'+hash),{usedBy:device,proof,...(deviceProof?{deviceProof}:{})});
  b.set(p(db,org,'/members/'+device),{role,label:'Android test',pairingId:hash,joinedAt:serverTimestamp()});
  return b.commit();
}
test.before(async()=>{
  env=await initializeTestEnvironment({projectId:project,firestore:{
    rules:fs.readFileSync(path.join(__dirname,'../firebase/wallet-qr/firestore.rules'),'utf8')
  }});
});
test.after(()=>env?.cleanup());
test('each Wallet user can set up only their own ledger, no seed or reception login',async()=>{
  await env.clearFirestore();
  const owner=user(uid), outsider=user('outsider'), dev=phone('phone');
  await assertSucceeds(create(owner,uid));
  await assertSucceeds(create(owner,uid,'branch'));
  await assertFails(create(outsider,uid));
  await assertFails(create(dev,'phone'));
  await assertFails(setDoc(p(outsider,org,'/members/outsider'),{role:'owner'}));
  await assertSucceeds(getDoc(p(owner,org)));
  await assertFails(getDoc(p(outsider,org)));
  await assertFails(getDoc(p(dev,org)));
  await assertFails(updateDoc(p(owner,org),{'flags.connect':false}));
});
test('QR is one use and requires the actual secret and a valid isolated device identity',async()=>{
  await env.clearFirestore();
  const owner=user(uid), d=phone('phone'), x=phone('alternate'), code='a'.repeat(64), expired='b'.repeat(64);
  await assertSucceeds(create(owner,uid)); await assertSucceeds(create(owner,uid,'branch'));
  await assertSucceeds(mint(owner,org,code));
  await assertFails(mint(owner,org,expired,-1));
  await assertFails(mint(user('outsider'),org,'c'.repeat(64)));
  await assertFails(getDoc(p(d,org,'/pairings/'+id(code))));
  await assertFails(redeem(x,org,'alternate',code,id(code)));
  await assertFails(redeem(user('outsider'),org,'outsider',code));
  await assertFails(redeem(x,anotherLedger,'alternate',code));
  await assertFails(redeem(x,org,'alternate',code,code,'owner'));
  const both=await Promise.allSettled([redeem(d,org,'phone',code),redeem(x,org,'alternate',code)]);
  assert.equal(both.filter(x=>x.status==='fulfilled').length,1);
  const winner=both[0].status==='fulfilled'?'phone':'alternate';
  const loser=winner==='phone'?'alternate':'phone';
  await assertFails(redeem(phone(loser),org,loser,code));
  await assertSucceeds(getDoc(p(phone(winner),org,'/members/'+winner)));
  await assertFails(getDoc(p(phone(winner),org,'/members/'+loser)));
  await assertFails(getDocs(collection(phone(winner),'qrWalletOrgs/'+org+'/members')));
});
test('paired device submits one synthetic receipt; only its ledger owner reviews; revoke stops access',async()=>{
  await env.clearFirestore();
  const owner=user(uid), db=phone('phone'), outsider=user('outsider');
  await assertSucceeds(create(owner,uid)); await assertSucceeds(create(owner,uid,'branch'));
  const code='c'.repeat(64);
  await assertSucceeds(mint(owner,org,code));
  await assertSucceeds(redeem(db,org,'phone',code));
  await assertSucceeds(setDoc(p(db,org,'/captureHealth/latest'),{deviceUid:'phone',at:serverTimestamp()}));
  await assertSucceeds(getDoc(p(owner,org,'/captureHealth/latest')));
  const {buildSubmit}=await import('../ui/connectWrites.mjs');
  const key='b'.repeat(64), now=Date.now(), summary={
    provider:'vodafone_cash',kind:'receive',direction:'in',amountMinor:12500,currency:'EGP',
    confidence:98,confidenceBand:'high',ruleId:'vf-receive',receivedAt:new Date(now).toISOString(),
    refHash:'b'.repeat(32),counterpartyHash:null,counterpartyLast4:'0001',scamFlags:[]
  };
  const tx=buildSubmit({orgId:org,uid:'phone',key,summary,nowMs:now,
    priv:{counterpartyName:'Test',counterpartyPhone:null,walletPhone:null,reference:'111',balanceAfterMinor:0},settings:null,walletQr:true});
  const convert=v=>v?.__serverTime ? serverTimestamp() : v?.__ts!==undefined ? new Date(v.__ts) :
    Array.isArray(v) ? v.map(convert) : v&&typeof v==='object' ? Object.fromEntries(Object.entries(v).map(([k,x])=>[k,convert(x)])) : v;
  const buildBatch=badBalance=>{
    const batch=writeBatch(db);
    for(const w of tx.docs) batch.set(doc(db,w.path.replace(/^orgs\//,'qrWalletOrgs/')),
      convert(w.path.endsWith('/private/block') && badBalance != null ? {...w.data,balanceAfterMinor:badBalance} : w.data));
    return batch.commit();
  };
  await assertFails(buildBatch(-1));
  await assertFails(buildBatch(5.25));
  await assertSucceeds(buildBatch());
  const ownerPrivate=(await getDoc(p(owner,org,'/items/'+key+'/private/block'))).data();
  assert.equal(ownerPrivate.balanceAfterMinor,0);
  assert.equal((await getDoc(p(owner,org,'/items/'+key))).data().summary.balanceAfterMinor,undefined);
  await assertFails(getDoc(p(db,org,'/items/'+key+'/private/block')));
  await assertFails(getDoc(p(outsider,org,'/items/'+key)));
  await assertFails(getDoc(p(db,anotherLedger)));
  assert.equal((await getDoc(p(owner,org,'/items/'+key))).data().status,'Pending Review');
  const r=writeBatch(owner);
  r.update(p(owner,org,'/items/'+key),{status:'Reviewed',version:2,
    decisions:[{by:uid,from:'Pending Review',to:'Reviewed',at:Date.now(),note:'',reasonCode:null}]});
  r.set(p(owner,org,'/audit/'+key+'_2'),{uid,at:serverTimestamp(),orgId:org,action:'decide',id:key,status:'Reviewed'});
  await assertSucceeds(r.commit());
  await assertSucceeds(updateDoc(p(owner,org,'/members/phone'),{revoked:true}));
  await assertFails(getDoc(p(db,org,'/items/'+key)));
  await assertFails(setDoc(p(db,org,'/captureHealth/latest'),{deviceUid:'phone',at:serverTimestamp()}));
});


test('different phones report independent contact; only the scoped owner can read it',async()=>{
  await env.clearFirestore();
  const owner=user(uid), a=phone('phone-a'), b=phone('phone-b'), outsider=user('outsider');
  const ca='1'.repeat(64), cb='2'.repeat(64);
  await assertSucceeds(create(owner,uid));
  await assertSucceeds(create(owner,uid,'branch'));
  await assertSucceeds(mint(owner,org,ca)); await assertSucceeds(mint(owner,org,cb));
  await assertSucceeds(redeem(a,org,'phone-a',ca)); await assertSucceeds(redeem(b,org,'phone-b',cb));
  const signal=id=>({deviceUid:id,at:serverTimestamp()});
  await assertSucceeds(setDoc(p(a,org,'/captureHealth/latest'),signal('phone-a')));
  await assertFails(setDoc(p(b,org,'/captureHealth/latest'),signal('phone-b'))); // old shared limit
  await assertSucceeds(setDoc(p(a,org,'/deviceHealth/phone-a'),signal('phone-a')));
  await assertSucceeds(setDoc(p(b,org,'/deviceHealth/phone-b'),signal('phone-b')));
  await assertFails(setDoc(p(b,org,'/deviceHealth/phone-b'),signal('phone-b'))); // now per phone
  await assertFails(setDoc(p(a,org,'/deviceHealth/phone-b'),signal('phone-a')));
  await assertFails(setDoc(p(a,anotherLedger,'/deviceHealth/phone-a'),signal('phone-a')));
  await assertFails(getDocs(collection(outsider,'qrWalletOrgs/'+org+'/deviceHealth')));
  await assertFails(getDocs(collection(a,'qrWalletOrgs/'+org+'/deviceHealth')));
  const rows=await assertSucceeds(getDocs(collection(owner,'qrWalletOrgs/'+org+'/deviceHealth')));
  assert.equal(rows.size,2);
  await assertSucceeds(updateDoc(p(owner,org,'/members/phone-a'),{revoked:true}));
  await assertFails(setDoc(p(a,org,'/deviceHealth/phone-a'),signal('phone-a')));
});

test('direct approval requires an independent secret from the Android device that began it',async()=>{
  await env.clearFirestore();
  const owner=user(uid), db=phone('phone'), code='d'.repeat(64), local='e'.repeat(64), other='f'.repeat(64);
  await assertSucceeds(create(owner,uid));
  await assertSucceeds(mint(owner,org,code,120000,id(local)));
  await assertFails(redeem(db,org,'phone',code));
  await assertFails(redeem(db,org,'phone',code,code,'device',other));
  await assertFails(redeem(db,org,'phone',code,code,'device',id(local)));
  await assertSucceeds(redeem(db,org,'phone',code,code,'device',local));
});

test('real Auth emulator credentials can redeem the code through the Android REST batch shape',{
  skip:!/^127\.0\.0\.1:[0-9]{1,5}$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')
}, async()=>{
  await env.clearFirestore();
  const {initializeApp,deleteApp}=require('firebase/app');
  const {getAuth,connectAuthEmulator,createUserWithEmailAndPassword}=require('firebase/auth');
  const {getFirestore,connectFirestoreEmulator}=require('firebase/firestore');
  const ownerApp=initializeApp({projectId:project,apiKey:'demo-firebase-auth-key'},'real-wallet-owner');
  const phoneApp=initializeApp({projectId:project,apiKey:'demo-firebase-auth-key'},'real-wallet-phone');
  try {
    const [h,port]=process.env.FIRESTORE_EMULATOR_HOST.split(':');
    assert.equal(h,'127.0.0.1');
    const login=async(app,email)=>{
      const auth=getAuth(app);
      connectAuthEmulator(auth,'http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST,{disableWarnings:true});
      return (await createUserWithEmailAndPassword(auth,email,require('node:crypto').randomBytes(16).toString('hex'))).user;
    };
    const unique=require('node:crypto').randomBytes(8).toString('hex');
    const [owner,mobile]=await Promise.all([login(ownerApp,unique+'@example.test'),login(phoneApp,'dev-'+unique+'@devices.mohafzaty.app')]);
    const db=getFirestore(ownerApp); connectFirestoreEmulator(db,h,Number(port));
    const orgId=owner.uid+'~main', code='1'.repeat(64), local='2'.repeat(64), hash=id(code);
    await assertSucceeds(create(db,owner.uid));
    await assertSucceeds(setDoc(p(db,orgId,'/pairings/'+hash),{
      createdBy:owner.uid,createdAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+120000),
      usedBy:null,deviceChallenge:id(local)
    }));
    const base='projects/'+project+'/databases/(default)/documents';
    const names=base+'/qrWalletOrgs/'+orgId;
    const str=value=>({stringValue:value});
    const pair=(withProof)=>{
      const fields={usedBy:str(mobile.uid),proof:str(code),...(withProof ? {deviceProof:str(local)} : {})};
      return [
        {update:{name:names+'/pairings/'+hash,fields},updateMask:{fieldPaths:Object.keys(fields)},currentDocument:{exists:true}},
        {update:{name:names+'/members/'+mobile.uid,fields:{role:str('device'),pairingId:str(hash),label:str('Android')}},
          currentDocument:{exists:false},updateTransforms:[{fieldPath:'joinedAt',setToServerValue:'REQUEST_TIME'}]}
      ];
    };
    const token=await mobile.getIdToken();
    const send=writes=>fetch('http://'+h+':'+port+'/v1/'+base+':commit',{method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({writes})});
    assert.equal((await send(pair(false))).status,403);
    const result=await send(pair(true));
    assert.equal(result.status,200,await result.text());
    assert.equal((await getDoc(p(db,orgId,'/members/'+mobile.uid))).data().role,'device');
    assert.equal((await send(pair(true))).status,403);
    // A real device token can report contact with the exact Android REST shape, even with no queued receipts.
    const health = {update:{name:names+'/captureHealth/latest',fields:{deviceUid:str(mobile.uid)}},
      updateTransforms:[{fieldPath:'at',setToServerValue:'REQUEST_TIME'}]};
    const contact=await send([health]);
    assert.equal(contact.status,200,await contact.text());
    const healthDoc=(await getDoc(p(db,orgId,'/captureHealth/latest'))).data();
    assert.equal(healthDoc.deviceUid,mobile.uid);
    assert.ok(healthDoc.at.toMillis() > Date.now()-120000);
    assert.equal((await send([health])).status,403); // server throttle
    const ownHealth={...health,update:{...health.update,name:names+'/deviceHealth/'+mobile.uid}};
    const ownContact=await send([ownHealth]);
    assert.equal(ownContact.status,200,await ownContact.text());
    assert.equal((await getDoc(p(db,orgId,'/deviceHealth/'+mobile.uid))).data().deviceUid,mobile.uid);
    assert.equal((await send([ownHealth])).status,403); // same device alone is throttled


    // Android ships the bundled parser; a supported transfer can have explicit JSON null hashes.
    const vm=require('node:vm');
    const worker=vm.createContext({window:{}});
    for(const file of ['parse-bundle.js','parse-worker.js']){
      vm.runInContext(fs.readFileSync(path.join(__dirname,'../../android/app/src/main/assets/connect',file),'utf8'),worker);
    }
    const sample='تم استلام مبلغ 25 جنيه على رقم محفظتك 01000000002 رصيدك الحالي: 100 جنيه';
    const parsed=JSON.parse(worker.window.__parseForCapture(sample,new Date().toISOString(),'','VF-Cash'));
    assert.equal(parsed.status,'parsed');
    assert.equal(parsed.summary.refHash,null);
    assert.equal(parsed.summary.counterpartyHash,null);
    const itemId=id(parsed.key);
    const {buildSubmit}=await import('../ui/connectWrites.mjs');
    const tx=buildSubmit({orgId,uid:mobile.uid,key:itemId,summary:parsed.summary,priv:parsed.private,nowMs:Date.now(),
      walletQr:true,settings:{enabled:true,policyVersion:'autosave-v1',directions:['in'],amountCapMinor:20000,
        knownNumbersOnly:false,dailyCountCap:10,dailyAmountCapMinor:50000}});
    assert.equal(tx.status,'Pending Review'); assert.equal(tx.autoGate,'missing_reference');
    const value=v=>v===null ? {nullValue:null} : typeof v==='string' ? str(v) : typeof v==='boolean' ? {booleanValue:v}
      : typeof v==='number' ? Number.isInteger(v) ? {integerValue:String(v)} : {doubleValue:v}
      : v.__ts!==undefined ? {timestampValue:new Date(v.__ts).toISOString()}
      : Array.isArray(v) ? {arrayValue:{values:v.map(value)}} : {mapValue:{fields:values(v)}};
    const values=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,value(v)]));
    const restWrite=({path,data})=>{
      const fields=Object.fromEntries(Object.entries(data).filter(([,v])=>!v?.__serverTime));
      const transforms=Object.keys(data).filter(k=>data[k]?.__serverTime).map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}));
      return {update:{name:base+'/'+path.replace(/^orgs\//,'qrWalletOrgs/'),fields:values(fields)},currentDocument:{exists:false},
        ...(transforms.length ? {updateTransforms:transforms} : {})};
    };
    const batch=tx.docs.map(restWrite);
    // Old Android optString() on JSONObject.NULL produced "null", adding an invalid reference write.
    const phantom='null_'+parsed.summary.kind;
    const exp=tx.docs[0].data.expiresAt;
    const bad=JSON.parse(JSON.stringify(batch));
    bad.find(w=>w.update.name.endsWith('/expiry/'+itemId)).update.fields.refKey=str(phantom);
    bad.push(restWrite({path:'orgs/'+orgId+'/refs/'+phantom,data:{itemId,expiresAt:exp}}));
    assert.equal((await send(bad)).status,403);
    await assertFails(getDoc(p(db,orgId,'/items/'+itemId)));
    const submit=await send(batch);
    assert.equal(submit.status,200,await submit.text());
    const doc=(await getDoc(p(db,orgId,'/items/'+itemId))).data();
    assert.equal(doc.status,'Pending Review');
    assert.equal(doc.summary.refHash,null);
    assert.equal(doc.summary.amountMinor,2500);
    assert.equal((await send(batch)).status,403); // no second write
    const readOwn=await fetch('http://'+h+':'+port+'/v1/'+names+'/items/'+itemId,{headers:{Authorization:'Bearer '+token}});
    assert.equal(readOwn.status,200); // lost acknowledgement can safely clear only this device's saved record
  } finally {
    await Promise.all([deleteApp(ownerApp),deleteApp(phoneApp)]);
  }
});
