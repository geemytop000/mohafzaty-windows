# Windows installer release signing

The existing Windows workflow produces test artifacts. Do not point the live download page at them. Obtain a publicly trusted Windows code-signing identity in the owner's name (or the verified eligible organization). Keep the key in the signing provider or hardware token. Do not upload keys, password-protected certificate bundles or tokens to the repository or send them in chat. A self-signed certificate or the Android signing key is not a replacement.

For a release, configure the approved Windows signer with the build tooling so the application executable and the installer are signed, with a trusted timestamp. Verify both artifacts on a clean Windows runner. Supply the expected publisher certificate subject (full subject DN) from an independently approved signing profile, not from the candidate installer. Optionally also pin the signer certificate thumbprint when the provider uses a fixed certificate.

```powershell
./scripts/verify-windows-installer.ps1 -Path './dist/Mohafzaty-Pro-Setup.exe' -ExpectedSignerSubject '<approved subject DN>'
```

The script returns the SHA-256 of the exact verified file. For the public release, pin that digest, test installation and login on Windows using a test account, and then verify that the byte-for-byte file from the official download URL matches the verified artifact. The signing gate does not create a certificate, sign code, deploy anything, or guarantee that SmartScreen never warns.
