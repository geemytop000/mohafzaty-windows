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

### Wallet-account inbox session

On Railway, use a separate service with the repository root as its build context and
`/connect/railway.wallet-session.toml` as its config file path. For another HTTPS host, use
`connect/Dockerfile.wallet-session` from the repository root, or run `npm ci --omit=dev`
and `npm run start:wallet-session` from `connect`.
Set `WALLET_ADMIN_JSON` and `CONNECT_ADMIN_JSON` with the service credentials for
`mohafzaty-41a32` and `mohafzaty-pro`, respectively. The service accepts browser requests from
`https://mohafzatypro.com`. Set the site's `wallet-inbox-endpoint` meta tag to the HTTPS service
origin when the service and associated Connect Firestore rules are live.

For each enabled ledger, the Connect project's server-managed
`walletPairingScopes/{walletUid}/ledgers/{ledgerId}` document must contain the Connect shop's
`orgId`, existing reviewer's `connectUid`, and `role` set to `owner` or `reviewer`.
Firestore rechecks this mapping and the shop membership on each protected request. Set
`revoked` to `true` on the mapping to remove access. This enables inbox review from the wallet
page on desktop and mobile. The production Pages and APK workflows take the same HTTPS origin from the repository variable
`WALLET_CAPTURE_API_ORIGIN`. For a local Android build, set the environment variable of that name.
The capture setup screen opens a one-time authorization request in the wallet on the phone.
Only the originating app can redeem the approval. Its background session can submit captures
and read its own item summaries, and Firestore rechecks the enabled ledger and membership.
Set Firestore's TTL policy on `walletCaptureGrants.expiresAt` for cleanup. Expiry is also enforced
during redemption. When migrating a phone, send any unsent records before changing the capture
session because queued records are kept under the binding that captured them.
