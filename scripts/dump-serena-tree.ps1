$ErrorActionPreference = 'Stop'

# Read-only Serena / PowerShell process tree dump.
# This script only reads Win32_Process. It never stops, restarts or modifies any process,
# service, registry key or system file.
$allProcesses = @(Get-CimInstance -ClassName Win32_Process)
$byId = @{}
$children = @{}
foreach ($item in $allProcesses) {
    $processId = [int]$item.ProcessId
    $parentId = [int]$item.ParentProcessId
    $byId[$processId] = $item
    if (-not $children.ContainsKey($parentId)) {
        $children[$parentId] = [System.Collections.Generic.List[int]]::new()
    }
    $children[$parentId].Add($processId)
}

# Related = processes whose command line names Serena or the Serena LSP script, plus the
# PowerShell processes inside those trees. A Serena LSP whose parent already exited is still
# matched here, so orphaned processes stay visible.
$related = [System.Collections.Generic.HashSet[int]]::new()
$queue = [System.Collections.Generic.Queue[int]]::new()
foreach ($item in $allProcesses) {
    $line = [string]$item.CommandLine
    if (-not $line) { continue }
    # The shells that run this dump (or the sibling count script) carry the file name in their own
    # command line; never mistake them for Serena processes.
    if ($line -match '(?i)(dump|count)-serena[a-z-]*\.ps1') { continue }
    if ($line -match '(?i)serena' -or $line -match '(?i)Start-EditorServices\.ps1') {
        $processId = [int]$item.ProcessId
        if ($related.Add($processId)) { $queue.Enqueue($processId) }
    }
}
while ($queue.Count -gt 0) {
    $processId = $queue.Dequeue()
    if (-not $children.ContainsKey($processId)) { continue }
    foreach ($childId in $children[$processId]) {
        $child = $byId[$childId]
        if ($child -and ([string]$child.Name -match '(?i)^(powershell|pwsh)\.exe$')) {
            if ($related.Add($childId)) { $queue.Enqueue($childId) }
        }
    }
}

$rows = @()
foreach ($processId in $related) {
    $item = $byId[$processId]
    $parentId = [int]$item.ParentProcessId
    $parent = $null
    if ($parentId -gt 0 -and $byId.ContainsKey($parentId)) { $parent = $byId[$parentId] }

    $parentName = if ($parent) { [string]$parent.Name } else { '<gone>' }
    $parentAlive = if ($parent) { 'True' } else { 'False' }
    $grandParentAlive = 'Unknown'
    if ($parent) {
        $grandParentId = [int]$parent.ParentProcessId
        if ($grandParentId -gt 0 -and $byId.ContainsKey($grandParentId)) { $grandParentAlive = 'True' } else { $grandParentAlive = 'False' }
    }

    $commandLine = [string]$item.CommandLine
    if ($commandLine.Length -gt 200) { $commandLine = $commandLine.Substring(0, 197) + '...' }
    $created = if ($item.CreationDate) { ([datetime]$item.CreationDate).ToString('yyyy-MM-dd HH:mm:ss') } else { '' }

    $rows += [pscustomobject][ordered]@{
        PID              = $processId
        PPID             = $parentId
        Name             = [string]$item.Name
        ParentName       = $parentName
        ParentAlive      = $parentAlive
        GrandParentAlive = $grandParentAlive
        Created          = $created
        CommandLine      = $commandLine
    }
}

$rows = @($rows | Sort-Object -Property Created, PID)

Write-Output ('Serena / PowerShell process tree (read-only) - {0}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
Write-Output ('Processes scanned: {0}; related processes: {1}' -f $allProcesses.Count, $rows.Count)
if ($rows.Count -eq 0) {
    Write-Output 'No Serena or related PowerShell process found.'
    exit 0
}

Write-Output ''
$rows | Format-Table -AutoSize | Out-String -Width 1000
