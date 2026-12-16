@echo off
setlocal
cd /d "%~dp0"

echo ========================================================
echo   Meat Factory ERP - Development Server
echo   نظام مصنع البكر - خادم التطوير المحلي على Windows
echo ========================================================
echo Note: This BAT file runs local Windows development only.
echo If port 5173 is in use, Vite will automatically select
echo the next available port (e.g. 5174).
echo It is NOT the installation method for Android or production PWA.
echo ========================================================
echo.

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js and npm were not found. Install Node.js, then run this file again.
  pause
  exit /b 1
)

if not exist "node_modules\.bin\vite.cmd" (
  echo Installing project dependencies for the first run...
  call npm install
  if errorlevel 1 goto failed
)

echo Starting local development server...
echo Keep this window open while developing.
call npm run dev -- --open
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo The development server could not start. Review the error message above.
pause
exit /b 1
