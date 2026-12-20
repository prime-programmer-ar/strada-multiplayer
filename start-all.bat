@echo off
setlocal
cd /d "%~dp0"
title Strada - Game + Multiplayer Launcher

echo ====================================================
echo   STRADA - Launching Game & Multiplayer Server
echo ====================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not on PATH.
  echo Download Node.js 22+ from https://nodejs.org/ and run setup.bat.
  pause
  exit /b 1
)

if not exist "node_modules\ws" (
  echo [INFO] First-time setup: installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=3000
if "%MP_PORT%"=="" set MP_PORT=3001
if "%MAX_PLAYERS%"=="" set MAX_PLAYERS=4
if "%LAN_ENABLED%"=="" set LAN_ENABLED=1

for /f "delims=" %%i in ('node tools/lan-ip.mjs') do set LAN_IP=%%i

echo Starting Multiplayer Server on port %MP_PORT%...
start "Strada Multiplayer Server" cmd /k "cd /d "%~dp0" && node server/multiplayer.js"

echo.
echo ====================================================
echo   Game (Localhost) : http://localhost:%PORT%
if not "%LAN_IP%"=="" (
  echo   Game (LAN/Wi-Fi) : http://%LAN_IP%:%PORT%
) else (
  echo   Game (LAN/Wi-Fi) : Not detected
)
echo   Multiplayer WS   : ws://localhost:%MP_PORT%/ws
echo   Max Players/Room : %MAX_PLAYERS%
echo ====================================================
echo.
echo Starting Game Frontend on port %PORT%...
echo Keep both windows open while playing. Close them to stop.
echo.

call npm run dev
if errorlevel 1 (
  echo.
  echo [ERROR] Game frontend exited with an error.
  pause
)

