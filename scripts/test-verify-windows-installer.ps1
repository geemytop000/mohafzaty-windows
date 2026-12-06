$ErrorActionPreference = 'Stop'
$verifier = Join-Path $PSScriptRoot 'verify-windows-installer.ps1'
$fixture = Join-Path ([System.IO.Path]::GetTempPath()) ("wallet-test-" + [Guid]::NewGuid() + '.exe')
Set-Content -LiteralPath $fixture -Value 'Mock EXE for policy checks, not executable.'
function Assert-Rejected([string]$ExpectedMessage, [scriptblock]$Action) {
    try { & $Action | Out-Null }
    catch {
        if ($_.Exception.Message -notlike "*$ExpectedMessage*") { throw }
        return
    }
    throw "Unexpected acceptance: $ExpectedMessage"
}
try {
    $policy = @{status = 'Valid'; type = 'Authenticode'; subject = 'CN=Test Wallet Publisher'; timestamped = $true; thumb = 'a' * 40}
    $expected = $policy.subject
    $mock = {
        param([string]$LiteralPath)
        [pscustomobject]@{
            Status = $policy.status
            SignatureType = $policy.type
            SignerCertificate = [pscustomobject]@{ Subject = $policy.subject; Thumbprint = $policy.thumb }
            TimeStamperCertificate = if ($policy.timestamped) { [pscustomobject]@{ Subject = 'CN=Test Timestamp Provider' } }
        }
    }.GetNewClosure()
    Set-Item Function:\Get-AuthenticodeSignature $mock
    $record = & $verifier -Path $fixture -ExpectedSignerSubject $expected -ExpectedSignerThumbprint $policy.thumb | ConvertFrom-Json
    if ($record.sha256 -notmatch '^[a-f0-9]{64}$' -or $record.signerSubject -ne $expected) { throw 'Missing validation record.' }
    foreach ($statusToReject in @('NotSigned','HashMismatch','NotTrusted')) {
        $policy.status = $statusToReject
        Assert-Rejected 'valid embedded Authenticode' { & $verifier -Path $fixture -ExpectedSignerSubject $expected }
    }
    $policy.status = 'Valid'
    $policy.type = 'Catalog'
    Assert-Rejected 'valid embedded Authenticode' { & $verifier -Path $fixture -ExpectedSignerSubject $expected }
    $policy.type = 'Authenticode'
    Assert-Rejected 'approved Windows release publisher' { & $verifier -Path $fixture -ExpectedSignerSubject 'CN=Different Publisher' }
    Assert-Rejected 'approved thumbprint' { & $verifier -Path $fixture -ExpectedSignerSubject $expected -ExpectedSignerThumbprint ('b' * 40) }
    $policy.timestamped = $false
    Assert-Rejected 'trusted signing timestamp' { & $verifier -Path $fixture -ExpectedSignerSubject $expected }
    Write-Host 'PASS: signed installer release policy fixtures.'
} finally {
    Remove-Item -LiteralPath $fixture -ErrorAction SilentlyContinue
}
