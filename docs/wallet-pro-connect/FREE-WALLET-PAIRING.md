# Wallet pairing on Spark (candidate; not deployed)

A customer signs in to their existing Wallet account. In the Android setup screen,
they can start a direct request, approve it in their Wallet browser, and open the
app to complete it. Starting from a computer uses the one-use QR instead. The app
still requires normal Android notification permission. No new SMS signup, Cloud
Run service, billing account, or human Connect login is needed for this path.

- The Wallet UID and open ledger have a deterministic, delimiter-safe org
  document in the same default Firestore project: `qrWalletOrgs/{uid}~{ledger}`.
  A user can initialize only their own org. The technical phone credential is
  independent and sealed on Android; it isn't shown to or supplied by the owner.
- QR and direct links require a one-use high-entropy proof, checked inside the
  atomic membership creation. Direct return additionally requires the local
  Android verifier matching the browser approval's challenge; copying the
  callback link to another device cannot finish the request. Only the challenge,
  not its verifier, is sent on browser launch. A callback carries the short-lived
  issued code only in the HTTPS URL fragment. Guests cannot authorize reception.
- The new Rules fragment is generated with `node connect/scripts/build-wallet-qr-rules.cjs --fragment`.
  The complete generated Rules file is for the isolated demo emulator only.
  Review canonical live Wallet rules for wildcard overlap before applying the
  minimum fragment to the real Wallet project. Never replace the full Wallet
  Rules with the demo or Connect file. Do not alter the legacy Connect rules.
- Production feature flag remains absent until the rules and a signed compatible
  APK are in place. For the Android release build pass `WALLET_QR_DIRECT=true`.
  Enable Wallet web rendering with the `wallet-qr-only` meta set to `on` only
  after an isolated physical Android test verifies direct callback, QR, permission
  activation, receipt and current-account isolation. Verify the official signing
  certificate and a version bump independently. The Wallet release must never
  point to a test Firebase app. Android verified links only handle
  `https://mohafzatypro.com/capture-link/`.
- Existing legacy credentials, queued records and inbox data aren't migrated or
  deleted. Under the new web flag the new inbox is scoped to the Wallet project;
  the old source is a separate migration question if anyone actually uses it.
  Before rollout verify there are no existing bindings relying on old access, or
  preserve their old access during migration. Roll back via old APK/web feature
  flags without repointing any existing pending queue. Track Spark limits across
  all participating ledgers; a free plan is not unlimited.
