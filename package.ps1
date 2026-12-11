# Builds dist\Tegaki_v<version>.zip - the file to hand to other people.
# The version comes from panel\CSXS\manifest.xml (ExtensionBundleVersion).
# Run:  powershell -ExecutionPolicy Bypass -File package.ps1
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$manifest = Get-Content (Join-Path $here 'panel\CSXS\manifest.xml') -Raw
if ($manifest -notmatch 'ExtensionBundleVersion="([^"]+)"') { throw 'version not found in manifest.xml' }
$version = $Matches[1]

$dist  = Join-Path $here 'dist'
$name  = "Tegaki_v$version"
$stage = Join-Path $dist $name
$zip   = Join-Path $dist "$name.zip"

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force -Confirm:$false }
if (Test-Path $zip)   { Remove-Item $zip -Force -Confirm:$false }
New-Item -ItemType Directory -Force $stage | Out-Null

Copy-Item (Join-Path $here 'panel') (Join-Path $stage 'panel') -Recurse
Copy-Item (Join-Path $here 'install.ps1') $stage
Copy-Item (Join-Path $here 'README.md') $stage
$license = Join-Path $here 'LICENSE'
if (Test-Path $license) { Copy-Item $license $stage }
$manual = Join-Path (Join-Path $here 'docs') 'Tegaki_manual_ja.jpg'
if (Test-Path $manual) { Copy-Item $manual $stage }

# double-click installers (plain ASCII, CRLF)
$crlf = "`r`n"
$install = '@echo off' + $crlf +
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Copy' + $crlf +
    'echo.' + $crlf + 'pause' + $crlf
$uninstall = '@echo off' + $crlf +
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Uninstall' + $crlf +
    'echo.' + $crlf + 'pause' + $crlf
[IO.File]::WriteAllText((Join-Path $stage 'install.bat'), $install, [Text.Encoding]::ASCII)
[IO.File]::WriteAllText((Join-Path $stage 'uninstall.bat'), $uninstall, [Text.Encoding]::ASCII)

Compress-Archive -Path $stage -DestinationPath $zip
Remove-Item $stage -Recurse -Force -Confirm:$false
Write-Host "Built $zip"
