$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$Node = $env:NODE_EXE
$Server = Join-Path $Root 'server.mjs'
$Port = 3211

if (-not $Node -or -not (Test-Path -LiteralPath $Node -PathType Leaf)) {
    throw 'Node.js executable was not found. Start the application with Start-Dashboard.bat.'
}
if (-not (Test-Path -LiteralPath $Server -PathType Leaf)) {
    throw "Dashboard entry point is missing: $Server"
}

$Node = (Resolve-Path -LiteralPath $Node).Path
$Server = (Resolve-Path -LiteralPath $Server).Path

function Get-DashboardPortOwners {
    $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    foreach ($ownerId in @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)) {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerId" -ErrorAction SilentlyContinue
        if ($proc) {
            [pscustomobject]@{
                ProcessId = [int]$ownerId
                ExecutablePath = [string]$proc.ExecutablePath
                CommandLine = [string]$proc.CommandLine
            }
        }
    }
}

function Test-ThisDashboardProcess($Owner) {
    if (-not $Owner.ExecutablePath -or -not $Owner.CommandLine) { return $false }
    $sameNode = [string]::Equals([IO.Path]::GetFileName($Owner.ExecutablePath), 'node.exe', [StringComparison]::OrdinalIgnoreCase)
    $command = $Owner.CommandLine.Replace('"', '')
    $sameEntry = ($command.IndexOf($Server, [StringComparison]::OrdinalIgnoreCase) -ge 0) -or ($command -match '(?i)server[.]mjs')
    return ($sameNode -and $sameEntry)
}

$owners = @(Get-DashboardPortOwners)
if ($owners.Count -gt 0) {
    $ours = @($owners | Where-Object { Test-ThisDashboardProcess $_ })
    if ($ours.Count -eq 0) {
        $details = ($owners | ForEach-Object { "PID $($_.ProcessId): $($_.ExecutablePath) $($_.CommandLine)" }) -join [Environment]::NewLine
        throw ("Port $Port is already used by another process. Dashboard was not started." + [Environment]::NewLine + $details)
    }
} else {
    $arguments = '"' + $Server + '"'
    Start-Process -FilePath $Node -ArgumentList $arguments -WorkingDirectory $Root -WindowStyle Hidden | Out-Null

    $ready = $false
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        Start-Sleep -Milliseconds 500
        $owners = @(Get-DashboardPortOwners)
        if ($owners.Count -gt 0) {
            $ours = @($owners | Where-Object { Test-ThisDashboardProcess $_ })
            if ($ours.Count -eq 0) {
                $details = ($owners | ForEach-Object { "PID $($_.ProcessId): $($_.ExecutablePath) $($_.CommandLine)" }) -join [Environment]::NewLine
                throw ("Port $Port became occupied by another process. Dashboard startup aborted." + [Environment]::NewLine + $details)
            }
            $ready = $true
            break
        }
    }
    if (-not $ready) {
        throw "Dashboard did not begin listening on port $Port within 10 seconds."
    }
}

Start-Process 'http://127.0.0.1:3211/ui'
