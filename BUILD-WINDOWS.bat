@echo off
setlocal
cd /d "%~dp0"
title NodeFinity Church Studio - Build and Run

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js LTS is required. Install it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

if not exist node_modules\electron\dist\electron.exe (
  echo Installing project dependencies. Internet access is required on first run...
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto failed
)

echo Checking TypeScript...
call npm run typecheck
if errorlevel 1 goto failed

echo Building NodeFinity Church Studio...
call npm run build
if errorlevel 1 goto failed

echo Starting NodeFinity Church Studio...
call npm start
exit /b %errorlevel%

:failed
echo.
echo Build did not complete. Please check the error above.
pause
exit /b 1
