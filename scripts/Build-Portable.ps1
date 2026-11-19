$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$BuildRoot = Join-Path $ProjectRoot '.portable-build'
$DistDir = Join-Path $ProjectRoot 'dist'
$BuildStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$PackageDir = Join-Path $BuildRoot "TunnelDashboard-$BuildStamp"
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
    $exclude = @('.git','.serena','.portable-build','dist','node_modules','API_KEY.txt','.env')
    Get-ChildItem -LiteralPath $ProjectRoot -Force |
        Where-Object { $_.Name -notin $exclude -and $_.Name -notlike '.env.*' } |
        ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $PackageDir -Recurse -Force }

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
    $bridgeClient = Join-Path $stagedBridge 'node_modules\@modelcontextprotocol\client\package.json'
    if (-not (Test-Path $bridgeClient)) {
        if (-not (Test-Path (Join-Path $stagedBridge 'package-lock.json'))) {
            throw 'Bridge package-lock.json is missing; cannot install reproducible dependencies.'
        }
        Write-Host 'Installing Bridge dependencies into the staged package...'
        & $npmCmd ci --prefix $stagedBridge --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE" }
    } else {
        Write-Host 'Bridge dependencies are already present in the staged package.'
    }

    if (-not (Test-Path $bridgeClient)) { throw 'Bridge dependencies are missing from the package.' }

    $zipName = "TunnelDashboard-Windows-x64-Node22-$($release.version)-$BuildStamp.zip"
    $zipPath = Join-Path $DistDir $zipName
    $partialZip = "$zipPath.partial.zip"
    if (Test-Path $zipPath) { throw "Refusing to overwrite existing package: $zipPath" }
    if (Test-Path $partialZip) { Remove-Item -LiteralPath $partialZip -Force }

    $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
    if (-not $tar) { throw 'Windows tar.exe is required to create the portable ZIP package.' }
    Write-Host 'Creating ZIP archive (single pass)...'
    & $tar.Source -a -c -f $partialZip -C $PackageDir .
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $partialZip)) { throw "ZIP creation failed with exit code $LASTEXITCODE" }

    Write-Host 'Verifying ZIP integrity and checking for secrets...'
    $zip = [IO.Compression.ZipFile]::OpenRead($partialZip)
    try {
        $zipEntryCount = $zip.Entries.Count
        if ($zipEntryCount -lt 100) { throw "ZIP appears incomplete: only $zipEntryCount entries." }
        $badEntries = @($zip.Entries | Where-Object { $_.FullName -match '(^|/)(API_KEY\.txt|\.env|\.env\.[^/]+)$' })
        if ($badEntries.Count -gt 0) { throw "ZIP contains secret files: $($badEntries.FullName -join ', ')" }
        $names = @($zip.Entries.FullName | ForEach-Object { ($_ -replace '\\','/').TrimStart('./') })
        foreach ($required in @('runtime/node.exe','remote-mcp-bridge/node_modules/@modelcontextprotocol/client/package.json')) {
            if ($required -notin $names) { throw "Required package file is missing: $required" }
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
