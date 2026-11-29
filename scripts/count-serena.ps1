$ErrorActionPreference = 'Stop'

# Read-only process inventory. This script intentionally never stops or modifies processes.
$allProcesses = @(Get-CimInstance -ClassName Win32_Process)
$powerShellProcesses = @($allProcesses | Where-Object { $_.Name -in @('powershell.exe', 'pwsh.exe') })
$aliveProcessIds = [System.Collections.Generic.HashSet[int]]::new()
foreach ($process in $allProcesses) {
    [void]$aliveProcessIds.Add([int]$process.ProcessId)
}

$serenaProcesses = @($powerShellProcesses | Where-Object {
    $line = [string]$_.CommandLine
    $line -and
    $line -match '(?i)Start-EditorServices\.ps1' -and
    $line -match '(?i)-HostName\s+["'']?SolidLSP["'']?' -and
    $line -notmatch '(?i)TunnelDashboard-[A-Za-z]+\.ps1'
})
$orphanedSerenaProcesses = @($serenaProcesses | Where-Object {
    -not $aliveProcessIds.Contains([int]$_.ParentProcessId)
})

Write-Output "Total PowerShell processes: $($powerShellProcesses.Count)"
Write-Output "Serena SolidLSP processes: $($serenaProcesses.Count)"
Write-Output "Orphaned Serena SolidLSP processes: $($orphanedSerenaProcesses.Count)"
