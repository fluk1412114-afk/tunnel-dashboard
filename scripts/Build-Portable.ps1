$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$BuildRoot = Join-Path $ProjectRoot '.portable-build'
$DistDir = Join-Path $ProjectRoot 'dist'
$BuildStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$PackageDir = Join-Path $BuildRoot "TunnelDashboard-$BuildStamp"
# Pinned production native capture binary; update together with experiments/README.md.
$ExpectedNativeCaptureSha256 = '4213883F93832FD2D8CFF0F833B8CC4B2D867FB9B8D1288EF721493F0A54288E'
$ExpectedBloodControlSha256 = '4D3A0189C6218DA4145159097F9C9B4F62DB344E942C900AAAE46631CEBFD56E'
$LockPath = Join-Path $BuildRoot 'build.lock'
$lockStream = $null
$ownsLock = $false
$partialZip = $null
$zipEntryCount = 0
Add-Type -AssemblyName System.IO.Compression.FileSystem

try {
    New-Item -ItemType Directory -Force -Path $BuildRoot,$DistDir | Out-Null
    try {
        $lockStream = [System.IO.File]::Open($LockPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
        $lockBytes = [Text.Encoding]::UTF8.GetBytes("PID=$PID" + [Environment]::NewLine + "Started=$(Get-Date -Format o)")
        $lockStream.Write($lockBytes, 0, $lockBytes.Length)
        $lockStream.Flush()
        $ownsLock = $true
    } catch {
        throw "Another portable build is running or $LockPath is locked. Stop that build before retrying."
    }

    Write-Host 'Checking latest Node.js 22 LTS Windows x64 runtime...'
    $index = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
    $release = $index | Where-Object { $_.version -match '^v22\.' -and $_.lts -and $_.files -contains 'win-x64-zip' } | Select-Object -First 1
    if (-not $release) { throw 'Could not find a supported Node.js 22 LTS Windows x64 ZIP.' }

    $archiveName = "node-$($release.version)-win-x64.zip"
    $archivePath = Join-Path $BuildRoot $archiveName
    $downloadUrl = "https://nodejs.org/dist/$($release.version)/$archiveName"
    $runtimeEntry = "node-$($release.version)-win-x64/node.exe"
    $runtimeArchiveValid = $false

    if (Test-Path $archivePath) {
        try {
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $cached = [IO.Compression.ZipFile]::OpenRead($archivePath)
            $runtimeArchiveValid = $null -ne $cached.GetEntry($runtimeEntry)
            $cached.Dispose()
        } catch { $runtimeArchiveValid = $false }
    }
    if (-not $runtimeArchiveValid) {
        if (Test-Path $archivePath) { Remove-Item -LiteralPath $archivePath -Force }
        Write-Host "Downloading $downloadUrl"
        Invoke-WebRequest -Uri $downloadUrl -OutFile $archivePath
    } else {
        Write-Host "Using cached Node.js runtime archive: $archiveName"
    }

    New-Item -ItemType Directory -Force -Path $PackageDir | Out-Null
    Write-Host 'Copying application files (excluding local secrets and build folders)...'
    $robocopy = Get-Command robocopy.exe -ErrorAction Stop
    $excludedDirectories = @(
        (Join-Path $ProjectRoot '.git'),
        (Join-Path $ProjectRoot '.serena'),
        (Join-Path $ProjectRoot '.agents'),
        (Join-Path $ProjectRoot '.portable-build'),
        (Join-Path $ProjectRoot 'dist'),
        # Installer outputs must never be nested inside the portable application package.
        (Join-Path $ProjectRoot 'releases'),
        # Build backups and the separate source clone are not part of the shipped app.
        (Join-Path $ProjectRoot '_archive'),
        (Join-Path $ProjectRoot 'Tunnel Dashboard (TD) BLOOD'),
        (Join-Path $ProjectRoot 'node_modules'),
        # The helper is packaged once at the backend root; exclude its duplicate Bridge source/build tree.
        (Join-Path $ProjectRoot 'remote-mcp-bridge/privileged-helper'),
        (Join-Path $ProjectRoot 'apps/desktop/node_modules'),
        (Join-Path $ProjectRoot 'apps/desktop/dist'),
        (Join-Path $ProjectRoot 'apps/desktop/src-tauri/target'),
        (Join-Path $ProjectRoot 'apps/desktop/src-tauri/resources'),
        (Join-Path $ProjectRoot 'apps/desktop/src-tauri/icons'),
        (Join-Path $ProjectRoot 'experiments/blood-native-spike')
    )
    # Non-production experiment binaries and logs are not shipped.
    $excludedFiles = @('API_KEY.txt','.env','.env.*','*.log','*.err','td-native-capture.exe','td-persistent-capture.exe','phase5-stability.exe','phase6-ipc-capture.exe','td-blood-control.exe')
    $copyArgs = @($ProjectRoot,$PackageDir,'/E','/COPY:DAT','/DCOPY:DAT','/R:1','/W:1','/NFL','/NDL','/NJH','/NJS','/NP','/XD') + $excludedDirectories + @('/XF') + $excludedFiles
    & $robocopy.Source @copyArgs
    if ($LASTEXITCODE -ge 8) { throw "Project staging copy failed with robocopy exit code $LASTEXITCODE." }

    foreach ($relative in @(
        'experiments/blood-native-spike',
        'experiments/blood-native-capture/td-native-capture.exe',
        'experiments/blood-native-capture/td-persistent-capture.exe',
        'experiments/blood-native-capture/phase5-stability.exe',
        'experiments/blood-native-capture/phase6-ipc-capture.exe',
        'experiments/blood-computer-control/td-blood-control.exe'
    )) {
        $stagedExperimental = Join-Path $PackageDir $relative
        if (Test-Path -LiteralPath $stagedExperimental) { Remove-Item -LiteralPath $stagedExperimental -Recurse -Force }
        if (Test-Path -LiteralPath $stagedExperimental) { throw "Experimental exclusion failed: $relative" }
    }
    $stagedLogs = @(Get-ChildItem -LiteralPath $PackageDir -Recurse -Force -File -ErrorAction Stop | Where-Object { $_.Extension -in @('.log', '.err') })
    if ($stagedLogs.Count -gt 0) { $stagedLogs | Remove-Item -Force }
    $remainingLogs = @(Get-ChildItem -LiteralPath $PackageDir -Recurse -Force -File | Where-Object { $_.Extension -in @('.log', '.err') })
    if ($remainingLogs.Count -gt 0) { throw "Log exclusion failed: $($remainingLogs.FullName -join ', ')" }

    $stagedNativeExe = Join-Path $PackageDir 'experiments/blood-native-capture/live-service/td-native-live.exe'
    if (-not (Test-Path -LiteralPath $stagedNativeExe)) { throw 'Native capture executable is missing from the staging directory.' }
    $stagedNativeHash = (Get-FileHash -LiteralPath $stagedNativeExe -Algorithm SHA256).Hash
    if ($stagedNativeHash -ne $ExpectedNativeCaptureSha256) {
        throw "Native capture executable hash mismatch: expected $ExpectedNativeCaptureSha256, got $stagedNativeHash"
    }
    $stagedBloodExe = Join-Path $PackageDir 'experiments/blood-computer-control/td-blood-control-v2.exe'
    if (-not (Test-Path -LiteralPath $stagedBloodExe)) { throw 'Blood control executable is missing from the staging directory.' }
    $stagedBloodHash = (Get-FileHash -LiteralPath $stagedBloodExe -Algorithm SHA256).Hash
    if ($stagedBloodHash -ne $ExpectedBloodControlSha256) {
        throw "Blood control executable hash mismatch: expected $ExpectedBloodControlSha256, got $stagedBloodHash"
    }

    # Copy privileged helper and manifest for installer/portable builds
    $privHelperSrc = Join-Path $ProjectRoot 'remote-mcp-bridge/privileged-helper/publish/PrivilegedHelper.exe'
    $privManifestSrc = Join-Path $ProjectRoot 'remote-mcp-bridge/privileged-helper/privileged-helper-manifest.json'
    if (-not (Test-Path -LiteralPath $privHelperSrc) -or -not (Test-Path -LiteralPath $privManifestSrc)) {
        throw 'Published privileged helper or its manifest is missing; build the helper before packaging.'
    }
    $privHelperDst = Join-Path $PackageDir 'privileged-helper.exe'
    $privManifestDst = Join-Path $PackageDir 'privileged-helper-manifest.json'
    Copy-Item -LiteralPath $privHelperSrc -Destination $privHelperDst -Force
    Copy-Item -LiteralPath $privManifestSrc -Destination $privManifestDst -Force
    $manifest = Get-Content -LiteralPath $privManifestDst -Raw | ConvertFrom-Json
    $actualHash = (Get-FileHash -LiteralPath $privHelperDst -Algorithm SHA256).Hash
    if ($manifest.sha256 -ne $actualHash) {
        throw "Privileged helper hash mismatch: expected $($manifest.sha256), got $actualHash"
    }

    foreach ($generatedPath in @(
        'apps/desktop/node_modules',
        'apps/desktop/dist',
        'apps/desktop/src-tauri/target',
        'apps/desktop/src-tauri/resources',
        'apps/desktop/src-tauri/icons'
    )) {
        $generated = Join-Path $PackageDir $generatedPath
        if (Test-Path $generated) { Remove-Item -LiteralPath $generated -Recurse -Force }
    }

    $secretFiles = @(Get-ChildItem -LiteralPath $PackageDir -Recurse -Force -File |
        Where-Object { $_.Name -eq 'API_KEY.txt' -or $_.Name -eq '.env' -or $_.Name -like '.env.*' })
    if ($secretFiles.Count -gt 0) { $secretFiles | Remove-Item -Force }
    $remainingSecrets = @(Get-ChildItem -LiteralPath $PackageDir -Recurse -Force -File |
        Where-Object { $_.Name -eq 'API_KEY.txt' -or $_.Name -eq '.env' -or $_.Name -like '.env.*' })
    if ($remainingSecrets.Count -gt 0) {
        throw "Secret file exclusion failed: $($remainingSecrets.FullName -join ', ')"
    }

    Write-Host 'Extracting portable Node.js runtime...'
    $runtimeExtract = Join-Path $BuildRoot "node-runtime-$BuildStamp"
    New-Item -ItemType Directory -Force -Path $runtimeExtract | Out-Null
    Expand-Archive -LiteralPath $archivePath -DestinationPath $runtimeExtract
    $nodeFolder = Join-Path $runtimeExtract "node-$($release.version)-win-x64"
    $runtimeDir = Join-Path $PackageDir 'runtime'
    New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
    Copy-Item -Path (Join-Path $nodeFolder '*') -Destination $runtimeDir -Recurse -Force

    $nodeExe = Join-Path $runtimeDir 'node.exe'
    $npmCmd = Join-Path $runtimeDir 'npm.cmd'
    if (-not (Test-Path $nodeExe) -or -not (Test-Path $npmCmd)) { throw 'Portable Node.js runtime or npm is missing.' }

    $stagedBridge = Join-Path $PackageDir 'remote-mcp-bridge'
    if (-not (Test-Path (Join-Path $stagedBridge 'package-lock.json'))) {
        throw 'Bridge package-lock.json is missing; cannot install reproducible dependencies.'
    }
    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $npmCmd ls --prefix $stagedBridge --depth=0 *> $null
        $npmLsExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
    if ($npmLsExit -ne 0) {
        Write-Host 'Bridge dependencies are missing or incomplete; repairing staged dependencies with npm ci...'
        $previousErrorActionPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = 'Continue'
            & $npmCmd ci --prefix $stagedBridge --no-audit --no-fund
            $npmCiExit = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $previousErrorActionPreference
        }
        if ($npmCiExit -ne 0) { throw "npm ci failed with exit code $npmCiExit" }
    } else {
        Write-Host 'Bridge direct dependencies passed npm ls validation.'
    }

    foreach ($requiredDependency in @(
        'node_modules\\@modelcontextprotocol\\client\\package.json',
        'node_modules\\@modelcontextprotocol\\server\\package.json',
        'node_modules\\zod\\package.json',
                        'node_modules\\jpeg-js\\package.json',
        'node_modules\\typescript-language-server\\package.json'
    )) {
        if (-not (Test-Path (Join-Path $stagedBridge $requiredDependency))) {
            throw "Bridge dependency is missing from the package: $requiredDependency"
        }
    }

    $zipName = "TunnelDashboard-Windows-x64-Node22-$($release.version)-$BuildStamp.zip"
    $zipPath = Join-Path $DistDir $zipName
    $partialZip = "$zipPath.partial.zip"
    if (Test-Path $zipPath) { throw "Refusing to overwrite existing package: $zipPath" }
    if (Test-Path $partialZip) { Remove-Item -LiteralPath $partialZip -Force }

    $systemTar = Join-Path $env:SystemRoot 'System32/tar.exe'
    $tarPath = if (Test-Path $systemTar) { $systemTar } else { (Get-Command tar.exe -ErrorAction SilentlyContinue).Source }
    if (-not $tarPath) { throw 'Windows tar.exe is required to create the portable ZIP package.' }
    Write-Host 'Creating ZIP archive (single pass)...'
    $tarStdoutLog = Join-Path $BuildRoot "tar-stdout-$BuildStamp.log"
    $tarStderrLog = Join-Path $BuildRoot "tar-stderr-$BuildStamp.log"
    if (Test-Path $tarStdoutLog) { Remove-Item -LiteralPath $tarStdoutLog -Force -ErrorAction SilentlyContinue }
    if (Test-Path $tarStderrLog) { Remove-Item -LiteralPath $tarStderrLog -Force -ErrorAction SilentlyContinue }
    $previousErrorActionPreference = $ErrorActionPreference
    try {
        # tar.exe writes progress and harmless messages to stderr; capture streams separately
        # and decide success by exit code, not by stderr text.
        $ErrorActionPreference = 'Continue'
        & $tarPath -a -c -f $partialZip -C $PackageDir . 1> $tarStdoutLog 2> $tarStderrLog
        $tarExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
    Write-Host "tar.exe exit code: $tarExit"
    if (Test-Path $tarStdoutLog) {
        Get-Content -LiteralPath $tarStdoutLog -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "tar stdout: $_" }
    }
    if (Test-Path $tarStderrLog) {
        Get-Content -LiteralPath $tarStderrLog -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "tar stderr: $_" }
    }
    if ($tarExit -ne 0 -or -not (Test-Path $partialZip)) { throw "ZIP creation failed with exit code $tarExit" }

    Write-Host 'Verifying ZIP integrity and checking for secrets...'
    $zip = [IO.Compression.ZipFile]::OpenRead($partialZip)
    try {
        $zipEntryCount = $zip.Entries.Count
        if ($zipEntryCount -lt 100) { throw "ZIP appears incomplete: only $zipEntryCount entries." }
        $badEntries = @($zip.Entries | Where-Object { $_.FullName -match '(^|/)(API_KEY\.txt|\.env|\.env\.[^/]+)$' })
        if ($badEntries.Count -gt 0) { throw "ZIP contains secret files: $($badEntries.FullName -join ', ')" }
        $badExperimentalEntries = @($zip.Entries | Where-Object {
            $entryName = ($_.FullName -replace '\\','/').TrimStart('./')
            $entryName -match '^experiments/blood-native-spike/' -or $entryName -match '^experiments/blood-native-capture/(td-native-capture|td-persistent-capture|phase5-stability|phase6-ipc-capture)\.exe$' -or $entryName -eq 'experiments/blood-computer-control/td-blood-control.exe' -or $entryName -match '\.(log|err)$'
        })
        if ($badExperimentalEntries.Count -gt 0) { throw "ZIP contains excluded experimental files: $($badExperimentalEntries.FullName -join ', ')" }
        $names = @($zip.Entries.FullName | ForEach-Object { ($_ -replace '\\','/').TrimStart('./') })
        foreach ($required in @(
            'runtime/node.exe',
            'server.mjs',
            'claude-bridge-supervisor.mjs',
            'ai-collaboration.mjs',
            'incremental-jsonl.mjs',
            'package.json',
            'Start-Dashboard.bat',
            'scripts/Start-Dashboard.ps1',
            'remote-mcp-bridge/index.mjs',
            'remote-mcp-bridge/package-lock.json',
            'remote-mcp-bridge/node_modules/@modelcontextprotocol/client/package.json',
            'remote-mcp-bridge/node_modules/@modelcontextprotocol/server/package.json',
            'remote-mcp-bridge/node_modules/zod/package.json',
            'remote-mcp-bridge/native-capture-ipc.mjs',
            'scripts/td-memory.mjs',
            'docs/ai-memory/index.md',
            'remote-mcp-bridge/memory-tools.mjs',
            'remote-mcp-bridge/node_modules/jpeg-js/package.json',
            'remote-mcp-bridge/node_modules/typescript-language-server/package.json',
            'experiments/blood-native-capture/live-service/td-native-live.exe',
            'experiments/blood-computer-control/td-blood-control-v2.exe',
            'privileged-helper.exe',
            'privileged-helper-manifest.json'
        )) {
            if ($required -notin $names) { throw "Required package file is missing: $required" }
        }
        $duplicateHelperEntries = @($zip.Entries | Where-Object { ($_.FullName -replace '\\','/') -match '^remote-mcp-bridge/privileged-helper/' })
        if ($duplicateHelperEntries.Count -gt 0) {
            throw ('ZIP contains duplicate Bridge helper project/build files: ' + ($duplicateHelperEntries.FullName -join ', '))
        }
        foreach ($entry in $zip.Entries) {
            if ($entry.Length -gt 0) {
                $stream = $entry.Open()
                try { $stream.CopyTo([IO.Stream]::Null) } finally { $stream.Dispose() }
            }
        }
    } finally { $zip.Dispose() }

    Move-Item -LiteralPath $partialZip -Destination $zipPath
    $partialZip = $null
    $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
    Set-Content -LiteralPath "$zipPath.sha256" -Value "$hash  $zipName" -Encoding ASCII

    Write-Host ''
    Write-Host 'PORTABLE_BUILD_SUCCESS'
    Write-Host "PORTABLE_STAGING=$PackageDir"
    Write-Host "PORTABLE_PACKAGE=$zipPath"
    Write-Host "NODE_VERSION=$($release.version)"
    Write-Host "ZIP_SIZE_BYTES=$((Get-Item $zipPath).Length)"
    Write-Host "ZIP_ENTRIES=$zipEntryCount"
    Write-Host "SHA256=$hash"
} catch {
    if ($partialZip -and (Test-Path $partialZip)) { Remove-Item -LiteralPath $partialZip -Force -ErrorAction SilentlyContinue }
    Write-Error $_
    exit 1
} finally {
    if ($lockStream) { $lockStream.Dispose() }
    if ($ownsLock -and (Test-Path $LockPath)) { Remove-Item -LiteralPath $LockPath -Force -ErrorAction SilentlyContinue }
}
