# Google Play web release checks

This patch only stages shared web guidance and an email request entry point. It does not publish to Play, alter the website APK, change Firebase permissions, or execute a deletion.

Before listing the Play deletion URL `https://mohafzatypro.com/privacy#delete-account`:

1. Confirm ownership, access and monitoring of the existing support mailbox. Confirm a request made without installing or signing into the app reaches it, using synthetic test identities. Do not require passwords, one-time codes, screenshots of financial details, or transaction text. Verify account ownership using an authenticated, auditable process before any deletion; contact details supplied by the requester alone do not prove ownership.
2. In a separately configured synthetic environment, exercise password and Google sign-in (also phone/Apple if enabled on Play). Seed test ledger documents, connected-device membership and inbox/private blocks. Check the owner-managed deletion procedure covers associated cloud data, tenant ownership/membership, and device revocation; confirm outstanding queues cannot sync again. Never run this test against a production account or delete a shared ledger based on a member's request.
3. Check any retention exceptions against actual operations. Verify the user-facing wording and Data safety declaration against those results, not assumptions that deleting Firebase Auth cascades. The existing password-only direct delete is unchanged and its Connect cleanup isn't certified by this patch.
4. Once Google issues the **Play app signing** SHA-256 fingerprint, update the Digital Asset Links association for `com.mohafzatypro.app.play` only, keep the live website APK entries, and test a Play-installed build. Test Play-only and co-installed use, QR on a second screen, the native permission disclosure and denial path, receipt arrival in the inbox before confirmation, duplicate handling, disabling and revoking permissions.
