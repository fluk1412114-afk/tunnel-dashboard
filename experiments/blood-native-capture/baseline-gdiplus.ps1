$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$frames = 10
$captured = 0
$watch = [Diagnostics.Stopwatch]::StartNew()
for ($i = 0; $i -lt $frames; $i++) {
    $bitmap = [System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try { $graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bitmap.Size); $captured++ }
    finally { $graphics.Dispose(); $bitmap.Dispose() }
}
$watch.Stop()
if ($captured -ne $frames) { throw 'GDI+ capture count mismatch' }
Write-Output "GDI_PLUS_OK,$($bounds.Width),$($bounds.Height),$captured,$([math]::Round($watch.Elapsed.TotalMilliseconds * 1000))"
