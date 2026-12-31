$ErrorActionPreference = 'Stop'
$env:Path = "C:\Program Files\LLVM\bin;$env:LOCALAPPDATA\Programs\Blood\bin;$env:Path"
Set-Location $PSScriptRoot
blood check
if ($LASTEXITCODE -ne 0) { throw 'Blood check failed' }
blood test
if ($LASTEXITCODE -ne 0) { throw 'Blood tests failed' }
blood lint
if ($LASTEXITCODE -ne 0) { throw 'Blood lint failed' }
blood build -o td-native-capture.exe
if ($LASTEXITCODE -ne 0) { throw 'Native capture build failed' }
& powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\compare-capture.ps1
if ($LASTEXITCODE -ne 0) { throw 'Capture comparison failed' }
