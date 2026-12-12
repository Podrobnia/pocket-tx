@echo off
setlocal
set "share=%~dp0resources\app\desktop\share-wifi.ps1"
if not exist "%share%" set "share=%~dp0share-wifi.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%share%" -FirewallOnly
pause
