param(
  [string]$NodePath = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$port = 3211
$base = 'http://127.0.0.1:3211'

if (-not $NodePath -or -not (Test-Path -LiteralPath $NodePath)) {
  $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeCommand) { $NodePath = $nodeCommand.Source }
}
if (-not $NodePath -or -not (Test-Path -LiteralPath $NodePath)) { exit 10 }

# Reuse an existing Dashboard listener; never spawn a second instance.
$listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $listener) {
  Start-Process -FilePath $NodePath -ArgumentList 'server.mjs' -WorkingDirectory $root -WindowStyle Hidden
}

# Wait for the local API to become ready without touching Context or runtime state.
$status = $null
for ($i = 0; $i -lt 60; $i++) {
  try {
    $status = Invoke-RestMethod -Uri "$base/api/status" -TimeoutSec 2
    break
  } catch { Start-Sleep -Seconds 2 }
}
if (-not $status) { exit 11 }

# Do not attempt to start a Tunnel until the user has completed initial setup.
if ($status.setupRequired) { exit 0 }
if ($status.running) { exit 0 }

# Retry briefly for network readiness after Windows sign-in.
for ($attempt = 1; $attempt -le 5; $attempt++) {
  try {
    $result = Invoke-RestMethod -Method Post -Uri "$base/api/start" -TimeoutSec 30
    if ($result.ok) { exit 0 }
  } catch {}
  if ($attempt -lt 5) { Start-Sleep -Seconds 15 }
}
exit 12
