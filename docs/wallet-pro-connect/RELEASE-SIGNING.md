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
the update as required.

## The manifest, exactly
```json
{
  "schema": 1,
  "versionCode": 2,
  "versionName": "1.1.0",
  "apkUrl": "https://mohafzatypro.com/app/mohafzaty-pro-1.1.0.apk",
  "sha256": "<64 hex characters of that exact APK>",
  "sizeBytes": 12345678,
  "publishedAt": "2026-12-01T10:00:00Z",
  "minSupportedVersionCode": 0,
  "notes": {
    "2": {
      "ar": "مراجعة وتأكيد المعاملات من الموبايل\nتحديث من داخل التطبيق\nإشعار لما تنزل نسخة جديدة",
      "en": "Review and confirm transactions on the phone\nIn-app update\nNotification when a new build is published"
    }
  }
}
```
- `notes` is keyed by `versionCode` so an older phone can be told what changed in the build it is being offered. The app
  shows `notes[versionCode].ar` and falls back to `en`; a flat `notes.ar` / `notes.en` is still read, so a manifest written
  before this change keeps working. One change per line: each line is rendered as a bullet under "ما الجديد".
- Keep `schema` at 1. Any other value makes the app ignore the whole manifest.
- `apkUrl` must stay under `https://mohafzatypro.com/`; the app refuses any other host and never takes a URL from a page.
- `sha256` must be of the exact file at `apkUrl`. The download is checked against it and deleted on a mismatch.
- Publishing: upload the signed APK, put its real sha256 and size in latest.json, raise `versionCode`, add a `notes` entry
  for the new code. Nothing else changes.

## In-app update (from build 1.1.0)
The person updates from inside the app: the update card downloads the APK, checks the sha256 against the manifest, and hands
the file to Android's own installer through a FileProvider URI (`REQUEST_INSTALL_PACKAGES`). A file that does not match is
deleted and never reaches the installer, and the hash is checked again at the moment of the hand-off. Android still refuses
any APK not signed with the same key as the installed app (fingerprint above), which is the protection that matters.

The first install stays manual. Android asks once for "install unknown apps" for this app; the app opens that screen when it
is missing and the person taps install again.

## Telling the person
- A notification the first time a build sees a newer `versionCode`, with the notes as the body. Tapping it opens the setup
  screen; the update card there carries the install button.
- The same update card on the phone review screen, so an open app shows "ما الجديد" without hunting for a settings page.
