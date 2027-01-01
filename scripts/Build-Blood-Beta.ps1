param([string]$OutputDirectory = '')
$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$BuildRoot = Join-Path $env:TEMP "td-blood-beta-build-$Stamp"
$BuildSource = Join-Path $BuildRoot 'source'
$OutputDirectory = if ($OutputDirectory) { [IO.Path]::GetFullPath($OutputDirectory) } else { Join-Path $ProjectRoot 'releases/blood-beta' }
$BloodCompiler = Join-Path $env:TEMP 'td-blood-0.0.29-verification/unpacked/bin/blood.exe'
$BloodService = Join-Path $env:TEMP 'td-blood-core-service.exe'
$BloodWorker = Join-Path $env:TEMP 'td-blood-core-persistent.exe'
$BetaVersion = '0.5.9-beta.1'

function Assert-File([string]$Path) { if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Required file missing: $Path" } }
function Set-JsonVersion([string]$Path, [string]$Version) {
    $value = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    $value.version = $Version
    [IO.File]::WriteAllText($Path, ($value | ConvertTo-Json -Depth 100), [Text.UTF8Encoding]::new($false))
}
try {
    New-Item -ItemType Directory -Force -Path $BuildRoot,$OutputDirectory | Out-Null
    foreach ($file in @($BloodCompiler,$BloodService,$BloodWorker)) { Assert-File $file }
    $compilerVersion = (& $BloodCompiler --version 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $compilerVersion -notmatch 'blood 0\.0\.29') { throw "Expected Blood 0.0.29, got: $compilerVersion" }
    $bloodHashes = [ordered]@{
        compiler = (Get-FileHash $BloodCompiler -Algorithm SHA256).Hash
        service = (Get-FileHash $BloodService -Algorithm SHA256).Hash
        persistentWorker = (Get-FileHash $BloodWorker -Algorithm SHA256).Hash
    }

    foreach ($relative in @('experiments/blood-core-service','experiments/blood-core-persistent')) {
        Push-Location (Join-Path $ProjectRoot $relative)
        try {
            & $BloodCompiler check
            if ($LASTEXITCODE -ne 0) { throw "Blood check failed: $relative" }
            & $BloodCompiler test --show-output
            if ($LASTEXITCODE -ne 0) { throw "Blood tests failed: $relative" }
            & $BloodCompiler lint
            if ($LASTEXITCODE -ne 0) { throw "Blood lint failed: $relative" }
        } finally { Pop-Location }
    }

    $env:TD_BLOOD_CORE_EXE = $BloodService
    $env:TD_BLOOD_CORE_PERSISTENT_EXE = $BloodWorker
    & node --test (Join-Path $ProjectRoot 'remote-mcp-bridge/blood-core-client.test.mjs') (Join-Path $ProjectRoot 'remote-mcp-bridge/blood-core-persistent-client.test.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Blood binary integration tests failed.' }
    Remove-Item Env:TD_BLOOD_CORE_EXE,Env:TD_BLOOD_CORE_PERSISTENT_EXE -ErrorAction SilentlyContinue

    $excluded = @(
        (Join-Path $ProjectRoot '.git'),(Join-Path $ProjectRoot '.agents'),
        (Join-Path $ProjectRoot '.serena'),(Join-Path $ProjectRoot '.cloud-attachments'),
        (Join-Path $ProjectRoot '.freebuff'),(Join-Path $ProjectRoot '.portable-build'),
        (Join-Path $ProjectRoot 'node_modules'),(Join-Path $ProjectRoot 'dist'),
        (Join-Path $ProjectRoot 'releases'),(Join-Path $ProjectRoot '_archive'),
        (Join-Path $ProjectRoot 'Tunnel Dashboard (TD) BLOOD'),
        (Join-Path $ProjectRoot 'apps/desktop/node_modules'),
        (Join-Path $ProjectRoot 'apps/desktop/dist'),
        (Join-Path $ProjectRoot 'apps/desktop/src-tauri/target'),
        (Join-Path $ProjectRoot 'apps/desktop/src-tauri/resources/backend')
    )
    $robocopy = (Get-Command robocopy.exe -ErrorAction Stop).Source
    & $robocopy $ProjectRoot $BuildSource /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XD $excluded
    if ($LASTEXITCODE -ge 8) { throw "Source copy failed: robocopy $LASTEXITCODE" }

    Set-JsonVersion (Join-Path $BuildSource 'package.json') $BetaVersion
    Set-JsonVersion (Join-Path $BuildSource 'apps/desktop/package.json') $BetaVersion
    $tauriPath = Join-Path $BuildSource 'apps/desktop/src-tauri/tauri.conf.json'
    $tauri = Get-Content $tauriPath -Raw | ConvertFrom-Json
    $tauri.productName = 'Tunnel Dashboard Blood Beta'
    $tauri.version = $BetaVersion
    $tauri.identifier = 'com.tunneldashboard.desktop.bloodbeta'
    $tauri.app.windows[0].title = 'Tunnel Dashboard Blood Beta'
    $tauri.bundle.targets = @('nsis')
    [IO.File]::WriteAllText($tauriPath, ($tauri | ConvertTo-Json -Depth 100), [Text.UTF8Encoding]::new($false))
    $cargoPath = Join-Path $BuildSource 'apps/desktop/src-tauri/Cargo.toml'
    $cargoText = Get-Content $cargoPath -Raw
    $cargoText = [regex]::Replace($cargoText, '(?m)^version\s*=\s*"[^"]+"', ('version = "' + $BetaVersion + '"'), 1)
    [IO.File]::WriteAllText($cargoPath, $cargoText, [Text.UTF8Encoding]::new($false))

    $buildDesktop = Join-Path $BuildSource 'scripts/Build-Desktop.ps1'
    $buildText = Get-Content $buildDesktop -Raw
    $anchor = '$ArchiveRoot = Join-Path $ProjectRoot ''_archive/backend-backups'''
    if (-not $buildText.Contains($anchor)) { throw 'Build-Desktop insertion point missing.' }
    $injection = @'
# Blood Beta payload; isolated build copy only.
$BloodRuntimeResource = Join-Path $tempResource 'blood-runtime'
New-Item -ItemType Directory -Force -Path $BloodRuntimeResource | Out-Null
$BloodServiceSource = Join-Path $env:TEMP 'td-blood-core-service.exe'
$BloodWorkerSource = Join-Path $env:TEMP 'td-blood-core-persistent.exe'
Copy-Item -LiteralPath $BloodServiceSource -Destination (Join-Path $BloodRuntimeResource 'blood-core-service.exe')
Copy-Item -LiteralPath $BloodWorkerSource -Destination (Join-Path $BloodRuntimeResource 'blood-core-persistent.exe')
$BloodManifest = [ordered]@{
 channel = 'beta'
 appVersion = '0.5.9-beta.1'
 bloodCompilerVersion = '0.0.29'
 protocolVersion = 1
 defaultRuntime = 'node'
 bloodRuntimeEnabledByDefault = $false
 productionJobExecutionEnabled = $false
 safetyGateAuthority = 'node'
 binaries = [ordered]@{
  service = (Get-FileHash (Join-Path $BloodRuntimeResource 'blood-core-service.exe') -Algorithm SHA256).Hash
  persistentWorker = (Get-FileHash (Join-Path $BloodRuntimeResource 'blood-core-persistent.exe') -Algorithm SHA256).Hash
 }
}
Set-Content (Join-Path $BloodRuntimeResource 'manifest.json') -Value ($BloodManifest | ConvertTo-Json -Depth 10) -Encoding UTF8
$BloodHealthCheck = @"
import { fileURLToPath } from 'node:url';
import { createBloodCorePersistentClient } from '../remote-mcp-bridge/blood-core-persistent-client.mjs';
const executable = fileURLToPath(new URL('./blood-core-persistent.exe', import.meta.url));
const client = createBloodCorePersistentClient({ executable, requestTimeoutMs: 5000 });
try {
 const hello = await client.hello();
 if (hello.status !== 'ok' || hello.result !== 'td-blood-core-persistent/0.1.0') throw new Error('Blood hello failed');
 const health = await client.health();
 if (health.status !== 'ok' || health.result !== 'ready') throw new Error('Blood health failed');
 const transition = await client.transition({ state: 'queued', event: 'start' });
 if (transition.status !== 'ok' || transition.result !== 'running') throw new Error('Blood transition failed');
 process.stdout.write(JSON.stringify({ status:'ready', hello:hello.result, health:health.result, transition:transition.result }) + '\n');
} finally { await client.close(); }
"@
Set-Content (Join-Path $BloodRuntimeResource 'health-check.mjs') -Value $BloodHealthCheck -Encoding UTF8
& (Join-Path $portableStage 'runtime/node.exe') (Join-Path $BloodRuntimeResource 'health-check.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Packaged Blood health check failed.' }
'@
    $buildText = $buildText.Replace($anchor, $injection + [Environment]::NewLine + $anchor)
    Set-Content $buildDesktop -Value $buildText -Encoding UTF8

    $env:CARGO_BUILD_JOBS = '2'
    $stdout = Join-Path $BuildRoot 'build.stdout.log'
    $stderr = Join-Path $BuildRoot 'build.stderr.log'
    # Invoke synchronously; Start-Process -Wait can block on lingering descendants or redirected handles.
    Push-Location $BuildSource
    try {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $buildDesktop -Bundles nsis 1> $stdout 2> $stderr
        $buildExit = $LASTEXITCODE
    } finally { Pop-Location }
    if ($buildExit -ne 0) {
        Get-Content $stdout -Tail 100 -ErrorAction SilentlyContinue | Write-Host
        Get-Content $stderr -Tail 100 -ErrorAction SilentlyContinue | Write-Host
        throw "Installer build failed: exit $buildExit"
    }
    $built = @(Get-ChildItem (Join-Path $BuildSource 'releases') -Filter '*0.5.9-beta.1*setup.exe' -File)
    if ($built.Count -ne 1) { throw "Expected one beta setup.exe, found $($built.Count)" }
    $destination = Join-Path $OutputDirectory $built[0].Name
    [IO.File]::Copy($built[0].FullName, $destination, $true)
    $installerHash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash
    [IO.File]::WriteAllText("$destination.sha256", "$installerHash  $($built[0].Name)" + [Environment]::NewLine, [Text.Encoding]::ASCII)
    $manifestPath = Join-Path $BuildSource 'apps/desktop/src-tauri/resources/backend/blood-runtime/manifest.json'
    $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
    $manifest | Add-Member installerSha256 $installerHash -Force
    $manifestJson = $manifest | ConvertTo-Json -Depth 10
    [IO.File]::WriteAllText((Join-Path $OutputDirectory 'blood-beta-build-manifest.json'), $manifestJson, [Text.UTF8Encoding]::new($false))
    Write-Host 'BLOOD_BETA_BUILD_SUCCESS'
    Write-Host "INSTALLER=$destination"
    Write-Host "SIZE_BYTES=$((Get-Item $destination).Length)"
    Write-Host "SHA256=$installerHash"
    Write-Host "BLOOD_SERVICE_SHA256=$($bloodHashes.service)"
    Write-Host "BLOOD_WORKER_SHA256=$($bloodHashes.persistentWorker)"
    Write-Host "ISOLATED_BUILD_SOURCE=$BuildSource"
} catch {
    Write-Error $_
    exit 1
}