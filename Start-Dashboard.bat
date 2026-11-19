@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $node=(Get-Command node -ErrorAction SilentlyContinue).Source; if (-not $node) { Write-Host 'Node.js was not found. Please install Node.js and try again.' -ForegroundColor Red; exit 1 }; $listener=Get-NetTCPConnection -LocalPort 3211 -State Listen -ErrorAction SilentlyContinue; if (-not $listener) { Start-Process -FilePath $node -ArgumentList 'server.mjs' -WorkingDirectory '%~dp0' -WindowStyle Hidden; Start-Sleep -Seconds 2 }; Start-Process 'http://127.0.0.1:3211/ui'"
if errorlevel 1 pause
exit /b
