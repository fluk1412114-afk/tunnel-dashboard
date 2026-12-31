$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $ProjectRoot
try {
    $scripts = @(
        'scripts/Start-Dashboard.ps1',
        'scripts/AutoStart-Dashboard.ps1',
        'scripts/Watch-Dashboard.ps1',
        'scripts/Restart-Dashboard.ps1',
        'scripts/Build-Portable.ps1',
        'scripts/Build-Desktop.ps1',
        'scripts/Validate-Desktop.ps1',
        'scripts/Install-AutoStartup.ps1',
        'scripts/TunnelDashboard-Tray.ps1'
    )
    foreach ($file in $scripts) {
        $tokens = $null
        $errors = $null
        [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $ProjectRoot $file), [ref]$tokens, [ref]$errors) | Out-Null
        if ($errors.Count) { throw "PowerShell syntax failed in $file : $($errors[0].Message)" }
        Write-Host "PASS PowerShell: $file"
    }

    foreach ($file in @('package.json','apps/desktop/package.json','apps/desktop/package-lock.json','apps/desktop/src-tauri/tauri.conf.json')) {
        & node -e "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))" $file
        if ($LASTEXITCODE -ne 0) { throw "JSON parse failed in $file" }
        Write-Host "PASS JSON: $file"
    }

    $rootVersion = (Get-Content 'package.json' -Raw | ConvertFrom-Json).version
    $desktopVersion = (Get-Content 'apps/desktop/package.json' -Raw | ConvertFrom-Json).version
    $tauriVersion = (Get-Content 'apps/desktop/src-tauri/tauri.conf.json' -Raw | ConvertFrom-Json).version
    $cargoText = Get-Content 'apps/desktop/src-tauri/Cargo.toml' -Raw
    $cargoMatch = [regex]::Match($cargoText, '(?m)^version\s*=\s*"([^"]+)"')
    $versions = @($rootVersion,$desktopVersion,$tauriVersion,$cargoMatch.Groups[1].Value) | Select-Object -Unique
    if (-not $cargoMatch.Success -or $versions.Count -ne 1) { throw 'Application version values do not match.' }
    Write-Host "PASS version consistency: $rootVersion"

    foreach ($file in @('server.mjs','multi-tunnel.mjs','claude-bridge-supervisor.mjs','incremental-jsonl.mjs','remote-mcp-bridge/index.mjs','remote-mcp-bridge/screen-stream.mjs','remote-mcp-bridge/native-capture-ipc.mjs')) {
        & node --check $file
        if ($LASTEXITCODE -ne 0) { throw "Node syntax failed in $file" }
        Write-Host "PASS Node syntax: $file"
    }

    foreach ($required in @('remote-mcp-bridge/node_modules/jpeg-js/package.json','experiments/blood-native-capture/live-service/td-native-live.exe','experiments/blood-computer-control/td-blood-control-v2.exe')) {
        if (-not (Test-Path $required)) { throw "Required native file is missing: $required" }
    }
    $expectedHashes = @{
        'experiments/blood-native-capture/live-service/td-native-live.exe' = '4213883F93832FD2D8CFF0F833B8CC4B2D867FB9B8D1288EF721493F0A54288E'
        'experiments/blood-computer-control/td-blood-control-v2.exe' = '4D3A0189C6218DA4145159097F9C9B4F62DB344E942C900AAAE46631CEBFD56E'
    }
    foreach ($entry in $expectedHashes.GetEnumerator()) {
        $actualHash = (Get-FileHash -LiteralPath $entry.Key -Algorithm SHA256).Hash
        if ($actualHash -ne $entry.Value) { throw "Native executable hash mismatch for $($entry.Key): expected $($entry.Value), got $actualHash" }
    }
    Write-Host 'PASS native files present and hashes match'

    & npm.cmd test
    if ($LASTEXITCODE -ne 0) { throw 'Root test suite failed.' }

    Push-Location 'apps/desktop'
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Desktop frontend build failed.' }
    } finally { Pop-Location }
} finally {
    Pop-Location
}
Write-Host 'DESKTOP_VALIDATION_SUCCESS'
