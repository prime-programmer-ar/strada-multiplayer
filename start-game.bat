@echo off
setlocal
cd /d "%~dp0"
title Strada - Game Frontend

echo ====================================================
echo   STRADA - Game Frontend
echo ====================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Please run setup.bat first.
  pause
  exit /b 1
)

if not exist "node_modules\vite" (
  echo [INFO] Dependencies missing. Running npm install...
  call npm install
  if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=3000
if "%MP_PORT%"=="" set MP_PORT=3001

for /f "delims=" %%i in ('node tools/lan-ip.mjs') do set LAN_IP=%%i

echo   Localhost URL : http://localhost:%PORT%
if not "%LAN_IP%"=="" (
  echo   LAN URL       : http://%LAN_IP%:%PORT%
)
echo   Press Ctrl+C to stop the game server.
echo ====================================================
echo.

call npm run dev
if errorlevel 1 (
  echo.
  echo [ERROR] Game server stopped with an error.
  pause
)

