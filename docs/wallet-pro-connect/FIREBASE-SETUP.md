# Firebase setup for Mohafzaty Pro Connect (Spark plan, no server code)

There is no Cloud Functions code and no billing. Apps write to Firestore directly, and the Firestore
security rules (`connect/firebase/firestore.rules`) are the server: they check every write. The rules are
tested against the real rules engine in the emulator (`cd connect && npm run test:firebase`).

Legend: **[login]** needs the Google account in the console, or a credential for it.

## Status for the pilot project `mohafzaty-pro`
Project, Firestore (`europe-west1`, native, production mode), Email/Password sign-in and the web app are
created. Rules, indexes and hosting are deployed from `connect/firebase`.

## Steps if you ever redo it
1. Create the project [login]. Analytics and Gemini can stay off. No billing.
2. Fill `connect/firebase/.firebaserc` and `connect/config/firebase.client.json` (`projectId`, `apiKey`,
   `authDomain`, `appId`). These values identify the project and are not secrets. Copy the JSON to
   `android/app/src/main/assets/connect/firebase-config.json`, then rebuild the APK.
3. Firestore Database, native mode, `europe-west1` [login].
4. Authentication, enable **Email/Password** [login]. Phones create their own login with it.
5. Deploy: `cd connect/firebase && firebase deploy --only firestore,hosting`.
6. Seed: set `GOOGLE_APPLICATION_CREDENTIALS` and `GCLOUD_PROJECT`, then
   `cd connect && node scripts/seed-demo.js --org demo --owner-email <email> --device-label "phone"`.
   It prints the owner password and the device password once. Treat them as secrets.

## How a phone joins
- Normal route (QR): a reviewer or owner opens the pairing screen. It makes a one-time code (valid 10
  minutes, one use) and shows it as a QR. The phone makes its own login, then redeems the code and joins as
  a device in one atomic write. Only the SHA-256 of the code is stored. A reviewer or owner can revoke a
  device at any time (`members/{uid}.revoked = true`).
- Manual route: the seed script makes a device account (email and password). Enter both in the app setup
  screen (the manual section).

## Retention: what is true, and where
A record stays in the account for 30 days from the message arriving. After that it is gone from the inbox and
the account, nobody can see it, and the physical delete happens the next time a client runs the purge.
Accounting entries are unaffected.

How it works, so the promise is not stretched:
- Every record carries `expiresAt` (at most 30 days after the server time, enforced by the rules).
- From that second the rules refuse to fetch the record or its personal block (name, phone numbers,
  reference) for everyone, and the app's inbox does not list it.
- The purge deletes expired records. It runs when a phone syncs and when the review screen opens. Until a
  client runs it the data is still stored, though unreadable.
- Limit: Firestore rules cannot hide expired rows from a LIST query. A member of the same shop who queries
  the database directly with their own login could see an expired summary row (provider, amount, last 4
  digits, status) until the purge runs. The personal block stays locked. The only complete fix is a
  server-side job, which needs the Blaze plan.
- Firestore's own automatic TTL delete also needs billing, so it is not used.

## Daily auto-save caps
The caps are enforced in the rules: the daily counter must move by exactly one record and its amount, and stay
within the owner's caps, checked at commit. In the emulator test two phones raced for the last slot: one won,
and the other falls back to review (the record is kept, never dropped). The cap is never silently ignored.

## Verify
- `cd connect && npm run test:firebase` (emulator tests of the rules).
- Phone: a wallet SMS leaves the queue (`اتبعتت للسيرفر` counter) and `orgs/demo/items` shows it.

## What stays manual
- Passwords are shown once by the seed script.
- CSV export is not ported to Firebase (the local pilot server still has it).
- Web inbox: `ui/web-live.mjs` loads `firebase.client.json` from hosting, shows the sign-in, and hands `app.js` the Firebase adapter. Without that config the page stays in a labelled demo mode (synthetic data). Sign-in uses Auth email and password for the seeded owner or reviewer; nothing is stored in the page.

## Pairing a phone (rules-only)
1. A reviewer or owner presses "اعرض كود ربط" on the shop screen. The browser writes `orgs/{org}/pairings/{sha256(code)}`
   (`createdBy`, `createdAt`, `expiresAt` at most 10 minutes ahead, `usedBy: null`) and draws a QR of
   `{"v":1,"org":...,"code":...,"project":...}`. The code is 32 random hex characters and is never stored, only its hash.
2. The phone scans it, refuses a QR whose project differs from the bundled config, makes its own Auth account (random email
   and password, sealed on the phone), and redeems in ONE atomic commit: `pairings/{hash}.usedBy = uid` and
   `members/{uid} = {role:'device', pairingId, joinedAt, label}`. The rules require the code unused and unexpired.
3. The owner revokes a phone by setting `revoked: true` on its member document; a revoked member counts as a non-member
   everywhere. The phone checks its own member document after each sync and shows the revoked state in Arabic.
Limit to know: with rules only there is no wrong-code rate limit. A guess has to hit a 128-bit code within 10 minutes.

### Isolated wallet-account inbox pilot

The wallet-session HTTP service requires explicit `WALLET_SESSION_MODE=pilot`. It fails
startup for either production project (`mohafzaty-41a32` or `mohafzaty-pro`), shared
projects, mismatched credentials, or an unspecified pilot user, ledger, or shop.

| Variable | Value |
| --- | --- |
| `PILOT_WALLET_PROJECT_ID` | Separate, synthetic-only wallet Firebase project |
| `PILOT_CONNECT_PROJECT_ID` | Separate, synthetic-only Connect Firebase project |
| `PILOT_WALLET_UID`, `PILOT_LEDGER_ID`, `PILOT_CONNECT_ORG_ID` | The one test user, ledger and shop |
| `WALLET_ADMIN_JSON`, `CONNECT_ADMIN_JSON` | Dedicated credentials for those test projects only; store only in the pilot host |

Confine both service identities to their test projects. The application allowlist is
not an IAM boundary; a leaked service credential must not reach production.
Seed only synthetic records and set the server-managed test mapping at
`walletPairingScopes/{walletUid}/ledgers/{ledgerId}`, including `orgId`, `connectUid`
and `role` (`owner` or `reviewer`). Set `revoked` to true to remove access.

Use the repository root with Dockerfile `/connect/Dockerfile.wallet-session` on a
separate Railway service and configure `/healthz`. A healthy server does not prove
Firebase permissions, an active test mapping, or Android capture. The HTTP service
allows browser calls from the proposed pilot origin `https://pilot.mohafzatypro.com` only.

**Do not set the production `WALLET_CAPTURE_API_ORIGIN`.** The default website and
official APK still use the production Firebase projects and cannot use this backend.
Before any online pilot, wire a clearly labeled wallet page on the pilot subdomain
and a test APK to the two test projects and the pilot origin. The official site can
link to the pilot, but do not host the two wallets on the same origin: the wallet
uses origin-wide browser storage. Keep the normal
website, existing pairing, and official APK untouched. Do not send real messages,
users, shop records, or authentic production credentials to the pilot.

#### Generate isolated client builds

Run from the repository root with a **public-config-only** JSON file (not a service-account
key) and an unused destination outside the repository:

```sh
node connect/scripts/build-isolated-pilot.cjs /path/to/pilot-public-config.json /path/to/new-pilot-output
cd /path/to/new-pilot-output/android
gradle --no-daemon assembleManualDebug
```

The JSON has three top-level properties: `wallet` and `connect` contain the two pilot
Firebase web app configs (project ID, auth domain, API key and app ID), and `apiOrigin`
is the dedicated pilot Railway HTTPS origin, or `https://pilot-api.mohafzatypro.com`.
Use only the test projects and the service you control. No production signing
environment or production client API configuration is used.

- The generated `web` directory is for a separate site at `pilot.mohafzatypro.com`.
  Do not publish it using the normal Pages workflow. Authorize that hostname in the test
  Firebase Auth projects. The app is opened at `/app/`. The copy includes no official APK,
  update manifest, production analytics or legacy cloud sync.
- The generated Android copy is debug-only, uses package
  `com.mohafzatypro.app.pilot.preview`, and cannot replace the official APK. To enable a
  verified TWA, publish an `assetlinks.json` on the pilot origin with that exact package and
  the **pilot debug** certificate; do not reuse the production certificate. A distinct install
  and origin also keep local data separate.
- The pilot Android manifest removes real SMS and notification capture. Configure a synthetic
  wallet line ending in `2222`, sufficient test drawer cash, and a nonzero commission for the receipt's ledger transaction type. Open the pilot capture settings,
  authorize the phone from the same test wallet account, and choose **إرسال عينة اختبار**.
  The fixed sample reuses its transaction reference deliberately; it parses as a received
  transfer of EGP 50. Confirm it on phone and desktop as closely together as possible and
  check for one ledger posting and its commission. Press the sample button again and recheck
  after both views sync; no second posting should appear.

The isolated Railway service can also serve the pilot web interface directly at
`https://mohafzaty-windows-production.up.railway.app/app/`. Its image builds these
files from the two **public test Web SDK configurations** in
`connect/config/railway-pilot-public.json`; service account JSON stays in Railway's
runtime variables. Only the generated app assets are served, no APKs or configuration
files, and the site's index is marked noindex. The production wallet host is not
allowed to use the pilot API. The separately built native preview still uses the
planned pilot subdomain and is not shipped by this web deployment.

For an isolated debug APK that uses the exact Railway pilot web origin, append
`--railway-android` to the generator command and use
`connect/config/railway-pilot-public.json`. The browser launcher marks this as the
pilot APK and cannot select the official package. The pilot is intentionally
synthetic: it cannot read real SMS or notifications, and its reception screen
offers one invented receipt with a fixed reference to exercise deduplication.
