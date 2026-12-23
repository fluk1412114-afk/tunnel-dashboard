$ErrorActionPreference = 'Stop'
# Node.js sends JSON Lines as UTF-8; PowerShell 5.1 otherwise may decode redirected stdin using the active OEM code page.
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class RemoteBridgeNative {
  private static readonly object WriteLock = new object();
  public static void WriteLine(string line) { lock (WriteLock) { Console.Out.WriteLine(line); Console.Out.Flush(); } }
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extraInfo);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool Process32FirstW(IntPtr snapshot, ref PROCESSENTRY32W entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool Process32NextW(IntPtr snapshot, ref PROCESSENTRY32W entry);
  [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct PROCESSENTRY32W { public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID; public uint th32ModuleID; public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase; public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile; }
  private static Dictionary<uint, string> GetProcessNames() {
    var names = new Dictionary<uint, string>();
    IntPtr snapshot = CreateToolhelp32Snapshot(0x00000002, 0);
    if (snapshot == IntPtr.Zero || snapshot == new IntPtr(-1)) return names;
    try {
      var entry = new PROCESSENTRY32W();
      entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
      if (Process32FirstW(snapshot, ref entry)) {
        do {
          string file = entry.szExeFile ?? "";
          if (file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) file = file.Substring(0, file.Length - 4);
          names[entry.th32ProcessID] = file;
        } while (Process32NextW(snapshot, ref entry));
      }
    } finally { CloseHandle(snapshot); }
    return names;
  }
  public static string[][] GetVisibleWindows() {
    var names = GetProcessNames();
    var windows = new List<string[]>();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      int length = GetWindowTextLength(hWnd);
      if (length <= 0) return true;
      var title = new StringBuilder(length + 1);
      GetWindowText(hWnd, title, title.Capacity);
      string text = title.ToString();
      if (string.IsNullOrWhiteSpace(text)) return true;
      uint processId;
      GetWindowThreadProcessId(hWnd, out processId);
      string name;
      if (!names.TryGetValue(processId, out name)) name = "";
      windows.Add(new string[] { processId.ToString(), name, text });
      return true;
    }, IntPtr.Zero);
    return windows.ToArray();
  }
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
  public static bool SendKeyChord(ushort[] virtualKeys) {
    if (virtualKeys == null || virtualKeys.Length == 0) return false;
    Input[] inputs = new Input[virtualKeys.Length * 2];
    for (int i = 0; i < virtualKeys.Length; i++) {
      inputs[i].type = 1;
      inputs[i].data.keyboard.virtualKey = virtualKeys[i];
    }
    for (int i = 0; i < virtualKeys.Length; i++) {
      int source = virtualKeys.Length - 1 - i;
      int target = virtualKeys.Length + i;
      inputs[target].type = 1;
      inputs[target].data.keyboard.virtualKey = virtualKeys[source];
      inputs[target].data.keyboard.flags = 0x0002;
    }
    return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) == inputs.Length;
  }
  public static bool ActivateWindow(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    ShowWindowAsync(hWnd, 3);
    uint targetPid; uint targetThread = GetWindowThreadProcessId(hWnd, out targetPid);
    uint currentThread = GetCurrentThreadId();
    IntPtr foreground = GetForegroundWindow(); uint foregroundPid; uint foregroundThread = foreground == IntPtr.Zero ? 0 : GetWindowThreadProcessId(foreground, out foregroundPid);
    bool attachedTarget = targetThread != 0 && targetThread != currentThread && AttachThreadInput(currentThread, targetThread, true);
    bool attachedForeground = foregroundThread != 0 && foregroundThread != currentThread && foregroundThread != targetThread && AttachThreadInput(currentThread, foregroundThread, true);
    try {
      BringWindowToTop(hWnd);
      SetForegroundWindow(hWnd);
      System.Threading.Thread.Sleep(200);
      return IsForegroundProcess(targetPid) && IsZoomed(hWnd);
    } finally { if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false); if (attachedTarget) AttachThreadInput(currentThread, targetThread, false); }
  }
  public static bool IsForegroundProcess(uint processId) {
    IntPtr foreground = GetForegroundWindow();
    if (foreground == IntPtr.Zero) return false;
    uint foregroundPid;
    GetWindowThreadProcessId(foreground, out foregroundPid);
    return foregroundPid == processId;
  }
}
public static class RemoteBridgeInputGuard {
  private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] private struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; }
  [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetWindowsHookEx(int idHook, HookProc callback, IntPtr hMod, uint threadId);
  [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll", SetLastError = true)] private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint vk);
  [DllImport("user32.dll")] private static extern int GetMessage(out MSG msg, IntPtr hWnd, uint filterMin, uint filterMax);
  [DllImport("user32.dll")] private static extern bool TranslateMessage(ref MSG msg);
  [DllImport("user32.dll")] private static extern IntPtr DispatchMessage(ref MSG msg);
  private const int WH_KEYBOARD_LL = 13; private const int WH_MOUSE_LL = 14; private const uint WM_HOTKEY = 0x0312;
  private const int HOTKEY_TAKE = 0x5441; private const int HOTKEY_RETURN = 0x5442;
  private static HookProc keyboardProc;
  private static HookProc mouseProc;
  private static long suppressUntil;
  private static long lastUserEvent;
  private static bool started;
  public static bool HooksActive;
  public static bool HotkeysActive;
  public static bool Start() {
    if (started) return true;
    started = true;
    var thread = new System.Threading.Thread(ThreadMain);
    thread.IsBackground = true;
    thread.Start();
    return true;
  }
  public static void SuppressUserInput(int ms) {
    long until = DateTime.UtcNow.Ticks + ms * TimeSpan.TicksPerMillisecond;
    if (until > System.Threading.Interlocked.Read(ref suppressUntil)) System.Threading.Interlocked.Exchange(ref suppressUntil, until);
  }
  private static void ThreadMain() {
    keyboardProc = KeyboardHook; mouseProc = MouseHook;
    IntPtr keyboard = SetWindowsHookEx(WH_KEYBOARD_LL, keyboardProc, IntPtr.Zero, 0);
    IntPtr mouse = SetWindowsHookEx(WH_MOUSE_LL, mouseProc, IntPtr.Zero, 0);
    HooksActive = keyboard != IntPtr.Zero && mouse != IntPtr.Zero;
    bool take = RegisterHotKey(IntPtr.Zero, HOTKEY_TAKE, 0x0001 | 0x0002, 0x51);
    bool ret = RegisterHotKey(IntPtr.Zero, HOTKEY_RETURN, 0x0001 | 0x0002, 0x52);
    HotkeysActive = take && ret;
    RemoteBridgeNative.WriteLine("{\"event\":\"controlGuard\",\"active\":" + (HooksActive ? "true" : "false") + ",\"hotkeys\":" + (HotkeysActive ? "true" : "false") + "}");
    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
      if (msg.message == WM_HOTKEY) {
        int id = msg.wParam.ToInt32();
        string name = id == HOTKEY_TAKE ? "takeControl" : (id == HOTKEY_RETURN ? "returnControl" : "unknown");
        RemoteBridgeNative.WriteLine("{\"event\":\"hotkey\",\"name\":\"" + name + "\"}");
      }
    }
  }
  private static void ReportUserInput(string kind) {
    if (DateTime.UtcNow.Ticks < System.Threading.Interlocked.Read(ref suppressUntil)) return;
    long now = DateTime.UtcNow.Ticks;
    long last = System.Threading.Interlocked.Read(ref lastUserEvent);
    if (now - last < TimeSpan.TicksPerMillisecond * 300) return;
    if (System.Threading.Interlocked.CompareExchange(ref lastUserEvent, now, last) != last) return;
    RemoteBridgeNative.WriteLine("{\"event\":\"userInput\",\"kind\":\"" + kind + "\"}");
  }
  private static IntPtr KeyboardHook(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0) {
      int flags = Marshal.ReadInt32(lParam, 8);
      if ((flags & 0x10) == 0) ReportUserInput("keyboard");
    }
    return CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
  }
  private static IntPtr MouseHook(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0) {
      int flags = Marshal.ReadInt32(lParam, 12);
      if ((flags & 0x03) == 0) ReportUserInput("mouse");
    }
    return CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
  }
}
"@
if ($env:TUNNEL_DASHBOARD_ENABLE_DESKTOP_CONTROL -ne '0') {
  try { [void][RemoteBridgeInputGuard]::Start() } catch { }
}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $requestId = $null
  try {
    $request = $line | ConvertFrom-Json
    $requestId = [string]$request.id
    $action = [string]$request.action
    $options = $request.options
    [RemoteBridgeInputGuard]::SuppressUserInput(200)
    switch ($action) {
      'Screenshot' {
        $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $source = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
        try {
          $graphics = [System.Drawing.Graphics]::FromImage($source)
          try { $graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $source.Size) }
          finally { $graphics.Dispose() }
          $final = $source
          $maxWidth = 0
          if ($options.maxWidth) { $maxWidth = [Math]::Max(160, [int]$options.maxWidth) }
          if ($maxWidth -gt 0 -and $source.Width -gt $maxWidth) {
            $height = [int][Math]::Round($source.Height * ($maxWidth / $source.Width))
            $scaled = New-Object System.Drawing.Bitmap($maxWidth, $height)
            $scaleGraphics = [System.Drawing.Graphics]::FromImage($scaled)
            try { $scaleGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $scaleGraphics.DrawImage($source, 0, 0, $maxWidth, $height) }
            finally { $scaleGraphics.Dispose() }
            $final = $scaled
          }
          try {
            if ([string]$options.format -eq 'jpeg') {
              $quality = 60
              if ($options.quality) { $quality = [int]$options.quality }
              $quality = [Math]::Min(100, [Math]::Max(1, $quality))
              Add-Type -AssemblyName PresentationCore
              $bmpStream = New-Object System.IO.MemoryStream
              try {
                $final.Save($bmpStream, [System.Drawing.Imaging.ImageFormat]::Bmp)
                $bmpStream.Position = 0
                $decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create($bmpStream, [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
                $encoder = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder
                $encoder.QualityLevel = $quality
                $encoder.Frames.Add($decoder.Frames[0])
                $outStream = [System.IO.File]::Create([string]$options.outputPath)
                try { $encoder.Save($outStream) } finally { $outStream.Dispose() }
              } finally { $bmpStream.Dispose() }
            } else { $final.Save([string]$options.outputPath, [System.Drawing.Imaging.ImageFormat]::Png) }
          } finally { if (-not [object]::ReferenceEquals($final, $source)) { $final.Dispose() } }
        } finally { $source.Dispose() }
        $output = 'SCREENSHOT_OK'
      }
      'ScreenInfo' {
        $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $screens = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object { @{ deviceName = $_.DeviceName; primary = $_.Primary; bounds = @{ x = $_.Bounds.X; y = $_.Bounds.Y; width = $_.Bounds.Width; height = $_.Bounds.Height } } })
        $output = @{ x = $bounds.Left; y = $bounds.Top; width = $bounds.Width; height = $bounds.Height; monitorCount = $screens.Count; monitors = $screens } | ConvertTo-Json -Compress -Depth 6
      }
      'AccessibilityTree' {
        Add-Type -AssemblyName UIAutomationClient
        Add-Type -AssemblyName UIAutomationTypes
        $root = [System.Windows.Automation.AutomationElement]::RootElement
        if ($options.processId) {
          $condition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$options.processId)
          $root = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $condition)
          if ($null -eq $root) { throw "No accessible top-level window for process $($options.processId)." }
        }
        $maxNodes = [Math]::Min(500, [Math]::Max(1, [int]$options.maxNodes))
        $maxDepth = [Math]::Min(8, [Math]::Max(0, [int]$options.maxDepth))
        $nodes = New-Object System.Collections.ArrayList
        $stack = New-Object System.Collections.Stack
        $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
        $stack.Push(@{ element = $root; depth = 0 })
        while ($stack.Count -gt 0 -and $nodes.Count -lt $maxNodes) {
          $item = $stack.Pop()
          $element = $item.element
          try {
            $current = $element.Current
            $rect = $current.BoundingRectangle
            $node = @{
              name = [string]$current.Name
              automationId = [string]$current.AutomationId
              controlType = [string]$current.ControlType.ProgrammaticName
              className = [string]$current.ClassName
              processId = [int]$current.ProcessId
              enabled = [bool]$current.IsEnabled
              offscreen = [bool]$current.IsOffscreen
              bounds = @{ x = [double]$rect.Left; y = [double]$rect.Top; width = [double]$rect.Width; height = [double]$rect.Height }
              depth = [int]$item.depth
            }
          } catch { continue }
          [void]$nodes.Add($node)
          if ([int]$item.depth -ge $maxDepth) { continue }
          $children = New-Object System.Collections.ArrayList
          try {
            $child = $walker.GetFirstChild($element)
            while ($null -ne $child -and ($children.Count + $stack.Count) -lt ($maxNodes * 2)) {
              [void]$children.Add($child)
              $child = $walker.GetNextSibling($child)
            }
          } catch { }
          for ($index = $children.Count - 1; $index -ge 0; $index--) {
            $stack.Push(@{ element = $children[$index]; depth = [int]$item.depth + 1 })
          }
        }
        $output = @{ processId = if ($options.processId) { [int]$options.processId } else { $null }; maxNodes = $maxNodes; maxDepth = $maxDepth; count = $nodes.Count; truncated = ($stack.Count -gt 0); nodes = @($nodes.ToArray()) } | ConvertTo-Json -Compress -Depth 8
      }
      'FocusWindow' {
        $target = Get-Process -Id ([int]$options.processId) -ErrorAction Stop
        if ($target.MainWindowHandle -eq 0) { throw "Process $($options.processId) has no main window." }
        if (-not [RemoteBridgeNative]::ActivateWindow($target.MainWindowHandle)) { throw "Windows did not grant foreground focus to process $($options.processId)." }
        Start-Sleep -Milliseconds 250
        if (-not [RemoteBridgeNative]::IsForegroundProcess([uint32]$target.Id)) { throw "Windows did not confirm foreground focus for process $($options.processId)." }
        if (-not [RemoteBridgeNative]::IsZoomed($target.MainWindowHandle)) { throw "Windows did not confirm that process $($options.processId) is maximized." }
        $output = @{ processId = $target.Id; processName = $target.ProcessName; title = $target.MainWindowTitle; focused = $true; maximized = $true } | ConvertTo-Json -Compress
      }
      'GetWindows' {
        $windows = @([RemoteBridgeNative]::GetVisibleWindows() | ForEach-Object { @{ processId = [int]$_[0]; processName = [string]$_[1]; title = [string]$_[2] } } | Sort-Object { $_.processName })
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
        if (-not [RemoteBridgeNative]::SetCursorPos([int]$options.x, [int]$options.y)) { throw 'SetCursorPos failed before click.' }
        Start-Sleep -Milliseconds 35
        if ($options.button -eq 'right') { $down = 0x0008; $up = 0x0010 }
        elseif ($options.button -eq 'middle') { $down = 0x0020; $up = 0x0040 }
        else { $down = 0x0002; $up = 0x0004 }
        [RemoteBridgeNative]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 35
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
      'KeyPress' {
        $keySequence = [string]$options.key
        $chord = [regex]::Match($keySequence, '^\^([A-Za-z])$')
        $named = @{
          '{ENTER}' = [uint16]0x0D; '{TAB}' = [uint16]0x09; '{ESC}' = [uint16]0x1B;
          '{ESCAPE}' = [uint16]0x1B; '{BACKSPACE}' = [uint16]0x08; '{DELETE}' = [uint16]0x2E;
          '{SPACE}' = [uint16]0x20; '{F5}' = [uint16]0x74; '{HOME}' = [uint16]0x24;
          '{END}' = [uint16]0x23; '{UP}' = [uint16]0x26; '{DOWN}' = [uint16]0x28;
          '{LEFT}' = [uint16]0x25; '{RIGHT}' = [uint16]0x27; '{PGUP}' = [uint16]0x21; '{PGDN}' = [uint16]0x22
        }
        if ($chord.Success) {
          $letter = [uint16][char]$chord.Groups[1].Value.ToUpperInvariant()
          if (-not [RemoteBridgeNative]::SendKeyChord([uint16[]]@([uint16]0x11, $letter))) { throw 'SendInput could not dispatch the Ctrl+letter chord.' }
          $output = 'KEY_OK_NATIVE'
        } elseif ($named.ContainsKey($keySequence.ToUpperInvariant())) {
          if (-not [RemoteBridgeNative]::SendKeyChord([uint16[]]@($named[$keySequence.ToUpperInvariant()]))) { throw 'SendInput could not dispatch the named key.' }
          $output = 'KEY_OK_NATIVE'
        } else {
          [System.Windows.Forms.SendKeys]::SendWait($keySequence)
          $output = 'KEY_OK'
        }
      }
      'Scroll' {
        [RemoteBridgeNative]::SetCursorPos([int]$options.x, [int]$options.y) | Out-Null
        [RemoteBridgeNative]::mouse_event(0x0800, 0, 0, ([int]$options.delta * 120), [UIntPtr]::Zero)
        $output = 'SCROLL_OK'
      }
      default { throw "Unsupported desktop action: $action" }
    }
    [RemoteBridgeNative]::WriteLine((@{ id = $requestId; ok = $true; output = $output } | ConvertTo-Json -Compress -Depth 4))
  } catch {
    [RemoteBridgeNative]::WriteLine((@{ id = $requestId; ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress -Depth 4))
  }
}
