const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const ledger=readFileSync('site/app/index.html','utf8');
const privacy=readFileSync('site/privacy.html','utf8');
const start=ledger.indexOf('var CAPTURE_SETUP_LINK');
const end=ledger.indexOf('const WALLET_AUTO_POST_WARNING',start);
const script=new vm.Script(ledger.slice(start,end));
function view(search='',referrer='',old=''){
 const state=new Map(old?[['wl:android-shell',old]]:[]);
 const c=vm.createContext({URLSearchParams,location:{search},document:{referrer},sessionStorage:{
  getItem:key=>state.get(key),setItem:(key,value)=>state.set(key,value)
 }});
 script.runInContext(c);
 return vm.runInContext('({variant:appShellVariant(), card:viewCaptureSetupCard(), guide:receptionGuide()})',c);
}
test('Play always shows native Play QR instructions, not the website APK intent',()=>{
 for(const data of [
  view('?walletAndroid=play','','official'),
  view('?walletAndroid=play','android-app://com.mohafzatypro.app','preview'),
  view('','android-app://com.mohafzatypro.app.play/','preview'),
  view('','android-app://com.mohafzatypro.app.play.sms.test/','official'),
  view('','','play')
 ]){
  assert.equal(data.variant,'play');
  assert.match(data.card,/امسح كود الربط/);
  assert.match(data.card,/فعّل التقاط الرسائل/);
  assert.doesNotMatch(data.card,/intent:|NotificationAccessActivity/);
  assert.match(data.guide.phone,/SMS/);
 }
});
test('co-installed direct APK and preview still open their own settings',()=>{
 assert.match(view('?walletAndroid=official','','play').card,/package=com\.mohafzatypro\.app;/);
 assert.match(view('?walletAndroid=preview','','play').card,/package=com\.mohafzatypro\.app\.preview;/);
 assert.equal(view().card,'');
 assert.equal(view('','android-app://com.mohafzatypro.app.play.example/').card,'');
});
test('every sign-in has an accessible deletion request path without a signed-in session',()=>{
 assert.match(ledger,/href="\/privacy#delete-account"/);
 assert.match(privacy,/<section id="delete-account" aria-labelledby="delete-account-title">/);
 assert.match(privacy,/mailto:mohafzatypro@gmail\.com\?subject=/);
 assert.match(privacy,/قبل تأكيد قيد العملية/);
 assert.doesNotMatch(privacy,/ولا تُضاف حركة مالية إلى حسابك أو تُزامن إلا بعد تأكيدك/);
});
