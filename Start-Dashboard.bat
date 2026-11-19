@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 20.19 or newer is required.
  echo Opening the official Node.js download page...
  start "" "https://nodejs.org/en/download"
  echo Install Node.js, reopen this folder, and run Start-Dashboard.bat again.
  pause
  exit /b 1
)
where npm >nul 2>&1
if errorlevel 1 (
  echo npm was not found. Repair or reinstall Node.js, then try again.
  pause
  exit /b 1
)

if not exist "remote-mcp-bridge\node_modules\@modelcontextprotocol\client\package.json" (
  echo Installing Remote MCP Bridge dependencies for this computer...
  call npm ci --prefix "%~dp0remote-mcp-bridge"
  if errorlevel 1 (
    echo Dependency installation failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $node=(Get-Command node -ErrorAction Stop).Source; $listener=Get-NetTCPConnection -LocalPort 3211 -State Listen -ErrorAction SilentlyContinue; if (-not $listener) { Start-Process -FilePath $node -ArgumentList 'server.mjs' -WorkingDirectory '%~dp0' -WindowStyle Hidden; Start-Sleep -Seconds 2 }; Start-Process 'http://127.0.0.1:3211/ui'"
if errorlevel 1 pause
exit /b
