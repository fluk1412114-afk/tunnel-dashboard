$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$autoStart = Join-Path $PSScriptRoot 'AutoStart-Dashboard.ps1'
$server = Join-Path $root 'server.mjs'
$taskName = 'Tunnel Dashboard Auto Startup'

if (-not (Test-Path -LiteralPath $autoStart -PathType Leaf)) { throw "AutoStart script is missing: $autoStart" }
if (-not (Test-Path -LiteralPath $server -PathType Leaf)) { throw "Dashboard entry point is missing: $server" }

# Prefer the Node.js runtime shipped with the portable release.
$portableNode = Join-Path $root 'runtime\node.exe'
if (Test-Path -LiteralPath $portableNode -PathType Leaf) {
    $node = (Resolve-Path -LiteralPath $portableNode).Path
    $nodeSource = 'Portable runtime'
} else {
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCommand) { $nodeCommand = Get-Command node -ErrorAction SilentlyContinue }
    if (-not $nodeCommand) { throw 'Node.js was not found. Use the complete portable ZIP or install Node.js 22 LTS.' }
    $node = $nodeCommand.Source
    $nodeSource = 'System Node.js fallback'
}

$powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $powerShell -PathType Leaf)) { throw "Windows PowerShell executable was not found: $powerShell" }

$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $autoStart + '" -NodePath "' + $node + '"'
$action = New-ScheduledTaskAction -Execute $powerShell -Argument $arguments -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Starts the local Tunnel Dashboard and starts the configured Tunnel once after user sign-in. Does not reset Context.' -Force | Out-Null

Write-Output "Registered: $taskName"
Write-Output "Trigger: At logon for $env:USERNAME"
Write-Output "Node.js: $node ($nodeSource)"
Write-Output 'Mode: hidden, duplicate-safe, one Tunnel start request, no Context reset'
