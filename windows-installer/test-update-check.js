const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkForWindowsUpdate, versionIsNewer } = require('./update-check');
test('numeric version ordering and invalid version rejection', () => {
  assert.equal(versionIsNewer('2.10.1','2.9.9'), true);
  for (const v of ['2.2.2','2.1.9','02.2.3','v3.0.0','3.0.0-beta']) assert.equal(versionIsNewer(v,'2.2.2'), false);
});
test('a newer release prompts and only opens the official page on acceptance', async () => {
  const calls = [];
  assert.equal(await checkForWindowsUpdate({
    installed:'2.2.3',
    fetch: async (url, opts) => {
      assert.equal(url,'https://mohafzatypro.com/app/windows-latest.json');
      assert.equal(opts.redirect,'error');
      return {ok:true,text:async()=>JSON.stringify({schema:1,version:'2.2.4',notes:' Test notes ',url:'https://invalid.example/'})};
    },
    show: async data => { calls.push(data); return true; },
    open: async url => calls.push(url)
  }), true);
  assert.deepEqual(calls,[{version:'2.2.4', notes:'Test notes'},'https://mohafzatypro.com/download#windows-download']);
});
test('no update, failed request, and defer never launch a download', async () => {
  const show = async () => false, open = async () => assert.fail('should not open');
  const release = (schema,version) => async () => ({ok:true,text:async()=>JSON.stringify({schema,version})});
  for (const fetch of [release(1,'2.2.3'),release(2,'3.0.0'),async()=>{throw Error('offline');}]) {
    assert.equal(await checkForWindowsUpdate({installed:'2.2.3',fetch,show,open}),false);
  }
  assert.equal(await checkForWindowsUpdate({installed:'2.2.3',fetch:release(1,'2.2.4'),show,open}),true);
});
