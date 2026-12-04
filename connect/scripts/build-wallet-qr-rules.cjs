'use strict';

const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');

function makeFragment(input) {
  const start=input.indexOf('    function signedIn()'), open=input.indexOf('    match /orgs/{orgId}'), end=input.indexOf('    // The caller\'s own membership pointer');
  if (start===-1 || open===-1 || end===-1) throw Error('Connect rules markers missing');
  let helpers=input.slice(start,open).split('\n').map(line=>line ? '  '+line : '').join('\n');
  helpers=helpers.replace('/documents/orgs/', '/documents/qrWalletOrgs/');
  helpers=helpers.replace('      function isMember(orgId) { return signedIn() && exists(memberDoc(orgId)) && get(memberDoc(orgId)).data.get(\'revoked\', false) != true; }',
    () => `      function ownerByPath(orgId) {
        return signedIn() && orgId.split('~').size() == 2 && orgId.split('~')[0] == request.auth.uid
          && !request.auth.token.get('email', '').matches('^dev-[a-f0-9]{16}@devices[.]mohafzaty[.]app$');
      }
      function isMember(orgId) {
        return signedIn() && (ownerByPath(orgId) || (exists(memberDoc(orgId))
          && get(memberDoc(orgId)).data.role == 'device' && get(memberDoc(orgId)).data.get('revoked', false) != true));
      }`);
  helpers=helpers.replace("return get(memberDoc(orgId)).data.role;","return ownerByPath(orgId) ? 'owner' : get(memberDoc(orgId)).data.role;");
  const root='    match /qrWalletOrgs/{orgId} {\n';
  let body=input.slice(open,end).slice('    match /orgs/{orgId} {\n'.length);
  body=body.replace('      allow write: if false; // org config changes through the seed script / console only',() => `      allow create: if ownerByPath(orgId)
        && orgId.matches('^[A-Za-z0-9_-]{1,128}~[A-Za-z0-9_-]{1,64}$')
        && request.resource.data.keys().hasOnly(['ownerUid', 'ledgerId', 'flags', 'retentionDays'])
        && request.resource.data.ownerUid == request.auth.uid
        && request.resource.data.ledgerId == orgId.split('~')[1]
        && request.resource.data.flags == {'connect': true}
        && request.resource.data.retentionDays == 30;
      allow update, delete: if false;

      function isDeviceLogin() {
        return signedIn() && request.auth.token.firebase.sign_in_provider == 'password'
          && request.auth.token.get('email', '').matches('^dev-[a-f0-9]{16}@devices[.]mohafzaty[.]app$');
      }`);
  body=body.replace('allow read: if isMember(orgId) || (signedIn() && request.auth.uid == uid);',
    'allow get: if isOwner(orgId) || (signedIn() && request.auth.uid == uid);\n        allow list: if isOwner(orgId);');
  body=body.replace('allow create: if signedIn() && request.auth.uid == uid && connectOn(orgId)',
    'allow create: if isDeviceLogin() && request.auth.uid == uid && connectOn(orgId)');
  body=body.replace("&& request.resource.data.role == 'device'\n          && request.resource.data.joinedAt",
    () => "&& request.resource.data.role == 'device'\n          && request.resource.data.pairingId.matches('^[a-f0-9]{64}$')\n          && request.resource.data.joinedAt");
  body=body.replace('allow update: if signedIn() && connectOn(orgId)',
    'allow update: if isDeviceLogin() && connectOn(orgId) && !exists(memberDoc(orgId))');
  body=body.replace("&& existsAfter(path(base(orgId) + '/members/' + request.auth.uid));",
    "&& getAfter(memberDoc(orgId)).data.pairingId == pid\n          && getAfter(memberDoc(orgId)).data.role == 'device';");
  body=body.replace("hasOnly(['createdBy', 'createdAt', 'expiresAt', 'usedBy'])",
    "hasOnly(['createdBy', 'createdAt', 'expiresAt', 'usedBy', 'deviceChallenge'])");
  body=body.replace("          && request.resource.data.usedBy == null",
    () => "          && request.resource.data.get('deviceChallenge', '').matches('^(|[a-f0-9]{64})$')\n          && request.resource.data.usedBy == null");
  body=body.replace("affectedKeys().hasOnly(['usedBy'])","affectedKeys().hasOnly(['usedBy', 'proof', 'deviceProof'])");
  body=body.replace('          && request.resource.data.usedBy == request.auth.uid\n',
    () => "          && request.resource.data.usedBy == request.auth.uid\n" +
    "          && request.resource.data.proof is string && request.resource.data.proof.matches('^[a-f0-9]{64}$')\n" +
    "          && hashing.sha256(request.resource.data.proof).toHexString().lower() == pid\n" +
    "          && ((resource.data.get('deviceChallenge', '') == '' && !('deviceProof' in request.resource.data))\n" +
    "            || (resource.data.get('deviceChallenge', '') != '' && request.resource.data.deviceProof is string\n" +
    "              && request.resource.data.deviceProof.matches('^[a-f0-9]{64}$')\n" +
    "              && hashing.sha256(request.resource.data.deviceProof).toHexString().lower() == resource.data.deviceChallenge))\n");
  if (!helpers.includes('ownerByPath') || !body.includes('isDeviceLogin()') || !body.includes('getAfter(memberDoc(orgId))')) throw Error('QR scope transform missing');
  return root+helpers+body;
}
function generate() {
  const base=readFileSync(resolve(__dirname,'../firebase/firestore.rules'),'utf8');
  return makeFragment(base);
}
if (require.main===module) {
  const fragment=generate();
  process.stdout.write(process.argv.includes('--fragment') ? fragment :
    "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n"+
    fragment+"  }\n}\n");
}
module.exports={generate,makeFragment};
