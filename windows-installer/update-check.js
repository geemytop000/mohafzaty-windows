const VERSION_URL = 'https://mohafzatypro.com/app/windows-latest.json';
const DOWNLOAD_URL = 'https://mohafzatypro.com/download#windows-download';
const parse = value => typeof value === 'string' && /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(value)
  ? value.split('.').map(Number) : null;

function versionIsNewer(next, installed) {
  const a = parse(next), b = parse(installed);
  if (!a || !b) return false;
  const diff = a.findIndex((n, i) => n !== b[i]);
  return diff >= 0 && a[diff] > b[diff];
}

async function checkForWindowsUpdate({ installed, fetch, show, open, signal = AbortSignal.timeout(6000) }) {
  let release;
  try {
    const res = await fetch(VERSION_URL, { cache: 'no-store', redirect: 'error', signal });
    if (!res.ok) return false;
    const body = await res.text();
    if (body.length > 8192) return false;
    release = JSON.parse(body);
  } catch { return false; }
  if (release?.schema !== 1 || !versionIsNewer(release?.version, installed)) return false;
  const notes = typeof release.notes === 'string' ? release.notes.trim().slice(0, 600) : '';
  if (await show({ version: release.version, notes })) await open(DOWNLOAD_URL);
  return true;
}
module.exports = { checkForWindowsUpdate, versionIsNewer };
