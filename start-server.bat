@echo off
setlocal
cd /d "%~dp0"
title Strada - Multiplayer Server

echo ====================================================
echo   STRADA - Self-Hosted Multiplayer Server
echo ====================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Please run setup.bat first.
  pause
  exit /b 1
)

if not exist "node_modules\ws" (
  echo [INFO] Dependencies missing. Running npm install...
  call npm install
  if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    pause
    exit /b 1
  )
)

if "%MP_PORT%"=="" set MP_PORT=3001
if "%PORT%"=="" set PORT=3000
if "%MAX_PLAYERS%"=="" set MAX_PLAYERS=4
if "%LAN_ENABLED%"=="" set LAN_ENABLED=1

node server/multiplayer.js
if errorlevel 1 (
  echo.
  echo [ERROR] Multiplayer server stopped with an error.
  pause
)

