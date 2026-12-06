[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$ExpectedSignerSubject,
    [ValidatePattern('^[a-fA-F0-9]{40}$')][string]$ExpectedSignerThumbprint
)

$ErrorActionPreference = 'Stop'
$file = Get-Item -LiteralPath $Path
if ($file -isnot [System.IO.FileInfo] -or $file.Extension -ne '.exe') {
    throw 'Expected a Windows installer file ending in .exe.'
}
$initialHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
$signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or -not $signature.SignerCertificate) {
    throw "Expected a valid embedded Authenticode signature; status: $($signature.Status)."
}
if (-not [string]::Equals($signature.SignerCertificate.Subject, $ExpectedSignerSubject, [StringComparison]::Ordinal)) {
    throw 'The signer certificate does not match the approved Windows release publisher.'
}
if ($ExpectedSignerThumbprint -and $signature.SignerCertificate.Thumbprint -ine $ExpectedSignerThumbprint) {
    throw 'The signer certificate does not match the approved thumbprint.'
}
if (-not $signature.TimeStamperCertificate) {
    throw 'Expected a trusted signing timestamp.'
}
if ($initialHash -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
    throw 'The installer changed during verification.'
}
[ordered]@{
    file = $file.Name
    sha256 = $initialHash.ToLowerInvariant()
    signerSubject = $signature.SignerCertificate.Subject
    signerThumbprint = $signature.SignerCertificate.Thumbprint
    timestampSigner = $signature.TimeStamperCertificate.Subject
} | ConvertTo-Json
