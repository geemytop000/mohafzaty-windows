# Firebase setup for Mohafzaty Pro Connect

Everything in the repo is ready except the account-side actions. This doc lists exactly what someone
does in the Firebase console, in order, and marks which steps need Mohamed's Google login and which
need billing.

Legend: **[login]** needs his Google account in the console (or a service-account key he creates).
**[billing]** requires upgrading the project to the Blaze (pay-as-you-go) plan.

## 1. Create the project [login]
console.firebase.google.com → Add project → name it (e.g. `mohafzaty-pro`). Google Analytics can be
skipped. No billing needed.

## 2. Set the project id in the repo
- `connect/firebase/.firebaserc`: replace `YOUR_PROJECT_ID`.
- `connect/config/firebase.client.json`: fill `projectId`, `apiKey`, `authDomain`, `appId`,
  `functionsBase` (from step 4). These values identify the project to the SDK and are not secrets.
- Rebuild the Android assets afterwards: `cd connect && node build-android-assets.js`, then rebuild the APK.

## 3. Enable Firestore [login]
Build → Firestore Database → Create database → Native mode → location `europe-west1` (closest to Egypt
with function support). Free on the Spark plan within quota.

## 4. Enable Authentication + register the web app [login]
- Build → Authentication → Sign-in method → enable **Email/Password**.
- Project settings → Your apps → Web app → register → copy the config values into
  `connect/config/firebase.client.json` (step 2).

## 5. Install the CLI and log in [login]
`npm i -g firebase-tools && firebase login` — on whoever's machine will deploy (his, or ours with his
session).

## 6. Deploy rules and indexes
`cd connect/firebase && firebase deploy --only firestore`
No billing needed.

## 7. Deploy the functions [billing]
`firebase deploy --only functions`
**Cloud Functions require the Blaze plan.** The console will ask to attach a billing account — this is
the one step that needs his card. Expected cost at pilot volume is effectively zero (2M invocations/month
free even on Blaze), but the plan upgrade itself is mandatory.
The scheduled retention purge (`purgeExpired`, daily 03:00 Africa/Cairo) also needs Blaze.

## 8. (Optional) Host the review UI
`firebase deploy --only hosting` serves `connect/ui`. Free on Spark. The UI then uses
`ui/firebaseApi.js` (same interface as the pilot `ui/api.js`) with the config from step 2.

## 9. Seed the org [login, via service account]
- Console → Project settings → Service accounts → Generate new private key → save the JSON locally.
- `export GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json GCLOUD_PROJECT=<project-id>`
- `cd connect && node scripts/seed-demo.js --org demo --owner-email <his-email> --device-label "Mohamed phone"`
- The script prints the owner/reviewer passwords and the device token **once**. The device token goes
  into the app's setup screen (الاستقبال التلقائي → ربط الخادم: endpoint =
  `https://europe-west1-<project-id>.cloudfunctions.net`, token = the printed token).

## 10. Verify
- Phone: send a wallet SMS (or wait for one) → it should leave the queue (`اتبعتت للسيرفر` counter).
- Console → Firestore: `orgs/demo/items` shows the record; `audit` shows `submit` (and `auto_commit`
  when auto-save allows).
- Rules check: `cd connect && npm run test:firebase` runs the same rules against the local emulator.

## What stays manual
- Billing upgrade (step 7) is his decision and his card.
- Passwords and the device token are shown once by the seed script; treat them like any secret.
- CSV export is not yet ported to the Firebase backend (the local pilot server still has it).
