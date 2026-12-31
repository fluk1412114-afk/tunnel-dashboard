$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$native = (Resolve-Path .\td-native-capture.exe).Path
$baseline = (Resolve-Path .\baseline-gdiplus.ps1).Path
$nativeRuns = @(); $baselineRuns = @()
for ($i = 1; $i -le 9; $i++) {
    foreach ($engine in @('Native', 'GDIPlus')) {
        if ($engine -eq 'Native') { $output = & $native }
        else { $output = & powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $baseline }
        $line = ($output | Out-String).Trim()
        if ($LASTEXITCODE -ne 0) { throw "$engine failed: $line" }
        if ($engine -eq 'Native') {
            if ($line -notmatch '^CAPTURE_OK,1920,1080,8294400,10,(\d+),(\d+)$') { throw "Native invalid result: $line" }
            $nativeRuns += [pscustomobject]@{Run=$i;Engine=$engine;ElapsedUs=[double]$Matches[1]}
        } else {
            if ($line -notmatch '^GDI_PLUS_OK,1920,1080,10,(\d+)$') { throw "GDI+ invalid result: $line" }
            $baselineRuns += [pscustomobject]@{Run=$i;Engine=$engine;ElapsedUs=[double]$Matches[1]}
        }
    }
}
$all = @($nativeRuns) + @($baselineRuns)
$all | Sort-Object Run,Engine | Select-Object Run,Engine,@{n='CaptureMs';e={[math]::Round($_.ElapsedUs/1000,3)}} | Format-Table -AutoSize
$n = @($nativeRuns | Select-Object -ExpandProperty ElapsedUs | Sort-Object)
$g = @($baselineRuns | Select-Object -ExpandProperty ElapsedUs | Sort-Object)
$nm = $n[4]; $gm = $g[4]
Write-Output ("MEDIAN native capture-only 10 frames: {0} ms ({1} FPS)" -f [math]::Round($nm/1000,3),[math]::Round(10000000/$nm,2))
Write-Output ("MEDIAN GDI+ capture-only 10 frames:  {0} ms ({1} FPS)" -f [math]::Round($gm/1000,3),[math]::Round(10000000/$gm,2))
Write-Output ("GDI+ / Native ratio: {0}x" -f [math]::Round($gm/$nm,2))
