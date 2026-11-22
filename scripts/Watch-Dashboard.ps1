param([int]$Port = 3211, [string]$ServerPath = '')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($ServerPath)) { $Server = Join-Path $Root 'server.mjs' } else { $Server = [IO.Path]::GetFullPath($ServerPath) }
$Base = "http://127.0.0.1:$Port"
$LogDir = Join-Path $env:LOCALAPPDATA 'TunnelDashboard'
$LogFile = Join-Path $LogDir 'dashboard-watchdog.log'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
function Log([string]$Message) { Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value ('[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'),$Message) }
function Test-Healthy {
    try {
        $health = Invoke-RestMethod -Uri "$Base/healthz" -TimeoutSec 3
        if ($null -eq $health -or $health.ok -ne $true -or $health.service -ne 'tunnel-dashboard') { return $false }
        $u = Invoke-WebRequest -Uri "$Base/ui" -UseBasicParsing -TimeoutSec 3
        return ($u.StatusCode -eq 200 -and $u.Content -match '<html')
    } catch { return $false }
}
function Test-StableHealthy {
    if (-not (Test-Healthy)) { Start-Sleep -Seconds 3; if (-not (Test-Healthy)) { return $false } }
    return $true
}
function Get-Owners {
    $ids = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
    foreach ($id in $ids) { Get-CimInstance Win32_Process -Filter "ProcessId = $id" -ErrorAction SilentlyContinue }
}
try {
    if (Test-StableHealthy) { exit 0 }
    $owners = @(Get-Owners)
    if ($owners.Count -gt 0) {
        foreach ($p in $owners) {
            $cmd = [string]$p.CommandLine
            if ([IO.Path]::GetFileName([string]$p.ExecutablePath) -ne 'node.exe' -or $cmd.IndexOf($Server,[StringComparison]::OrdinalIgnoreCase) -lt 0) {
                Log "RECOVERY BLOCKED: port $Port belongs to unrelated PID $($p.ProcessId). No process was stopped."
                exit 2
            }
        }
        foreach ($p in $owners) { Log "Dashboard API/UI failed two checks; stopping only verified Dashboard PID $($p.ProcessId)."; Stop-Process -Id $p.ProcessId -Force }
        Start-Sleep -Seconds 2
    }
    $portable = Join-Path $Root 'runtime\node.exe'
    if (Test-Path -LiteralPath $portable) { $Node = $portable } else {
        $nc = Get-Command node.exe -ErrorAction SilentlyContinue
        if (-not $nc) { $nc = Get-Command node -ErrorAction SilentlyContinue }
        if (-not $nc) { Log 'RECOVERY FAILED: Node.js not found.'; exit 3 }
        $Node = $nc.Source
    }
    Log 'Dashboard unhealthy after two checks; starting Dashboard only. Tunnel Client, Bridge, Serena and Context are not touched.'
    Start-Process -FilePath $Node -ArgumentList ('"' + $Server + '"') -WorkingDirectory (Split-Path -Parent $Server) -WindowStyle Hidden | Out-Null
    $ready = $false
    for ($i = 0; $i -lt 45; $i++) {
        Start-Sleep -Seconds 1
        if (Test-StableHealthy) { $ready = $true; break }
    }
    if ($ready) { Log 'RECOVERY SUCCESS: Dashboard API and UI are healthy. No browser tab was opened.'; exit 0 }
    Log 'RECOVERY FAILED: Dashboard did not become healthy within 45 seconds.'
    exit 4
} catch { Log ('WATCHDOG ERROR: ' + $_.Exception.Message); exit 9 }