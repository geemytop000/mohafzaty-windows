# Android update announcement
The release app includes its installed integer version in the wallet launch URL. The wallet compares it to the uncached official manifest and shows a nonblocking, Arabic announcement in the ledger. Android system notifications and installer verification are independent and unchanged. The button opens the existing native update card, not the APK URL. This component does not set a real release or create release notes.

## Two-version acceptance
- On an Android test phone, install a preview build of version N with the notice and use a controlled preview web origin serving the matching frontend (no customer records). Serve a valid fixture manifest for N+1 and its own Arabic release notes. Ensure the system update notification permission is off; open the wallet from the launcher, see the notice, tap «تحديث», and confirm the existing update card is in view. Test navigation back. In a production acceptance run only use a verified production-signed APK.
- On N+1 the notice should not appear for the same manifest. Also check offline, «مش دلوقتي», and a later valid manifest. Ensure desktop and mobile-browser-only launches do not show the notice.
- Fixture manifests and preview APKs never replace the official manifest or APK.
- Unit verification: `node --test scripts/test-wallet-update-notice.cjs`.
