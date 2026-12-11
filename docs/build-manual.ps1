# Renders docs\manual.html to docs\Tegaki_manual_ja.jpg with headless Edge.
# Run:  powershell -ExecutionPolicy Bypass -File docs\build-manual.ps1
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
          "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge not found' }

$url = 'file:///' + ((Join-Path $here 'manual.html') -replace '\\', '/')
$png = Join-Path $env:TEMP 'tegaki_manual.png'
$jpg = Join-Path $here 'Tegaki_manual_ja.jpg'
if (Test-Path $png) { Remove-Item $png -Force -Confirm:$false }

# The page is 1600px wide; capture taller than it can be, then crop the empty rest.
$p = Start-Process -FilePath $edge -Wait -PassThru -ArgumentList @(
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--window-size=1600,5000', '--virtual-time-budget=3000', "--screenshot=$png", $url)
if (-not (Test-Path $png)) { throw 'screenshot failed' }

Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Bitmap]::FromFile($png)
try {
    # find the last row that is not the page background (#f4f5f7) by sampling a few columns
    $bg = $src.GetPixel(2, $src.Height - 1)
    $bottom = $src.Height - 1
    $cols = 40, 400, 800, 1200, 1560
    :scan for ($y = $src.Height - 1; $y -ge 0; $y -= 2) {
        foreach ($x in $cols) {
            if ($src.GetPixel($x, $y).ToArgb() -ne $bg.ToArgb()) { $bottom = $y; break scan }
        }
    }
    $h = [Math]::Min($src.Height, $bottom + 64)
    $rect = New-Object System.Drawing.Rectangle 0, 0, $src.Width, $h
    $crop = $src.Clone($rect, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
        $ep = New-Object System.Drawing.Imaging.EncoderParameters 1
        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]92)
        $crop.Save($jpg, $codec, $ep)
    } finally { $crop.Dispose() }
} finally { $src.Dispose() }
Remove-Item $png -Force -Confirm:$false
Write-Host "Built $jpg ($($rect.Width) x $($rect.Height))"
