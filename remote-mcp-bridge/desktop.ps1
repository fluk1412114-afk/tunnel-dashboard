param(
  [Parameter(Mandatory=$true)][ValidateSet('Screenshot','Click','TypeText','KeyPress','Scroll')][string]$Action,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$Delta = 0,
  [string]$Button = 'left',
  [string]$OutputPath = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class RemoteBridgeNative {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extraInfo);
}
'@
switch ($Action) {
  'Screenshot' {
    $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bitmap.Size)
    $bitmap.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose(); $bitmap.Dispose()
    Write-Output 'SCREENSHOT_OK'
  }
  'Click' {
    [RemoteBridgeNative]::SetCursorPos($X, $Y) | Out-Null
    if ($Button -eq 'right') { $down = 0x0008; $up = 0x0010 }
    elseif ($Button -eq 'middle') { $down = 0x0020; $up = 0x0040 }
    else { $down = 0x0002; $up = 0x0004 }
    [RemoteBridgeNative]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
    [RemoteBridgeNative]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
    Write-Output 'CLICK_OK'
  }
  'TypeText' {
    [System.Windows.Forms.Clipboard]::SetText($env:REMOTE_BRIDGE_TEXT)
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    Write-Output 'TYPE_OK'
  }
  'KeyPress' {
    [System.Windows.Forms.SendKeys]::SendWait($env:REMOTE_BRIDGE_KEY)
    Write-Output 'KEY_OK'
  }
  'Scroll' {
    [RemoteBridgeNative]::SetCursorPos($X, $Y) | Out-Null
    [RemoteBridgeNative]::mouse_event(0x0800, 0, 0, ($Delta * 120), [UIntPtr]::Zero)
    Write-Output 'SCROLL_OK'
  }
}
