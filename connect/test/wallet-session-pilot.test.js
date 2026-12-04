'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readPilotConfig} = require('../server/wallet-session-pilot');
const {createWalletSession} = require('../server/wallet-session');

function fixture(project) {
  return JSON.stringify({type:'service_account', project_id:project, client_email:'test-only@'+project+'.iam.gserviceaccount.com',
    private_key:'-----BEGIN PRIVATE KEY----- synthetic fixture', token_uri:'unexpected'});
}
function env() {
  return {WALLET_SESSION_MODE:'pilot', PILOT_WALLET_PROJECT_ID:'wallet-test-123', PILOT_CONNECT_PROJECT_ID:'connect-test-123',
    PILOT_WALLET_UID:'pilot-owner', PILOT_LEDGER_ID:'main', PILOT_CONNECT_ORG_ID:'pilot-shop',
    WALLET_ADMIN_JSON:fixture('wallet-test-123'), CONNECT_ADMIN_JSON:fixture('connect-test-123')};
}

test('pilot requires explicit mode and a complete single-ledger scope', () => {
  assert.throws(() => readPilotConfig({}), /explicit pilot mode/);
  assert.throws(() => readPilotConfig({...env(), WALLET_SESSION_MODE:'production'}), /explicit pilot mode/);
  assert.throws(() => readPilotConfig({...env(), PILOT_WALLET_UID:''}), /wallet user/);
  assert.throws(() => readPilotConfig({...env(), PILOT_LEDGER_ID:'other/shop'}), /wallet user/);
  const cfg=readPilotConfig(env());
  assert.deepEqual(cfg.scope,{walletUid:'pilot-owner',ledgerId:'main',orgId:'pilot-shop'});
  assert.equal(cfg.wallet.credentials.projectId,'wallet-test-123');
  assert.equal(cfg.connect.credentials.token_uri,undefined);
});

test('pilot refuses each production project, a shared project, credential mismatch and malformed JSON', () => {
  for (const prod of ['mohafzaty-pro','mohafzaty-41a32']) {
    for (const k of ['PILOT_WALLET_PROJECT_ID','PILOT_CONNECT_PROJECT_ID']) {
      assert.throws(() => readPilotConfig({...env(),[k]:prod}), /non-production/);
    }
  }
  assert.throws(() => readPilotConfig({...env(),PILOT_CONNECT_PROJECT_ID:'wallet-test-123'}), /distinct/);
  assert.throws(() => readPilotConfig({...env(),CONNECT_ADMIN_JSON:fixture('mohafzaty-pro')}), /configured pilot project/);
  const wrongEmail={...JSON.parse(env().WALLET_ADMIN_JSON),client_email:'prod@mohafzaty-41a32.iam.gserviceaccount.com'};
  assert.throws(() => readPilotConfig({...env(),WALLET_ADMIN_JSON:JSON.stringify(wrongEmail)}), /configured pilot project/);
  assert.throws(() => readPilotConfig({...env(),WALLET_ADMIN_JSON:'{unparsed-secret'}), e=>e.message === 'WALLET_ADMIN_JSON is missing or invalid JSON');
});

test('pilot limits inbox and phone approval to the exact user, ledger and shop', async () => {
  let mappedOrg='pilot-shop', reads=0, issued=0, created=0, consumed=0;
  const grant={walletUid:'pilot-owner',ledgerId:'main',orgId:'other-shop',expiresAt:{toMillis:()=>Date.now()+120000}};
  const setup=createWalletSession({
    pilotScope:readPilotConfig(env()).scope,
    walletAuth:{async verifyIdToken(token){return {uid:token};}},
    connectAuth:{async createCustomToken(){issued++;return 'synthetic-token';}},
    db:{
      doc(path){
        reads++;
        if(path.startsWith('walletCaptureGrants/')) return {async create(){created++;}};
        if(path === 'orgs/pilot-shop') return {collection:()=>({doc:()=>({})})};
        assert.equal(path,'walletPairingScopes/pilot-owner/ledgers/main');
        return {async get(){return {data:()=>({orgId:mappedOrg,connectUid:'reviewer-id',role:'owner'})};}};
      },
      async getAll(){return [{data:()=>({flags:{connect:true}})},{data:()=>({role:'owner'})}];},
      async runTransaction(fn){return fn({async get(){return {data:()=>grant};},update(){consumed++;}});}
    }
  });
  const challenge='a'.repeat(64);
  assert.equal(await setup('outsider','main'),null);
  assert.equal(await setup('pilot-owner','other-ledger'),null);
  assert.equal(await setup.approveCapture('outsider','main',challenge),false);
  assert.equal(reads,0);
  mappedOrg='other-shop';
  assert.equal(await setup('pilot-owner','main'),null);
  assert.equal(await setup.approveCapture('pilot-owner','main',challenge),false);
  assert.equal(await setup.redeemCapture(challenge),null);
  assert.deepEqual([issued,created,consumed],[0,0,0]);
  mappedOrg='pilot-shop';
  assert.equal((await setup('pilot-owner','main')).orgId,'pilot-shop');
  assert.equal(await setup.approveCapture('pilot-owner','main',challenge),true);
  grant.orgId='pilot-shop';
  assert.equal((await setup.redeemCapture(challenge)).orgId,'pilot-shop');
  assert.deepEqual([issued,created,consumed],[2,1,1]);
});
