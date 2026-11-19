$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$autoStart = Join-Path $PSScriptRoot 'AutoStart-Dashboard.ps1'
$node = (Get-Command node -ErrorAction Stop).Source
$taskName = 'Tunnel Dashboard Auto Startup'
$powerShell = Join-Path $PSHOME 'powershell.exe'
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $autoStart + '" -NodePath "' + $node + '"'
$action = New-ScheduledTaskAction -Execute $powerShell -Argument $arguments -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Starts the local Tunnel Dashboard and reconnects the configured Tunnel after user sign-in. Does not reset Context.' -Force | Out-Null
Write-Output "Registered: $taskName"
Write-Output "Trigger: At logon for $env:USERNAME"
Write-Output 'Mode: hidden, duplicate-safe, no Context reset'
