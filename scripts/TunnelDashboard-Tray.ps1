$ErrorActionPreference = 'Stop'
$Base = 'http://127.0.0.1:3211'
$IconPath = Join-Path $PSScriptRoot 'TunnelDashboard.ico'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$mutex = [Threading.Mutex]::new($false, 'Local\TunnelDashboardTray')
if (-not $mutex.WaitOne(0)) { $mutex.Dispose(); exit 0 }
function Show-TrayError([string]$Message) { [System.Windows.Forms.MessageBox]::Show($Message, 'Tunnel Dashboard', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error) | Out-Null }
function Open-Dashboard { try { Start-Process $Base } catch { Show-TrayError ('เปิดหน้า TD ไม่สำเร็จ: ' + $_.Exception.Message) } }
function Exit-Dashboard {
    $answer = [System.Windows.Forms.MessageBox]::Show('ต้องการปิด Tunnel Dashboard และหยุด Backend / Tunnel ที่ TD จัดการอยู่หรือไม่?', 'Exit Tunnel Dashboard', [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Question)
    if ($answer -ne [System.Windows.Forms.DialogResult]::Yes) { return }

    $stopError = ''
    $shutdownError = ''
    try {
        Invoke-RestMethod -Uri ($Base + '/api/stop') -Method Post -TimeoutSec 90 | Out-Null
    } catch {
        $stopError = $_.Exception.Message
    }

    try {
        Invoke-RestMethod -Uri ($Base + '/api/shutdown') -Method Post -TimeoutSec 15 | Out-Null
    } catch {
        $shutdownError = $_.Exception.Message
    }

    # Exit the desktop app even when its local API is already unavailable.
    $desktop = Get-Process -Name 'tunnel-dashboard' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($desktop -and -not $desktop.HasExited) {
        [void]$desktop.CloseMainWindow()
        if (-not $desktop.WaitForExit(5000)) {
            & taskkill.exe /PID $desktop.Id /T /F 2>$null | Out-Null
        }
    }

    $script:trayIcon.Visible = $false
    $script:trayIcon.Dispose()
    $script:contextMenu.Dispose()
    [System.Windows.Forms.Application]::ExitThread()

    if ($shutdownError) {
        Show-TrayError ('ปิด TD แล้ว แต่ Backend ไม่ตอบสนอง จึงปิดโปรแกรมโดยตรง: ' + $shutdownError)
    } elseif ($stopError) {
        Show-TrayError ('ปิด TD แล้ว แต่ไม่สามารถยืนยันการหยุด Tunnel ได้: ' + $stopError)
    }
}
$script:contextMenu = [System.Windows.Forms.ContextMenuStrip]::new()
$openItem = [System.Windows.Forms.ToolStripMenuItem]::new('เปิด Tunnel Dashboard')
$openItem.Add_Click({ Open-Dashboard })
$exitItem = [System.Windows.Forms.ToolStripMenuItem]::new('Exit - ปิด TD และหยุดการทำงาน')
$exitItem.Add_Click({ Exit-Dashboard })
[void]$script:contextMenu.Items.Add($openItem)
[void]$script:contextMenu.Items.Add([System.Windows.Forms.ToolStripSeparator]::new())
[void]$script:contextMenu.Items.Add($exitItem)
$script:trayIcon = [System.Windows.Forms.NotifyIcon]::new()
if (Test-Path -LiteralPath $IconPath) { $script:trayIcon.Icon = [System.Drawing.Icon]::new($IconPath) } else { $script:trayIcon.Icon = [System.Drawing.SystemIcons]::Application }
$script:trayIcon.Text = 'Tunnel Dashboard'
$script:trayIcon.ContextMenuStrip = $script:contextMenu
$script:trayIcon.Add_DoubleClick({ Open-Dashboard })
$script:trayIcon.Visible = $true
try { [System.Windows.Forms.Application]::Run([System.Windows.Forms.ApplicationContext]::new()) }
finally {
    if ($script:trayIcon) { $script:trayIcon.Visible = $false; $script:trayIcon.Dispose() }
    if ($script:contextMenu) { $script:contextMenu.Dispose() }
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
