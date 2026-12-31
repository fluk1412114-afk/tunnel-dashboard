$ErrorActionPreference = 'Stop'
$env:Path = "C:\Program Files\LLVM\bin;$env:LOCALAPPDATA\Programs\Blood\bin;$env:Path"
Set-Location $PSScriptRoot
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$width = $bounds.Width; $height = $bounds.Height
function Save-DesktopFrame([string]$path) {
    $bitmap = [System.Drawing.Bitmap]::new($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.CopyFromScreen(0, 0, 0, 0, [System.Drawing.Size]::new($width, $height), [System.Drawing.CopyPixelOperation]::SourceCopy)
        $rect = [System.Drawing.Rectangle]::new(0, 0, $width, $height)
        $data = $bitmap.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        try {
            $buffer = New-Object byte[] ($width * $height * 4)
            [Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buffer, 0, $buffer.Length)
            [IO.File]::WriteAllBytes($path, $buffer)
        } finally { $bitmap.UnlockBits($data) }
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
}
function Invoke-Bench([string]$engine) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    if ($engine -eq 'Blood') { $output = & .\td-screen-benchmark.exe }
    else { $output = & node .\screen-benchmark.mjs }
    $watch.Stop()
    $value = ($output | Out-String).Trim()
    if ($value -ne $script:expected) { throw "$engine output mismatch: $value" }
    [pscustomobject]@{ Engine = $engine; Ms = [math]::Round($watch.Elapsed.TotalMilliseconds, 3) }
}
$files = @('screen-frame-a.bin', 'screen-frame-b.bin')
try {
    Save-DesktopFrame (Join-Path $PSScriptRoot $files[0])
    Start-Sleep -Milliseconds 500
    Save-DesktopFrame (Join-Path $PSScriptRoot $files[1])
    blood build -o td-screen-benchmark.exe
    $script:expected = (& node .\screen-benchmark.mjs | Out-String).Trim()
    if (-not $script:expected) { throw 'Node.js baseline returned no checksum' }
    Write-Output "Reference checksum: $script:expected"
    $null = Invoke-Bench 'Blood'; $null = Invoke-Bench 'Node'
    $samples = @()
    for ($i = 1; $i -le 9; $i++) {
        if ($i % 2) { $samples += Invoke-Bench 'Blood'; $samples += Invoke-Bench 'Node' }
        else { $samples += Invoke-Bench 'Node'; $samples += Invoke-Bench 'Blood' }
    }
    $samples | Format-Table -AutoSize
    $blood = @($samples | Where-Object Engine -eq 'Blood' | Select-Object -ExpandProperty Ms | Sort-Object)
    $node = @($samples | Where-Object Engine -eq 'Node' | Select-Object -ExpandProperty Ms | Sort-Object)
    $bloodMedian = $blood[4]; $nodeMedian = $node[4]
    Write-Output ("Median Blood={0} ms; Node={1} ms; Node/Blood={2}x" -f $bloodMedian, $nodeMedian, [math]::Round($nodeMedian / $bloodMedian, 2))
} finally {
    foreach ($file in $files) { Remove-Item (Join-Path $PSScriptRoot $file) -Force -ErrorAction SilentlyContinue }
}
