@echo off
setlocal
set "launcher=%~dp0resources\app\desktop\share-wifi.ps1"
if not exist "%launcher%" set "launcher=%~dp0share-wifi.ps1"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%launcher%" %*
set "shareResult=%errorlevel%"
if not "%shareResult%"=="0" pause
exit /b %shareResult%
