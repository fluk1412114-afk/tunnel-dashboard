$ErrorActionPreference = 'Stop'
# Node.js sends JSON Lines as UTF-8; PowerShell 5.1 otherwise may decode redirected stdin using the active OEM code page.
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class RemoteBridgeNative {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extraInfo);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [StructLayout(LayoutKind.Sequential)] private struct KeyboardInput { public ushort virtualKey; public ushort scanCode; public uint flags; public uint time; public UIntPtr extraInfo; }
  [StructLayout(LayoutKind.Sequential)] private struct MouseInput { public int dx; public int dy; public uint mouseData; public uint flags; public uint time; public UIntPtr extraInfo; }
  [StructLayout(LayoutKind.Explicit)] private struct InputUnion { [FieldOffset(0)] public KeyboardInput keyboard; [FieldOffset(0)] public MouseInput mouse; }
  [StructLayout(LayoutKind.Sequential)] private struct Input { public uint type; public InputUnion data; }
  [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint inputCount, Input[] inputs, int inputSize);
  public static bool SendCtrlV() {
    const uint keyboard = 1; const uint keyUp = 0x0002;
    Input[] inputs = new Input[4];
    inputs[0].type = keyboard; inputs[0].data.keyboard.virtualKey = 0x11;
    inputs[1].type = keyboard; inputs[1].data.keyboard.virtualKey = 0x56;
    inputs[2].type = keyboard; inputs[2].data.keyboard.virtualKey = 0x56; inputs[2].data.keyboard.flags = keyUp;
    inputs[3].type = keyboard; inputs[3].data.keyboard.virtualKey = 0x11; inputs[3].data.keyboard.flags = keyUp;
    return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) == inputs.Length;
  }
  public static bool ActivateWindow(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    ShowWindowAsync(hWnd, 9);
    uint targetPid; uint targetThread = GetWindowThreadProcessId(hWnd, out targetPid);
    uint currentThread = GetCurrentThreadId();
    IntPtr foreground = GetForegroundWindow(); uint foregroundPid; uint foregroundThread = foreground == IntPtr.Zero ? 0 : GetWindowThreadProcessId(foreground, out foregroundPid);
    bool attachedTarget = targetThread != 0 && targetThread != currentThread && AttachThreadInput(currentThread, targetThread, true);
    bool attachedForeground = foregroundThread != 0 && foregroundThread != currentThread && foregroundThread != targetThread && AttachThreadInput(currentThread, foregroundThread, true);
    try { BringWindowToTop(hWnd); return SetForegroundWindow(hWnd); }
    finally { if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false); if (attachedTarget) AttachThreadInput(currentThread, targetThread, false); }
  }
}
"@
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $requestId = $null
  try {
    $request = $line | ConvertFrom-Json
    $requestId = [string]$request.id
    $action = [string]$request.action
    $options = $request.options
    switch ($action) {
      'Screenshot' {
        $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
        try {
          $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
          try { $graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bitmap.Size); $bitmap.Save([string]$options.outputPath, [System.Drawing.Imaging.ImageFormat]::Png) }
          finally { $graphics.Dispose() }
        } finally { $bitmap.Dispose() }
        $output = 'SCREENSHOT_OK'
      }
      'ScreenInfo' {
        $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $screens = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object { @{ deviceName = $_.DeviceName; primary = $_.Primary; bounds = @{ x = $_.Bounds.X; y = $_.Bounds.Y; width = $_.Bounds.Width; height = $_.Bounds.Height } } })
        $output = @{ x = $bounds.Left; y = $bounds.Top; width = $bounds.Width; height = $bounds.Height; monitorCount = $screens.Count; monitors = $screens } | ConvertTo-Json -Compress -Depth 6
      }
      'FocusWindow' {
        $target = Get-Process -Id ([int]$options.processId) -ErrorAction Stop
        if ($target.MainWindowHandle -eq 0) { throw "Process $($options.processId) has no main window." }
        if (-not [RemoteBridgeNative]::ActivateWindow($target.MainWindowHandle)) { throw "Windows did not grant foreground focus to process $($options.processId)." }
        Start-Sleep -Milliseconds 100
        $output = @{ processId = $target.Id; processName = $target.ProcessName; title = $target.MainWindowTitle; focused = $true } | ConvertTo-Json -Compress
      }
      'GetWindows' {
        $windows = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle) } | Sort-Object ProcessName | ForEach-Object { @{ processId = $_.Id; processName = $_.ProcessName; title = $_.MainWindowTitle } })
        $output = ConvertTo-Json -InputObject $windows -Compress -Depth 5
      }
      'Move' {
        if (-not [RemoteBridgeNative]::SetCursorPos([int]$options.x, [int]$options.y)) { throw 'SetCursorPos failed.' }
        $output = 'MOVE_OK'
      }
      'Drag' {
        if (-not [RemoteBridgeNative]::SetCursorPos([int]$options.fromX, [int]$options.fromY)) { throw 'Could not move to drag origin.' }
        if ($options.button -eq 'right') { $down = 0x0008; $up = 0x0010 }
        elseif ($options.button -eq 'middle') { $down = 0x0020; $up = 0x0040 }
        else { $down = 0x0002; $up = 0x0004 }
        [RemoteBridgeNative]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 40
        if (-not [RemoteBridgeNative]::SetCursorPos([int]$options.toX, [int]$options.toY)) { throw 'Could not move to drag destination.' }
        Start-Sleep -Milliseconds 40
        [RemoteBridgeNative]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
        $output = 'DRAG_OK'
      }
      'Click' {
        [RemoteBridgeNative]::SetCursorPos([int]$options.x, [int]$options.y) | Out-Null
        if ($options.button -eq 'right') { $down = 0x0008; $up = 0x0010 }
        elseif ($options.button -eq 'middle') { $down = 0x0020; $up = 0x0040 }
        else { $down = 0x0002; $up = 0x0004 }
        [RemoteBridgeNative]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
        [RemoteBridgeNative]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
        $output = 'CLICK_OK'
      }
      'TypeText' {
        $text = [string]$options.text
        $clipboardReady = $false
        for ($attempt = 0; $attempt -lt 5; $attempt++) {
          try {
            [System.Windows.Forms.Clipboard]::SetText($text, [System.Windows.Forms.TextDataFormat]::UnicodeText)
            if ([System.Windows.Forms.Clipboard]::ContainsText([System.Windows.Forms.TextDataFormat]::UnicodeText) -and [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText) -ceq $text) { $clipboardReady = $true; break }
          } catch { if ($attempt -eq 4) { throw "Clipboard write failed after retries: $($_.Exception.Message)" } }
          Start-Sleep -Milliseconds 40
        }
        if (-not $clipboardReady) { throw 'Clipboard verification failed; paste was not sent.' }
        Start-Sleep -Milliseconds 40
        if (-not [RemoteBridgeNative]::SendCtrlV()) { throw 'SendInput could not dispatch the Ctrl+V keystrokes.' }
        $output = 'TYPE_DISPATCHED'
      }
      'KeyPress' { [System.Windows.Forms.SendKeys]::SendWait([string]$options.key); $output = 'KEY_OK' }
      'Scroll' {
        [RemoteBridgeNative]::SetCursorPos([int]$options.x, [int]$options.y) | Out-Null
        [RemoteBridgeNative]::mouse_event(0x0800, 0, 0, ([int]$options.delta * 120), [UIntPtr]::Zero)
        $output = 'SCROLL_OK'
      }
      default { throw "Unsupported desktop action: $action" }
    }
    @{ id = $requestId; ok = $true; output = $output } | ConvertTo-Json -Compress -Depth 4 | ForEach-Object { [Console]::Out.WriteLine($_) }
  } catch {
    @{ id = $requestId; ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress -Depth 4 | ForEach-Object { [Console]::Out.WriteLine($_) }
  }
}
