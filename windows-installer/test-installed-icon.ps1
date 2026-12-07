$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function Get-IconFingerprint([string]$Executable) {
    $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($Executable)
    if ($null -eq $icon) { throw "No executable icon: $Executable" }
    try {
        $bitmap = $icon.ToBitmap()
        $buffer = [System.IO.MemoryStream]::new()
        try {
            $bitmap.Save($buffer, [System.Drawing.Imaging.ImageFormat]::Png)
            $buffer.Position = 0
            (Get-FileHash -InputStream $buffer -Algorithm SHA256).Hash
        } finally {
            $bitmap.Dispose()
            $buffer.Dispose()
        }
    } finally {
        $icon.Dispose()
    }
}

$installer = @(Get-ChildItem -LiteralPath dist -Filter '*.exe' -File)
if ($installer.Count -ne 1) { throw 'Expected exactly one Windows installer' }
$defaultExe = (Resolve-Path 'node_modules/electron/dist/electron.exe').Path
$defaultIcon = Get-IconFingerprint $defaultExe
if ((Get-IconFingerprint $installer[0].FullName) -eq $defaultIcon) {
    throw 'Installer still uses the default Electron icon'
}
$product = (Get-Content -Raw -Encoding UTF8 package.json | ConvertFrom-Json).productName
$installDir = Join-Path $env:LOCALAPPDATA 'MohafzatyIconSmoke'
$target = Join-Path $installDir "$product.exe"
# NSIS requires /D last and without quotes, even when the chosen path has spaces.
$p = Start-Process -FilePath $installer[0].FullName -ArgumentList "/S /D=$installDir" -PassThru -Wait
if ($p.ExitCode -ne 0) { throw "Installation failed with exit code $($p.ExitCode)" }
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Missing installed EXE: $target" }
if ((Get-IconFingerprint $target) -eq $defaultIcon) { throw 'Installed EXE still uses the default Electron icon' }

foreach ($folder in @('DesktopDirectory', 'Programs')) {
    $root = [Environment]::GetFolderPath($folder)
    $shortcut = Join-Path $root "$product.lnk"
    if (-not (Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw "Missing shortcut: $shortcut" }
    $bytes = [IO.File]::ReadAllBytes($shortcut)
    # Inspect the Unicode link data; WScript.Shell can return an empty TargetPath on hosted runners.
    $even = [Text.Encoding]::Unicode.GetString($bytes)
    $odd = [Text.Encoding]::Unicode.GetString($bytes, 1, $bytes.Length - 1)
    if (-not ($even.Contains($target) -or $odd.Contains($target))) {
        throw "Shortcut does not reference the installed EXE: $shortcut"
    }
}
Write-Host 'Verified the installed desktop and Start Menu shortcuts and executable icon.'
