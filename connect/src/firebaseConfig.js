'use strict';
// The one place every side reads Firebase client config from: the web UI loads the same JSON file,
// scripts and tests load it through here, and build-android-assets.js mirrors it into the app.
// Placeholders mean "not configured yet": callers must treat that as off, never as an error to hide.
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'config', 'firebase.client.json');

function load(file = CONFIG_PATH) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function configured(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  for (const k of ['projectId', 'apiKey', 'appId', 'functionsBase']) {
    const v = String(cfg[k] || '');
    if (!v || v.includes('YOUR_')) return false;
  }
  return true;
}

// The base URL the device posts to. Null until the config is real, so the phone stays queue-only
// (exactly like a missing manual endpoint) instead of calling a placeholder.
function functionsBase(cfg) {
  return configured(cfg) ? String(cfg.functionsBase).replace(/\/+$/, '') : null;
}

module.exports = { load, configured, functionsBase, CONFIG_PATH };
