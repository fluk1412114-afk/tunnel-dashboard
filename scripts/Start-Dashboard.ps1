$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$Node = $env:NODE_EXE
$Server = Join-Path $Root 'server.mjs'
$Port = 3211
$Base = "http://127.0.0.1:$Port"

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
    $command = $Owner.CommandLine.Replace('"', '')
    $sameEntry = $command.IndexOf($Server, [StringComparison]::OrdinalIgnoreCase) -ge 0
    return ($sameNode -and $sameEntry)
}
function Test-DashboardHttpReady {
    try {
        $status = Invoke-RestMethod -Uri "$Base/api/status" -TimeoutSec 2
        if ($null -eq $status -or $status.PSObject.Properties.Name -notcontains 'setupRequired' -or $status.PSObject.Properties.Name -notcontains 'running') { return $false }
        $ui = Invoke-WebRequest -Uri "$Base/ui" -TimeoutSec 2 -UseBasicParsing
        return ($ui.StatusCode -eq 200 -and $ui.Content -match '<html')
    } catch { return $false }
}

$owners = @(Get-DashboardPortOwners)
if ($owners.Count -gt 0) {
    $ours = @($owners | Where-Object { Test-ThisDashboardProcess $_ })
    if ($ours.Count -eq 0) {
        $details = ($owners | ForEach-Object { "PID $($_.ProcessId): $($_.ExecutablePath) $($_.CommandLine)" }) -join [Environment]::NewLine
        throw "Port $Port is occupied by another process; refusing to interfere.`n$details"
    }
} else {
    Start-Process -FilePath $Node -ArgumentList ('"' + $Server + '"') -WorkingDirectory $Root -WindowStyle Hidden | Out-Null
}

$ready = $false
for ($attempt = 0; $attempt -lt 60; $attempt++) {
    if (Test-DashboardHttpReady) { $ready = $true; break }
    Start-Sleep -Milliseconds 500
}
if (-not $ready) { throw "Dashboard API/UI did not become ready on $Base within 30 seconds. See Dashboard logs; browser was not opened." }
Start-Process "$Base/ui"
Write-Output "Dashboard is healthy: $Base/ui"