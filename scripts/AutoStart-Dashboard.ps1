param(
    [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$server = Join-Path $root 'server.mjs'
$port = 3211
$base = 'http://127.0.0.1:3211'
$logDirectory = Join-Path $env:LOCALAPPDATA 'TunnelDashboard'
$logFile = Join-Path $logDirectory 'autostart.log'

New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null

function Write-AutoStartLog([string]$Message) {
    $line = '[{0}] {1}{2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $Message, [Environment]::NewLine
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
}

function Test-DashboardHealth {
    try {
        $health = Invoke-RestMethod -Uri "$base/healthz" -TimeoutSec 3
        return ($health.ok -eq $true -and $health.service -eq 'tunnel-dashboard')
    } catch { return $false }
}

function Get-DashboardStatus {
    try {
        $value = Invoke-RestMethod -Uri "$base/api/status" -TimeoutSec 15
        if ($null -eq $value -or
            $value.PSObject.Properties.Name -notcontains 'setupRequired' -or
            $value.PSObject.Properties.Name -notcontains 'running') { return $null }
        return $value
    } catch { return $null }
}

try {
    if (-not (Test-Path -LiteralPath $server -PathType Leaf)) { throw "Dashboard entry point is missing: $server" }

    # Prefer the portable runtime; use the supplied/system path only as a fallback.
    $portableNode = Join-Path $root 'runtime\node.exe'
    if (Test-Path -LiteralPath $portableNode -PathType Leaf) {
        $NodePath = (Resolve-Path -LiteralPath $portableNode).Path
    } elseif (-not $NodePath -or -not (Test-Path -LiteralPath $NodePath -PathType Leaf)) {
        $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
        if (-not $nodeCommand) { $nodeCommand = Get-Command node -ErrorAction SilentlyContinue }
        if ($nodeCommand) { $NodePath = $nodeCommand.Source }
    }

    if (-not $NodePath -or -not (Test-Path -LiteralPath $NodePath -PathType Leaf)) {
        Write-AutoStartLog 'ERROR: Node.js executable not found; Dashboard was not started.'
        exit 10
    }

    $NodePath = (Resolve-Path -LiteralPath $NodePath).Path
    Write-AutoStartLog "Starting/checking Dashboard. Node=$NodePath"

    # Check the lightweight server/UI health separately from the slower aggregate status API.
    $healthReady = Test-DashboardHealth
    $status = if ($healthReady) { Get-DashboardStatus } else { $null }
    if (-not $healthReady) {
        $listener = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
        if ($listener.Count -gt 0) {
            $owners = @($listener | Select-Object -ExpandProperty OwningProcess -Unique)
            Write-AutoStartLog ("Port $port is occupied but Dashboard health check failed. No second process started. PID(s): " + ($owners -join ','))
            exit 11
        }

        Start-Process -FilePath $NodePath -ArgumentList ('"' + $server + '"') -WorkingDirectory $root -WindowStyle Hidden | Out-Null
        Write-AutoStartLog 'Dashboard process launched; waiting for lightweight health endpoint.'
        $healthDeadline = [DateTime]::UtcNow.AddSeconds(120)
        while ([DateTime]::UtcNow -lt $healthDeadline) {
            if (Test-DashboardHealth) { $healthReady = $true; break }
            Start-Sleep -Seconds 1
        }
    }

    if ($healthReady -and -not $status) {
        Write-AutoStartLog 'Dashboard HTTP server is healthy; waiting for aggregate API status.'
        $statusDeadline = [DateTime]::UtcNow.AddSeconds(120)
        while ([DateTime]::UtcNow -lt $statusDeadline) {
            $status = Get-DashboardStatus
            if ($status) { break }
            Start-Sleep -Seconds 2
        }
    }

    if (-not $healthReady) {
        Write-AutoStartLog 'ERROR: Dashboard health endpoint did not become ready within 120 seconds.'
        exit 11
    }
    if (-not $status) {
        Write-AutoStartLog 'ERROR: Dashboard HTTP server is healthy, but /api/status did not return the expected schema within 120 seconds.'
        exit 11
    }

    if ($status.setupRequired) {
        Write-AutoStartLog 'Initial setup incomplete. Dashboard is running; Tunnel start skipped.'
        exit 0
    }
    if ($status.running) {
        Write-AutoStartLog 'Tunnel Client local readiness is already present. No start request sent.'
        exit 0
    }

    # One request only: Dashboard owns its reconnect/backoff policy.
    Write-AutoStartLog 'Sending one Tunnel start request.'
    try {
        $result = Invoke-RestMethod -Method Post -Uri "$base/api/start" -TimeoutSec 300
        if ($result.ok) {
            Write-AutoStartLog 'Tunnel start request accepted by Dashboard.'
        } else {
            Write-AutoStartLog 'WARNING: Dashboard returned a response without ok=true.'
        }
    } catch {
        Write-AutoStartLog ("ERROR: Tunnel start request failed: " + $_.Exception.Message)
        exit 12
    }

    $finalStatus = Get-DashboardStatus
    if ($finalStatus -and $finalStatus.running) {
        Write-AutoStartLog 'Dashboard reports Tunnel Client local readiness.'
        exit 0
    }

    Write-AutoStartLog 'Tunnel is not locally ready yet. Dashboard Auto Reconnect handles later retries when enabled.'
    exit 12
} catch {
    try { Write-AutoStartLog ("FATAL: " + $_.Exception.Message) } catch {}
    exit 99
}
