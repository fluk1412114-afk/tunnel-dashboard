@echo off
setlocal
cd /d "%~dp0"

rem Prefer the portable Node.js runtime shipped with the release package.
set "NODE_EXE=%~dp0runtime\node.exe"
set "NPM_CMD=%~dp0runtime\npm.cmd"
if not exist "%NODE_EXE%" (
  set "NODE_EXE="
  for /f "delims=" %%N in ('where.exe node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%N"
)
if not exist "%NODE_EXE%" (
  echo Node.js runtime is missing. Use the official portable release ZIP or install Node.js 22 LTS.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)

for %%D in ("%NODE_EXE%") do set "NODE_DIR=%%~dpD"
set "PATH=%NODE_DIR%;%PATH%"
if not exist "%NPM_CMD%" (
  set "NPM_CMD="
  for /f "delims=" %%N in ('where.exe npm.cmd 2^>nul') do if not defined NPM_CMD set "NPM_CMD=%%N"
)

if not exist "remote-mcp-bridge\node_modules\@modelcontextprotocol\client\package.json" (
  if not exist "%NPM_CMD%" (
    echo npm is missing. Use the complete portable release ZIP.
    pause
    exit /b 1
  )
  echo Installing Remote MCP Bridge dependencies for this computer...
  call "%NPM_CMD%" ci --prefix "%~dp0remote-mcp-bridge" --no-audit --no-fund
  if errorlevel 1 (
    echo Dependency installation failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Start-Dashboard.ps1"
if errorlevel 1 pause
exit /b
