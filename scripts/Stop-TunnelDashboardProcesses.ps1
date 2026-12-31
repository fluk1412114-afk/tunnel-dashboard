param(
    [Parameter(Mandatory = $true)]
    [string]$InstallDir
)

$ErrorActionPreference = 'SilentlyContinue'
$root = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\') + '\'
$scriptName = 'Stop-TunnelDashboardProcesses.ps1'

$targets = @(Get-CimInstance Win32_Process | Where-Object {
    if ($_.ProcessId -eq $PID) { return $false }

    $executable = $_.ExecutablePath
    if ($executable -and $executable.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
        return $true
    }

    $commandLine = $_.CommandLine
    if ($commandLine -and $commandLine.IndexOf($root, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
        if ($commandLine.IndexOf($scriptName, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $false }
        return $_.Name -match '^(powershell|pwsh|node|tunnel-client|td-[^\\]+)\.exe$'
    }

    return $false
})

foreach ($target in $targets) {
    Stop-Process -Id $target.ProcessId -Force -ErrorAction SilentlyContinue
}

$deadline = (Get-Date).AddSeconds(10)
while ((Get-Date) -lt $deadline) {
    $alive = @($targets | Where-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
    if ($alive.Count -eq 0) { break }
    Start-Sleep -Milliseconds 250
}

exit 0
