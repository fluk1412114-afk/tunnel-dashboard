param([switch]$Restart)

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$Node = $env:NODE_EXE
$Server = Join-Path $Root 'server.mjs'
$Port = 3211
$Base = "http://127.0.0.1:$Port"
$LogDirectory = Join-Path $env:LOCALAPPDATA 'TunnelDashboard'
New-Item -ItemType Directory -Force -Path $LogDirectory | Out-Null
$RunStamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$StdoutLog = Join-Path $LogDirectory "dashboard-startup-$RunStamp.stdout.log"
$StderrLog = Join-Path $LogDirectory "dashboard-startup-$RunStamp.stderr.log"
$serverProcess = $null
$script:LastReadyError = 'Readiness check has not run.'
$ReadinessTimeoutSeconds = 5
$ReadinessRequestTimeoutSeconds = 2

if (-not $Node -or -not (Test-Path -LiteralPath $Node -PathType Leaf)) {
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCommand) { $nodeCommand = Get-Command node -ErrorAction SilentlyContinue }
    if ($nodeCommand) { $Node = $nodeCommand.Source }
}
if (-not $Node -or -not (Test-Path -LiteralPath $Node -PathType Leaf)) { throw 'Node.js executable was not found.' }
if (-not (Test-Path -LiteralPath $Server -PathType Leaf)) { throw "Dashboard entry point is missing: $Server" }
$Node = (Resolve-Path -LiteralPath $Node).Path
$Server = (Resolve-Path -LiteralPath $Server).Path

function Get-DashboardPortOwners {
    $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    foreach ($ownerId in @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)) {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerId" -ErrorAction SilentlyContinue
        if ($proc) { [pscustomobject]@{ ProcessId=[int]$ownerId; ExecutablePath=[string]$proc.ExecutablePath; CommandLine=[string]$proc.CommandLine } }
    }
}
function Test-ThisDashboardProcess($Owner) {
    if (-not $Owner.ExecutablePath -or -not $Owner.CommandLine) { return $false }
    $sameNode = [string]::Equals([IO.Path]::GetFileName($Owner.ExecutablePath), 'node.exe', [StringComparison]::OrdinalIgnoreCase)
    if (-not $sameNode) { return $false }
    $command = $Owner.CommandLine.Replace('"', '')
    if ($command.IndexOf($Server, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
    # Older launchers passed the relative entry name; confirm ownership through the PID reported by its health endpoint.
    if ($command -notmatch '(?i)(^|[\\/ ])server\.mjs(\s|$)') { return $false }
    try {
        $health = Invoke-RestMethod -Uri "$Base/healthz" -TimeoutSec $ReadinessRequestTimeoutSeconds -ErrorAction Stop
        return ($health.service -eq 'tunnel-dashboard' -and [int]$health.pid -eq [int]$Owner.ProcessId)
    } catch {
        try {
            $legacy = Invoke-RestMethod -Uri "$Base/api/status" -TimeoutSec $ReadinessRequestTimeoutSeconds -ErrorAction Stop
            return ($null -ne $legacy.startupStage -and $null -ne $legacy.connectionState -and $legacy.profile -eq 'remote-mcp')
        } catch { return $false }
    }
}
function Test-DashboardHttpReady {
    try {
        $isHealthy = $false
        try {
            $health = Invoke-RestMethod -Uri "$Base/healthz" -TimeoutSec $ReadinessRequestTimeoutSeconds -ErrorAction Stop
            $isHealthy = ($null -ne $health -and $health.ok -eq $true -and $health.service -eq 'tunnel-dashboard')
        } catch {
            # Backward compatibility with Dashboard versions that expose only /api/status.
            $legacy = Invoke-RestMethod -Uri "$Base/api/status" -TimeoutSec $ReadinessRequestTimeoutSeconds -ErrorAction Stop
            $isHealthy = ($null -ne $legacy.startupStage -and $null -ne $legacy.connectionState -and $legacy.profile -eq 'remote-mcp')
        }
        if (-not $isHealthy) {
            $script:LastReadyError = 'Dashboard health endpoint returned an unexpected response.'
            return $false
        }
        $ui = Invoke-WebRequest -Uri $Base -TimeoutSec $ReadinessRequestTimeoutSeconds -UseBasicParsing
        if ($ui.StatusCode -ne 200 -or $ui.Content -notmatch '<html') {
            $script:LastReadyError = "UI health check failed. HTTP $($ui.StatusCode); HTML=$($ui.Content -match '<html')."
            return $false
        }
        $script:LastReadyError = ''
        return $true
    } catch {
        $script:LastReadyError = $_.Exception.Message
        return $false
    }
}
function Get-StartupLogTail([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return '(not created)' }
    return ((Get-Content -LiteralPath $Path -Tail 30 -ErrorAction SilentlyContinue) -join [Environment]::NewLine)
}

$owners = @(Get-DashboardPortOwners)
if ($owners.Count -gt 0) {
    $ours = @($owners | Where-Object { Test-ThisDashboardProcess $_ })
    if ($ours.Count -eq 0 -or $ours.Count -ne $owners.Count) {
        $details = ($owners | ForEach-Object { "PID $($_.ProcessId): $($_.ExecutablePath) $($_.CommandLine)" }) -join [Environment]::NewLine
        throw "Port $Port is occupied by another or mixed process owner; refusing to interfere.`n$details"
    }
    if ($Restart) {
        foreach ($owner in $ours) {
            $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($owner.ProcessId)" -ErrorAction SilentlyContinue
            if (-not $current -or -not (Test-ThisDashboardProcess ([pscustomobject]@{ ProcessId=[int]$current.ProcessId; ExecutablePath=[string]$current.ExecutablePath; CommandLine=[string]$current.CommandLine }))) {
                throw "Dashboard PID $($owner.ProcessId) changed identity during restart; refusing to stop it."
            }
            Stop-Process -Id $owner.ProcessId -Force -ErrorAction Stop
        }
        $stopTimer = [Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 200
            $remaining = @(Get-DashboardPortOwners)
            if ($remaining.Count -eq 0) { break }
            if (@($remaining | Where-Object { Test-ThisDashboardProcess $_ }).Count -eq 0) {
                throw 'Port became occupied by a different process during Dashboard restart; refusing to interfere.'
            }
        } while ($stopTimer.Elapsed.TotalSeconds -lt 15)
        $stopTimer.Stop()
        if (@(Get-DashboardPortOwners).Count -gt 0) { throw "Dashboard did not release port $Port within 15 seconds; no replacement process was launched." }
        $serverProcess = Start-Process -FilePath $Node -ArgumentList ('"' + $Server + '"') -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $StdoutLog -RedirectStandardError $StderrLog -PassThru
    }
} else {
    $serverProcess = Start-Process -FilePath $Node -ArgumentList ('"' + $Server + '"') -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $StdoutLog -RedirectStandardError $StderrLog -PassThru
}

$ready = $false
$readinessTimer = [Diagnostics.Stopwatch]::StartNew()
while ($readinessTimer.Elapsed.TotalSeconds -lt $ReadinessTimeoutSeconds) {
    if (Test-DashboardHttpReady) { $ready = $true; break }
    if ($readinessTimer.Elapsed.TotalSeconds -ge $ReadinessTimeoutSeconds) { break }
    Start-Sleep -Milliseconds 100
}
$readinessTimer.Stop()
if (-not $ready) {
    $processState = 'Existing Dashboard process or process state unavailable.'
    if ($serverProcess) {
        $serverProcess.Refresh()
        $processState = if ($serverProcess.HasExited) { "Launched Node process exited with code $($serverProcess.ExitCode)." } else { "Launched Node process is still running (PID $($serverProcess.Id))." }
    }
    $diagnostic = @(
        "Last readiness check: $script:LastReadyError",
        $processState,
        "Node stdout log: $StdoutLog",
        (Get-StartupLogTail $StdoutLog),
        "Node stderr log: $StderrLog",
        (Get-StartupLogTail $StderrLog)
    ) -join [Environment]::NewLine
    throw "Dashboard health/UI did not become ready on $Base within $ReadinessTimeoutSeconds seconds. Browser was not opened.`n$diagnostic"
}
$TrayScript = Join-Path $PSScriptRoot 'TunnelDashboard-Tray.ps1'
$AppDataRoot = if ($env:APPDATA) { $env:APPDATA } else { Join-Path $env:USERPROFILE 'AppData\Roaming' }
$TrayPreference = Join-Path (Join-Path $AppDataRoot 'TunnelDashboard') 'tray-enabled.txt'
$TrayEnabled = $false
if (Test-Path -LiteralPath $TrayPreference -PathType Leaf) {
    $TrayEnabled = ([string](Get-Content -LiteralPath $TrayPreference -Raw -ErrorAction SilentlyContinue)).Trim() -eq 'true'
}
if ($TrayEnabled -and (Test-Path -LiteralPath $TrayScript -PathType Leaf)) {
    Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-STA','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('"' + $TrayScript + '"')) -WindowStyle Hidden | Out-Null
    Write-Output 'System Tray controller started (enabled in Dashboard settings).'
} else {
    Write-Output 'System Tray controller skipped (opt-in setting is disabled).'
}
Start-Process $Base
Write-Output "Dashboard is healthy: $Base"
Write-Output 'Opened Tunnel Dashboard in the default web browser.'