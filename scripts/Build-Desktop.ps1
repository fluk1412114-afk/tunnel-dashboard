param(
    # Optional bundle targets for `tauri build` (e.g. 'nsis'). Empty uses tauri.conf.json.
    [string[]]$Bundles = @()
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Keep release builds responsive on mid-range Windows workstations.
# Respect explicit caller overrides; otherwise leave two logical processors free,
# cap parallel Rust jobs at eight, and enable incremental compilation for rebuilds.
if (-not $env:CARGO_BUILD_JOBS) {
    $logicalProcessors = [Environment]::ProcessorCount
    $recommendedJobs = [Math]::Max(2, [Math]::Min(8, $logicalProcessors - 2))
    $env:CARGO_BUILD_JOBS = [string]$recommendedJobs
}
if (-not $env:CARGO_INCREMENTAL) {
    $env:CARGO_INCREMENTAL = '1'
}
Write-Host "Rust build parallelism: $($env:CARGO_BUILD_JOBS) jobs; incremental: $($env:CARGO_INCREMENTAL)"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$DesktopRoot = Join-Path $ProjectRoot 'apps/desktop'
$TauriRoot = Join-Path $DesktopRoot 'src-tauri'
$ResourceRoot = Join-Path $TauriRoot 'resources'
$BackendResource = Join-Path $ResourceRoot 'backend'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$BuildPortable = Join-Path $PSScriptRoot 'Build-Portable.ps1'
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$ExpectedBloodControlSha256 = '4D3A0189C6218DA4145159097F9C9B4F62DB344E942C900AAAE46631CEBFD56E'

if (-not (Get-Command cargo.exe -ErrorAction SilentlyContinue) -or -not (Get-Command rustc.exe -ErrorAction SilentlyContinue)) {
    throw 'Rust toolchain is required. Install Rust with rustup, then reopen PowerShell.'
}

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vsInstall = if (Test-Path $vswhere) {
    & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
} else { $null }
$windowsSdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/Include'
if (-not $vsInstall -or -not (Test-Path $windowsSdk)) {
    throw 'Visual Studio Build Tools with the MSVC C++ workload and Windows 10/11 SDK are required.'
}

$rootVersion = (Get-Content (Join-Path $ProjectRoot 'package.json') -Raw | ConvertFrom-Json).version
$desktopVersion = (Get-Content (Join-Path $DesktopRoot 'package.json') -Raw | ConvertFrom-Json).version
$tauriVersion = (Get-Content (Join-Path $TauriRoot 'tauri.conf.json') -Raw | ConvertFrom-Json).version
$tauriConfig = Get-Content (Join-Path $TauriRoot 'tauri.conf.json') -Raw | ConvertFrom-Json
if ($tauriConfig.bundle.windows.nsis.installMode -ne 'perMachine') {
    throw 'NSIS installer must use perMachine mode so the privileged helper is installed under Program Files.'
}
$cargoText = Get-Content (Join-Path $TauriRoot 'Cargo.toml') -Raw
$cargoMatch = [regex]::Match($cargoText, '(?m)^version\s*=\s*"([^"]+)"')
$versions = @($rootVersion,$desktopVersion,$tauriVersion,$cargoMatch.Groups[1].Value) | Select-Object -Unique
if (-not $cargoMatch.Success -or $versions.Count -ne 1) {
    throw 'Version mismatch: root package.json, Desktop package.json, tauri.conf.json, and Cargo.toml must use the same version.'
}

Write-Host 'Building and validating the portable backend package...'
$portableStdoutLog = Join-Path $env:TEMP "portable-stdout-$Stamp.log"
$portableStderrLog = Join-Path $env:TEMP "portable-stderr-$Stamp.log"
if (Test-Path $portableStdoutLog) { Remove-Item -LiteralPath $portableStdoutLog -Force -ErrorAction SilentlyContinue }
if (Test-Path $portableStderrLog) { Remove-Item -LiteralPath $portableStderrLog -Force -ErrorAction SilentlyContinue }
$previousErrorActionPreference = $ErrorActionPreference
try {
    # Separate stdout and stderr so native messages cannot become terminating errors.
    $ErrorActionPreference = 'Continue'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $BuildPortable 1> $portableStdoutLog 2> $portableStderrLog
    $portableExit = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $previousErrorActionPreference
}
Write-Host "Portable backend build exit code: $portableExit"
$portableOutput = @()
if (Test-Path $portableStdoutLog) { $portableOutput += Get-Content -LiteralPath $portableStdoutLog }
if (Test-Path $portableStderrLog) {
    $stderrLines = Get-Content -LiteralPath $portableStderrLog -ErrorAction SilentlyContinue
    foreach ($line in $stderrLines) { Write-Host "portable stderr: $line" }
}
$portableOutput | ForEach-Object { Write-Host $_ }
if ($portableExit -ne 0) { throw "Portable backend build failed with exit code $portableExit." }

$stagingLine = $portableOutput | ForEach-Object { [string]$_ } | Where-Object { $_ -like 'PORTABLE_STAGING=*' } | Select-Object -Last 1
if (-not $stagingLine) { throw 'Build-Portable.ps1 did not report its staging directory.' }
$portableStage = $stagingLine.Substring('PORTABLE_STAGING='.Length)
foreach ($required in @(
    'runtime/node.exe',
    'server.mjs',
    'index.html',
    'package.json',
    'multi-tunnel.mjs',
    'claude-bridge-supervisor.mjs',
    'ai-collaboration.mjs',
    'incremental-jsonl.mjs',
    'bridge-readiness.mjs',
    'remote-mcp-bridge/index.mjs',
    'remote-mcp-bridge/node_modules/@modelcontextprotocol/client/package.json',
    'remote-mcp-bridge/native-capture-ipc.mjs',
    'scripts/td-memory.mjs',
    'scripts/Stop-TunnelDashboardProcesses.ps1',
    'docs/ai-memory/index.md',
    'remote-mcp-bridge/node_modules/jpeg-js/package.json',
    'remote-mcp-bridge/node_modules/typescript-language-server/package.json',
    'experiments/blood-native-capture/live-service/td-native-live.exe',
    'experiments/blood-computer-control/td-blood-control-v2.exe'
)) {
    if (-not (Test-Path (Join-Path $portableStage $required))) {
        throw "Portable backend staging directory is missing: $required"
    }
}
$stagedBloodExe = Join-Path $portableStage 'experiments\blood-computer-control\td-blood-control-v2.exe'
$stagedBloodHash = (Get-FileHash -LiteralPath $stagedBloodExe -Algorithm SHA256).Hash
if ($stagedBloodHash -ne $ExpectedBloodControlSha256) {
    throw "Blood control executable hash mismatch: expected $ExpectedBloodControlSha256, got $stagedBloodHash"
}

New-Item -ItemType Directory -Force -Path $ResourceRoot | Out-Null
$tempResource = Join-Path $ResourceRoot "backend-stage-$Stamp"
New-Item -ItemType Directory -Force -Path $tempResource | Out-Null
Copy-Item -LiteralPath (Join-Path $portableStage 'server.mjs') -Destination $tempResource
Copy-Item -LiteralPath (Join-Path $portableStage 'index.html') -Destination $tempResource
Copy-Item -LiteralPath (Join-Path $portableStage 'package.json') -Destination $tempResource
Copy-Item -LiteralPath (Join-Path $portableStage 'multi-tunnel.mjs') -Destination $tempResource
Copy-Item -LiteralPath (Join-Path $portableStage 'claude-bridge-supervisor.mjs') -Destination $tempResource
Copy-Item -LiteralPath (Join-Path $portableStage 'ai-collaboration.mjs') -Destination $tempResource
Copy-Item -LiteralPath (Join-Path $portableStage 'incremental-jsonl.mjs') -Destination $tempResource
Copy-Item -LiteralPath (Join-Path $portableStage 'bridge-readiness.mjs') -Destination $tempResource
$scriptsResource = Join-Path $tempResource 'scripts'
New-Item -ItemType Directory -Force -Path $scriptsResource | Out-Null
Copy-Item -LiteralPath (Join-Path $portableStage 'scripts\TunnelDashboard-Tray.ps1') -Destination $scriptsResource
Copy-Item -LiteralPath (Join-Path $portableStage 'scripts\Stop-TunnelDashboardProcesses.ps1') -Destination $scriptsResource
$tdMemorySource = Join-Path $portableStage 'scripts\td-memory.mjs'
if (Test-Path -LiteralPath $tdMemorySource) { Copy-Item -LiteralPath $tdMemorySource -Destination $scriptsResource }
$docsResource = Join-Path $tempResource 'docs'
$memoryResource = Join-Path $docsResource 'ai-memory'
New-Item -ItemType Directory -Force -Path $docsResource,$memoryResource | Out-Null
if (Test-Path -LiteralPath (Join-Path $portableStage 'docs\ai-memory')) {
    Copy-Item -Path (Join-Path $portableStage 'docs\ai-memory\*') -Destination $memoryResource -Recurse -Force
}
$trayIconSource = Join-Path $portableStage 'scripts\TunnelDashboard.ico'
if (Test-Path -LiteralPath $trayIconSource) { Copy-Item -LiteralPath $trayIconSource -Destination $scriptsResource }
$nativeResource = Join-Path $tempResource 'experiments\blood-native-capture\live-service'
New-Item -ItemType Directory -Force -Path $nativeResource | Out-Null
Copy-Item -LiteralPath (Join-Path $portableStage 'experiments\blood-native-capture\live-service\td-native-live.exe') -Destination $nativeResource
$bloodResource = Join-Path $tempResource 'experiments\blood-computer-control'
New-Item -ItemType Directory -Force -Path $bloodResource | Out-Null
Copy-Item -Path (Join-Path $portableStage 'experiments\blood-computer-control\*') -Destination $bloodResource -Recurse -Force
# Copy privileged helper and manifest to installed resource path
$privHelperResource = Join-Path $tempResource 'privileged-helper'
New-Item -ItemType Directory -Force -Path $privHelperResource | Out-Null
Copy-Item -LiteralPath (Join-Path $portableStage 'privileged-helper.exe') -Destination (Join-Path $privHelperResource 'PrivilegedHelper.exe') -Force
Copy-Item -LiteralPath (Join-Path $portableStage 'privileged-helper-manifest.json') -Destination (Join-Path $privHelperResource 'privileged-helper-manifest.json') -Force
$runtimeResource = Join-Path $tempResource 'runtime'
$bridgeResource = Join-Path $tempResource 'remote-mcp-bridge'
New-Item -ItemType Directory -Force -Path $runtimeResource,$bridgeResource | Out-Null
Copy-Item -Path (Join-Path $portableStage 'runtime/*') -Destination $runtimeResource -Recurse -Force
Get-ChildItem -LiteralPath (Join-Path $portableStage 'remote-mcp-bridge') -Force |
    Where-Object { $_.Name -notin @('_maintenance','workspace') } |
    ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $bridgeResource -Recurse -Force }

$ArchiveRoot = Join-Path $ProjectRoot '_archive/backend-backups'
New-Item -ItemType Directory -Force -Path $ArchiveRoot | Out-Null
$backup = $null
try {
    if (Test-Path $BackendResource) {
        $backup = Join-Path $ArchiveRoot "backend-$Stamp"
        Move-Item -LiteralPath $BackendResource -Destination $backup
        Write-Host "Previous desktop backend resources preserved at $backup"
    }
    try {
        Move-Item -LiteralPath $tempResource -Destination $BackendResource
    } catch {
        if ($backup -and (Test-Path $backup) -and -not (Test-Path $BackendResource)) {
            Move-Item -LiteralPath $backup -Destination $BackendResource
        }
        throw
    }
} finally {
    if (Test-Path $tempResource) {
        Remove-Item -LiteralPath $tempResource -Recurse -Force
    }
}
Write-Host 'Installing locked Desktop frontend dependencies...'
Push-Location $DesktopRoot
try {
    $previousErrorActionPreference = $ErrorActionPreference
    try {
        # npm may write non-fatal warnings to stderr; validate its exit code explicitly.
        $ErrorActionPreference = 'Continue'
        & $npm ci --no-audit --no-fund
        $npmCiExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
    if ($npmCiExit -ne 0) { throw "Desktop npm ci failed with exit code $npmCiExit." }
    $ErrorActionPreference = 'Continue'
    & $npm run tauri -- icon td-icon.svg --output src-tauri/icons
    $iconExit = $LASTEXITCODE
    & $npm run build
    $frontendExit = $LASTEXITCODE
    $tauriBuildArgs = @('run','tauri','--','build')
    if ($Bundles.Count -gt 0) {
        $tauriBuildArgs += @('--bundles', ($Bundles -join ','))
    }
    & $npm @tauriBuildArgs
    $tauriExit = $LASTEXITCODE
    $ErrorActionPreference = $previousErrorActionPreference
    if ($iconExit -ne 0) { throw "Desktop icon generation failed with exit code $iconExit." }
    if ($frontendExit -ne 0) { throw "Desktop frontend build failed with exit code $frontendExit." }
    if ($tauriExit -ne 0) { throw "Tauri installer build failed with exit code $tauriExit." }
if ($Bundles.Count -eq 0 -or $Bundles -contains 'msi') {
$wixSource = Get-ChildItem -LiteralPath (Join-Path $TauriRoot 'target/release/wix') -Filter 'main.wxs' -Recurse -File |
    Select-Object -First 1
if (-not $wixSource) { throw 'Generated WiX source was not found; cannot verify MSI installation scope.' }
$wixText = Get-Content -LiteralPath $wixSource.FullName -Raw
$wixFragment = Get-Content -LiteralPath (Join-Path $TauriRoot 'wix/per-machine-security.wxs') -Raw
if (-not $wixText.Contains('InstallScope') -or -not $wixText.Contains('perMachine') -or
    -not $wixText.Contains('PlatformProgramFilesFolder') -or
    $wixText -notmatch 'PerMachineSecurityComponent' -or
    $wixFragment -notmatch 'SecurePrivilegedHelperAcl' -or
    $wixFragment -notmatch 'icacls.exe') {
    throw 'MSI must be per-machine and installed under Program Files.'
}
}
} finally {
    Pop-Location
}

$bundleDir = Join-Path $TauriRoot 'target/release/bundle'
$releasesDir = Join-Path $ProjectRoot 'releases'
New-Item -ItemType Directory -Force -Path $releasesDir | Out-Null
$versionPattern = "(?<![0-9])$([regex]::Escape($rootVersion))(?![0-9])"
$builtInstallers = @(Get-ChildItem -LiteralPath $bundleDir -Recurse -File | Where-Object { $_.Extension -in @('.exe', '.msi') -and $_.Name -match $versionPattern })
if ($builtInstallers.Count -eq 0) { throw "No installer found under $bundleDir" }
foreach ($installer in $builtInstallers) {
    $target = Join-Path $releasesDir $installer.Name
    Copy-Item -LiteralPath $installer.FullName -Destination $target -Force
    Write-Host "RELEASE_INSTALLER=$target"
}

Write-Host ''
Write-Host 'DESKTOP_BUILD_SUCCESS'
Write-Host "INSTALLERS=$bundleDir"
