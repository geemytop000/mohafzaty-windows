'use strict';
// The one place every side reads Firebase client config from: the web UI asks the server for it, scripts
// and tests load it through here, and build-android-assets.js mirrors it into the app. Values come from
// the environment first, then from a local (untracked) config file, then from the committed example.
// Placeholders mean "not configured yet": callers must treat that as off, never as an error to hide.
const fs = require('fs');
const path = require('path');

const CONFIG_DIR = path.join(__dirname, '..', 'config');
const CONFIG_PATH = path.join(CONFIG_DIR, 'firebase.client.json');
const EXAMPLE_PATH = path.join(CONFIG_DIR, 'firebase.client.example.json');

// Environment variable per client config field. Anything set here wins over the files.
const ENV_FIELDS = {
  projectId: 'FIREBASE_PROJECT_ID',
  apiKey: 'FIREBASE_API_KEY',
  authDomain: 'FIREBASE_AUTH_DOMAIN',
  storageBucket: 'FIREBASE_STORAGE_BUCKET',
  messagingSenderId: 'FIREBASE_MESSAGING_SENDER_ID',
  appId: 'FIREBASE_APP_ID'
};

function fromFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return {}; }
}

function fromEnv(env = process.env) {
  const out = {};
  for (const [key, name] of Object.entries(ENV_FIELDS)) {
    const value = String(env[name] || '').trim();
    if (value) out[key] = value;
  }
  return out;
}

// Environment wins, then the local file, then the example. Missing or placeholder values stay as they
// are so configured() can report the config as off instead of pretending it works.
function load(file = CONFIG_PATH) {
  return Object.assign({}, fromFile(EXAMPLE_PATH), fromFile(file), fromEnv());
}

function configured(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  for (const k of ['projectId', 'apiKey', 'appId']) {
    const v = String(cfg[k] || '');
    if (!v || v.includes('YOUR_')) return false;
  }
  return true;
}

module.exports = { load, configured, CONFIG_PATH, EXAMPLE_PATH, ENV_FIELDS };
