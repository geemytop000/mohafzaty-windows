'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const Ledger = require('../../site/app/connect-ledger');
const {parseMessage} = require('../src/parse');
const pack = require('../rules/synthetic-test-pack.json');
const fixture = require('./fixtures/vodafone-receive-1');
const html = fs.readFileSync(path.join(__dirname,'../../site/app/index.html'),'utf8');
const read = (from,to) => html.slice(html.indexOf(from), html.indexOf(to));
const now = Date.parse('2026-11-28T09:43:00+02:00'), since = now - 15 * 60000;
const wallets = [
  {id:'line', phone:'01000000002', providerType:'vodafone'},
  {id:'other', phone:'01100000002', providerType:'etisalat'}
];
const parsed = parseMessage(fixture.dateFirst.split(' تابع')[0], pack, {receivedAt:'2026-11-28T09:42:09+02:00',orgSalt:'balance-test'});
const item = {id:'new-item',status:'Reviewed',version:2,hasPrivate:true,createdAt:now-48000,expiresAt:now+3600000,summary:parsed.summary};
const makeDraft = (item, type = 'سحب', amount = parsed.summary.amountMinor / 100) =>
  ({walletId:'line', type, date:'2026-11-28', amount,sourceImportId: Ledger.plan(item,[wallets[0]],[]).draft.sourceImportId});
const draft = makeDraft(item);
const options = (overrides={})=>({receipt:item, draft, details:parsed.private, wallets, inbox:[], since, now,...overrides});
function candidate(opts) {
  const {receipt,draft,details,wallets,inbox,since,now}=options(opts);
  return Ledger.receiptBalanceCandidate(receipt,draft,details,wallets,inbox,since,now);
}

test('realistic received alert with full wallet, reference and explicit ending balance can be adjusted',()=>{
  assert.equal(parsed.status,'parsed');
  assert.equal(parsed.private.walletPhone,'01000000002');
  assert.deepEqual(candidate(),{balanceMinor:441035,walletId:'line',occurredAt:now-60000});
  const outward = {...item,summary:{...item.summary,direction:'out',kind:'send'}};
  assert.equal(candidate({receipt:outward,draft:makeDraft(outward,'ايداع'),details:{...parsed.private,balanceAfterMinor:0,walletPhone:'+20 1000000002'}}).balanceMinor,0);
  // A provider can send an outward receipt with only the counterparty's number.
  // Its reported balance stays displayable but must never set that party's wallet.
  assert.equal(candidate({receipt:outward,draft:makeDraft(outward,'ايداع'),details:{...parsed.private,walletPhone:null}}),null);
});
test('setting defaults off; old, uncertain, replayed and unconfirmed receipts cannot set balances',()=>{
  for (const changes of [{status:'Pending Review'},{duplicateOf:'abc'},{conflict:{resolved:true}},
    {autoCommitted:true},{privateErasedAt:now},{hasPrivate:false},{expiresAt:now}]) {
    assert.equal(candidate({receipt:{...item,...changes}}),null);
  }
  for (const summary of [{refHash:null},{scamFlags:['unsafe']},{ruleId:'tolerant'},{confidence:78},
    {occurredAt:null},{receivedAt:new Date(now+1000).toISOString()},{currency:'USD'}]) {
    assert.equal(candidate({receipt:{...item,summary:{...item.summary,...summary}}}),null);
  }
  for (const opts of [{since:0},{since:now},{now:now+11*60000},{draft:{...draft,amount:1851}},
    {draft:{...draft,walletId:'other'}},{details:{...parsed.private,reference:''}},
    {details:{...parsed.private,balanceAfterMinor:null}},{details:{...parsed.private,balanceAfterMinor:-10}},
    {details:{...parsed.private,balanceAfterMinor:99.9}},{details:{...parsed.private,walletPhone:'0002'}},
    {details:{...parsed.private,walletPhone:parsed.private.counterpartyPhone}},
    {wallets:[...wallets,{...wallets[0],id:'copied'}]},{wallets:[{...wallets[0],providerType:'orange'}]}]) {
    assert.equal(candidate(opts),null);
  }
});
test('newer receipt for the same line blocks reconciliation even when it is still pending',()=>{
  const later = {...item,id:'later',createdAt:now-1000,status:'Pending Review',
    summary:{...item.summary,occurredAt:new Date(now-1000).toISOString()}};
  assert.equal(candidate({inbox:[item,later]}),null);
  assert.equal(candidate({inbox:[{...later,summary:{...later.summary,occurredAt:null}}]}),null);
  assert.ok(candidate({inbox:[{...later,status:'Rejected'},{...later,summary:{...later.summary,walletLast4:'1111'}}]}));
});
test('only the difference is added as an auditable wallet-only child, in exact piastres',()=>{
  const main = {id:draft.sourceImportId,walletId:'line',phoneDelta:1850,date:draft.date,time:'09:43'};
  const adjust = (txns=[], current=2550.12, cand=candidate(), txn=main)=>Ledger.receiptAdjustment([txn],cand,current,txns,'line',now);
  const result=adjust();
  assert.equal(result.phoneDelta,10.23);
  assert.equal(result.drawerDelta,0);
  assert.equal(result.amount,10.23);
  assert.equal(result.parentId,main.id);
  assert.equal(result.id,main.id+':balance');
  assert.equal(result.receiptBalanceAdjustment,true);
  assert.equal(adjust([],2560.35),null);
  const zero=adjust([],2000,{...candidate(),balanceMinor:0},{...main,phoneDelta:-1850});
  assert.equal(zero.phoneDelta,-150);
  assert.equal(zero.flow,'سحب');
  assert.equal(adjust([result]),null);
  const movement={id:'previous',walletId:'line',phoneDelta:-10,at:now-70000};
  assert.ok(adjust([movement]));
  assert.ok(adjust([{...movement,at:now,walletId:'other'}]));
  for (const txns of [[{...movement,at:now}],[{...movement,mAt:now}],[{...movement,at:undefined}],
    [movement,{id:'void',correctionKind:'void',corrects:'previous',at:now}],
    [{id:'internal',type:'تحويل قسم',to:'w:line',at:now}]]) {
    assert.equal(adjust(txns),null);
  }
});
function runtime({enabled=since, role='admin', linked=true, persist=true}={}) {
  const calls={saves:[],audit:[],toast:[]};
  const source={walletQr:linked, getPrivate:async()=>parsed.private, decide:async()=>item};
  const state={txns:[],settings:{receiptBalanceSince:enabled,people:[]},connect:{source,items:[{...item,status:'Pending Review',version:1}],feed:'ready',noticeScope:'test',drafts:{},refused:{}}};
  const ctx=vm.createContext({
    state,ConnectLedger:Ledger,cloudUser:{uid:'owner'},fbAuth:{currentUser:{uid:'owner'}},fbDb:{},
    getCurrentUser:()=>({role}),canWrite:()=>true,render:()=>{},autoExport:()=>{},canManageSettings:()=>role==='admin',
    getWallets:()=>[wallets[0]], getActiveWalletId:()=>wallets[0].id, getWalletStats:()=>({balance:2550.12}),
    mainTypeDef:type=>({id:type,phone:1,drawer:-1,rate:0,flow:'دائن'}),fmt:String,typeLabel:String,pickName:()=>'',round2:n=>Math.round(n*100)/100,
    totals:()=>({drawerBalance:20000,commissionAccumulated:0}),uid:()=> 'other',curTimeStr:()=> '09:43', S:()=>state.settings,
    isVoided:t=>Boolean(t.voided),active:()=>state.txns,askConfirm:async()=>true,requireAuth:async()=>true,
    audit:(...a)=>calls.audit.push(a),toast:txt=>calls.toast.push(txt),
    syncLocal:()=>({txns:state.txns,settings:state.settings,settingsAt:1,openingAt:1}),
    mergeData:(local,remote)=>({...local,...remote}),
    cloudFetch:async serverOnly=>{assert.equal(serverOnly,true); return {settings:{...state.settings}};},
    persist:async key=>{calls.saves.push([key,JSON.parse(JSON.stringify(state[key]))]);return persist;},
    Date:class extends Date {static now(){return now;}}
  });
  vm.runInContext(read('async function addMainTxn(', 'async function addLedgerTxn(') +
    read('async function postConnectItem(', 'function viewOperationTools(') +
    read('async function prepareReceiptBalance(', 'async function bellReject(') +
    read('function viewReceiptBalanceSetting(', 'async function showWalletAutoPost('),ctx);
  return {ctx,calls,state,source};
}

test('the actual confirm path persists the transfer and adjustment atomically; no adjustment on manual, auto or duplicate paths',async()=>{
  const {ctx,state,calls}=runtime();
  await ctx.bellConfirm(item.id);
  assert.equal(state.txns.length,2);
  assert.equal(state.txns[1].phoneDelta,10.23);
  assert.equal(state.txns[0].amount,1850);
  assert.equal(calls.saves.length,1);
  assert.equal(calls.saves[0][1].length,2);
  assert.match(calls.toast.at(-1),/اتضبط/);
  await ctx.bellConfirm(item.id);
  assert.equal(calls.saves.length,1);
  const baseline=runtime();
  await baseline.ctx.postConnectItem(item); // background importer has no opt-in authority for a balance write
  assert.equal(baseline.state.txns.length,1);
  const disabled=runtime({enabled:0});
  await disabled.ctx.bellConfirm(item.id);
  assert.equal(disabled.state.txns.length,1);
  const failed=runtime({persist:false});
  await failed.ctx.bellConfirm(item.id);
  assert.equal(failed.state.txns.length,0);
  assert.doesNotMatch(failed.calls.toast.at(-1),/اتضبط/);
});
test('scope changes, offline, stale ledger or remote disable must not apply a balance',async()=>{
  for (const setup of [
    ({ctx})=>{ctx.cloudFetch=async()=>({settings:{receiptBalanceSince:0}});},
    ({ctx})=>{ctx.cloudFetch=async()=>({txns:[{id:'new-from-another-device'}],settings:{receiptBalanceSince:since}});},
    ({ctx})=>{ctx.cloudFetch=async()=>{throw new Error('offline');};},
    ({source,state})=>{source.getPrivate=async()=>{state.connect.noticeScope='another';return parsed.private;};}
  ]) {
    const r=runtime(); setup(r); await r.ctx.bellConfirm(item.id);
    assert.ok(r.state.txns.length<=1);
    assert.equal(r.state.txns.some(t=>t.receiptBalanceAdjustment),false);
  }
});
test('owner toggle asks before enabling, starts closed, persists the cutoff, allows disable and rejects non-owners',async()=>{
  const closed=runtime({enabled:0});
  assert.match(closed.ctx.viewReceiptBalanceSetting(),/مقفول/);
  closed.ctx.askConfirm=async()=>false;
  await closed.ctx.toggleReceiptBalance();
  assert.equal(closed.calls.saves.length,0);
  closed.ctx.askConfirm=async()=>true;
  await closed.ctx.toggleReceiptBalance();
  assert.equal(closed.state.settings.receiptBalanceSince,now);
  assert.match(closed.ctx.viewReceiptBalanceSetting(),/مفعّل/);
  await closed.ctx.toggleReceiptBalance();
  assert.equal(closed.state.settings.receiptBalanceSince,0);
  const nonOwner=runtime({enabled:0,role:'accountant'});
  await nonOwner.ctx.toggleReceiptBalance();
  assert.equal(nonOwner.calls.saves.length,0);
  const failed=runtime({enabled:0,persist:false});
  await failed.ctx.toggleReceiptBalance();
  assert.equal(failed.state.settings.receiptBalanceSince,0);
});
