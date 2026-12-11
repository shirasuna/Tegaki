# Installs the Tegaki panel for the current user (Windows).
#  - puts .\panel into the per-user CEP extensions folder
#      default : as a link (no copy, edits are live - for development)
#      -Copy   : as a copy (for people who received the zip; the unzipped folder can be deleted afterwards)
#  - enables loading of unsigned CEP extensions (PlayerDebugMode) for CSXS 9-13
# Run:  powershell -ExecutionPolicy Bypass -File install.ps1 [-Copy]
#       powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
param([switch]$Uninstall, [switch]$Copy)

$ErrorActionPreference = 'Stop'
$src  = Join-Path $PSScriptRoot 'panel'
$root = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$dst  = Join-Path $root 'com.aetegaki.panel'

if (Test-Path $dst) {
    $item = Get-Item $dst -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        # remove only the link, never the files it points to
        [IO.Directory]::Delete($dst, $false)
    } else {
        # a copy made by an earlier install: only remove it if it really is this panel
        $manifest = Join-Path $dst 'CSXS\manifest.xml'
        if ((Test-Path $manifest) -and ((Get-Content $manifest -Raw) -match 'ExtensionBundleId="com\.aetegaki"')) {
            Remove-Item $dst -Recurse -Force -Confirm:$false
        } else {
            throw "$dst exists and is not a Tegaki install. Remove it by hand first."
        }
    }
}

if ($Uninstall) {
    Write-Host "Removed $dst (PlayerDebugMode was left as is)."
    exit 0
}

if (-not (Test-Path (Join-Path $src 'CSXS\manifest.xml'))) {
    throw "panel folder not found next to this script: $src"
}

New-Item -ItemType Directory -Force $root | Out-Null
if ($Copy) {
    Copy-Item $src $dst -Recurse
} else {
    New-Item -ItemType Junction -Path $dst -Target $src | Out-Null
}

foreach ($v in 9..13) {
    $key = "HKCU:\Software\Adobe\CSXS.$v"
    if (-not (Test-Path $key)) { New-Item $key -Force | Out-Null }
    Set-ItemProperty -Path $key -Name PlayerDebugMode -Value '1' -Type String
}

if ($Copy) { Write-Host "Installed (copy): $dst" } else { Write-Host "Installed (link): $dst -> $src" }
Write-Host "Restart After Effects, then open Window > Extensions > Tegaki."
