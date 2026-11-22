@echo off
setlocal
call "%~dp0Start-Dashboard.bat" /restart
exit /b %errorlevel%
