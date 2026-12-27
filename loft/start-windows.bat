@echo off
setlocal
cd /d "%~dp0"
title Loft
where node >nul 2>nul
if errorlevel 1 (
  echo Loft needs Node.js. Install the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo First run: installing. This takes a minute.
  call npm ci || (pause & exit /b 1)
)
call npm run build || (pause & exit /b 1)
start "Loft server" /min cmd /c "node server.mjs || pause"
timeout /t 2 /nobreak >nul
rem Full screen, sound allowed without a click. The separate profile keeps your own browser untouched.
set "BROWSER=msedge"
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
start "" "%BROWSER%" --app=http://localhost:5180 --start-fullscreen --autoplay-policy=no-user-gesture-required "--user-data-dir=%LOCALAPPDATA%\Loft\Browser"
