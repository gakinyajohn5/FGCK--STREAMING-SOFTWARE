@echo off
setlocal
title NodeFinity Church Studio
cd /d "%~dp0"

rem First time only: Node.js must be installed (nodejs.org, the LTS version).
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed on this computer.
  echo Please install it from https://nodejs.org ^(choose LTS^), then double-click start.bat again.
  echo If you were given the Setup installer instead, use that: you do not need this file.
  pause
  exit /b 1
)

if not exist node_modules\electron\dist\electron.exe (
  echo Getting things ready. This needs the internet and happens only once...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo Setup did not finish. Check the internet and double-click start.bat again.
    pause
    exit /b 1
  )
)

call npm run build
if errorlevel 1 (
  echo The program could not be prepared. Please call the technical lead.
  pause
  exit /b 1
)

start "" node_modules\electron\dist\electron.exe .
endlocal
