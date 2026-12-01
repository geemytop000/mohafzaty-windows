# Release signing

The release APK is signed with one long-lived key. Android only installs an update over an installed app
when the new APK has the same package id and is signed with the same key, so losing the key means nobody
can update in place, ever. The key itself never lives in git.

## Identity (public, safe to share)
- Alias: `mohafzaty-release` (PKCS12 keystore, RSA 4096, SHA384withRSA)
- Valid until 2054-04-18
- Certificate SHA-256 fingerprint:
  `10:E6:50:1A:A0:A5:6D:2B:67:C2:C1:5D:6C:B8:D4:EF:FF:8C:6E:F0:E7:2A:1B:6A:02:39:12:1E:7D:8E:99:93`

Check any release APK against it with `apksigner verify --print-certs app-release.apk`; the SHA-256 line must
match. If it does not, do not publish it.

## Where things are
- Keystore (base64 text) and its password are two vault entries ("Mohafzaty release keystore (base64)" and
  "... password"). The same password protects the store and the key.
- Mohamed holds one exported copy of both, kept outside this project.
- The build reads four environment variables (`ANDROID_KEYSTORE_PATH`, `ANDROID_STORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`). `android/app/build.gradle` already reads them; nothing secret is
  committed.

## Build steps
1. Write the keystore and password into private temp files from the vault, outside the repo.
2. Export the four variables for that one command, then `gradle assembleManualRelease`.
3. `apksigner verify --print-certs` and compare with the fingerprint above.
4. Delete the temp files.

## Notes
- The debug build uses the package id `com.mohafzatypro.app.preview`; it can never update into the release
  build. The first release install is a fresh install.
- A private key leaking means publishing a new key under a new package id. There is no revocation for an APK
  signing key outside Play.

## Update check
The app reads `https://mohafzatypro.com/app/latest.json` (site/app/latest.json). It offers an update only when `schema` is 1,
`versionCode` is above the installed one, `sha256` is 64 hex characters and not all zeros (all zeros is the "nothing
published" placeholder), and `apkUrl` is https on mohafzatypro.com. `minSupportedVersionCode` above the installed code marks
the update as required. The app never downloads or installs by itself: the button opens the link in the browser, and Android
installs only an APK signed with the same key (fingerprint above). Publish a release by uploading the signed APK, putting its
real sha256 in latest.json, and raising `versionCode`.
