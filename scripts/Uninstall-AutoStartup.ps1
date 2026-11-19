$ErrorActionPreference = 'Stop'
$taskName = 'Tunnel Dashboard Auto Startup'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Output "Removed: $taskName"
} else {
  Write-Output "Not installed: $taskName"
}
