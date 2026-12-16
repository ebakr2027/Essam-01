@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -NoExit -File "%~dp0Start-Android-LAN-Server.ps1" %*
if errorlevel 1 pause
