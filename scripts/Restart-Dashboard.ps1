$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Server = (Resolve-Path (Join-Path $Root 'server.mjs')).Path
$Port = 3211
$Base = "http://127.0.0.1:$Port"
$Node = Join-Path $Root 'runtime\node.exe'
if (-not (Test-Path -LiteralPath $Node)) {
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCommand) { $nodeCommand = Get-Command node -ErrorAction SilentlyContinue }
    if (-not $nodeCommand) { throw 'Node.js executable was not found.' }
    $Node = $nodeCommand.Source
}
$Node = (Resolve-Path -LiteralPath $Node).Path
$listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
foreach ($id in $listeners) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $id" -ErrorAction SilentlyContinue
    if (-not $proc -or [IO.Path]::GetFileName($proc.ExecutablePath) -ne 'node.exe' -or $proc.CommandLine.IndexOf($Server,[StringComparison]::OrdinalIgnoreCase) -lt 0) {
        throw "Port $Port belongs to a process other than this Dashboard (PID $id). Nothing was stopped."
    }
}
foreach ($id in $listeners) { Stop-Process -Id $id -Force }
$released = $false
for ($i=0; $i -lt 40; $i++) {
    if (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) { $released=$true; break }
    Start-Sleep -Milliseconds 250
}
if (-not $released) { throw "Dashboard port $Port did not release; refusing to start a duplicate." }
Start-Process -FilePath $Node -ArgumentList ('"' + $Server + '"') -WorkingDirectory $Root -WindowStyle Hidden | Out-Null
$ready = $false
for ($i=0; $i -lt 60; $i++) {
    try {
        $health = Invoke-RestMethod -Uri "$Base/healthz" -TimeoutSec 2
        $ui = Invoke-WebRequest -Uri "$Base/ui" -TimeoutSec 2 -UseBasicParsing
        if ($health.ok -eq $true -and $health.service -eq 'tunnel-dashboard' -and $ui.StatusCode -eq 200 -and $ui.Content -match '<html') { $ready=$true; break }
    } catch {}
    Start-Sleep -Milliseconds 500
}
if (-not $ready) { throw 'Dashboard did not pass API and UI health checks within 30 seconds. Tunnel was not touched; browser was not opened.' }
Start-Process "$Base/ui"
Write-Output "Dashboard restarted and healthy: $Base/ui"