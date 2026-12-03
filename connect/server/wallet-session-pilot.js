'use strict';

const PRODUCTION = new Set(['mohafzaty-41a32', 'mohafzaty-pro']);
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const SCOPE_ID = /^[A-Za-z0-9_-]{1,128}$/;

function readPilotConfig(env) {
  if (env.WALLET_SESSION_MODE !== 'pilot') throw new Error('Only explicit pilot mode is supported');
  const walletId = env.PILOT_WALLET_PROJECT_ID;
  const connectId = env.PILOT_CONNECT_PROJECT_ID;
  if (!walletId || !connectId || !PROJECT_ID.test(walletId) || !PROJECT_ID.test(connectId) ||
      walletId === connectId || PRODUCTION.has(walletId) || PRODUCTION.has(connectId)) {
    throw new Error('Pilot requires two distinct non-production Firebase projects');
  }
  const scope = {walletUid: env.PILOT_WALLET_UID, ledgerId: env.PILOT_LEDGER_ID, orgId: env.PILOT_CONNECT_ORG_ID};
  if (Object.values(scope).some(value => typeof value !== 'string' || !SCOPE_ID.test(value))) {
    throw new Error('Pilot requires one explicit wallet user, ledger and Connect shop');
  }

  function parseCredential(name, projectId) {
    let value;
    try { value = JSON.parse(env[name]); } catch { throw new Error(name + ' is missing or invalid JSON'); }
    const email = value?.client_email;
    if (value?.type !== 'service_account' || value.project_id !== projectId ||
        typeof email !== 'string' || !email.endsWith('@' + projectId + '.iam.gserviceaccount.com') ||
        typeof value.private_key !== 'string' || !value.private_key.startsWith('-----BEGIN PRIVATE KEY-----')) {
      throw new Error(name + ' is not a service account for the configured pilot project');
    }
    // Pass only the fields used by Firebase Admin, not arbitrary URLs from JSON.
    return {projectId, clientEmail: email, privateKey: value.private_key};
  }

  return {
    wallet: {projectId: walletId, credentials: parseCredential('WALLET_ADMIN_JSON', walletId)},
    connect: {projectId: connectId, credentials: parseCredential('CONNECT_ADMIN_JSON', connectId)},
    scope: Object.freeze(scope)
  };
}

module.exports = {readPilotConfig};
