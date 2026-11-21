$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
$Watch = Join-Path $PSScriptRoot 'Watch-Dashboard.ps1'
$LogDir = Join-Path $env:LOCALAPPDATA 'TunnelDashboard'
$LogFile = Join-Path $LogDir 'dashboard-watchdog.log'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
while ($true) {
    try {
        & (Join-Path $PSHOME 'powershell.exe') -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $Watch
        $code = $LASTEXITCODE
        if ($code -ne 0) {
            Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value ('[{0}] Watchdog check/recovery exited with code {1}.' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'),$code)
        }
    } catch {
        Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value ('[{0}] Watchdog loop error: {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'),$_.Exception.Message)
    }
    Start-Sleep -Seconds 20
}
