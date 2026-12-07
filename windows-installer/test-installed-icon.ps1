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
$p = Start-Process -FilePath $installer[0].FullName -ArgumentList '/S' -PassThru -Wait
if ($p.ExitCode -ne 0) { throw "Installation failed with exit code $($p.ExitCode)" }

$product = (Get-Content -Raw -Encoding UTF8 package.json | ConvertFrom-Json).productName
$wsh = New-Object -ComObject WScript.Shell
$installed = @()
foreach ($folder in @('DesktopDirectory', 'Programs')) {
    $root = [Environment]::GetFolderPath($folder)
    $shortcut = Join-Path $root "$product.lnk"
    if (-not (Test-Path -LiteralPath $shortcut)) { throw "Missing shortcut: $shortcut" }
    $target = $wsh.CreateShortcut($shortcut).TargetPath
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Invalid shortcut target: $target" }
    if ((Get-IconFingerprint $target) -eq $defaultIcon) { throw 'Installed EXE still uses the default Electron icon' }
    $installed += $target
}
if ($installed[0] -ne $installed[1]) { throw 'The two shortcuts target different executables' }
Write-Host 'Verified the installed desktop and Start Menu shortcuts and executable icon.'
