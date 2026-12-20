@echo off
setlocal
cd /d "%~dp0"
title Strada - Setup

echo ====================================================
echo   STRADA - Project Setup
echo ====================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not on PATH.
  echo Download Node.js 22+ from https://nodejs.org/ and try again.
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] Node.js detected: %NODE_VER%

echo.
echo Installing project dependencies...
call npm install
if errorlevel 1 (
  echo.
  echo [ERROR] Dependency installation failed.
  pause
  exit /b 1
)

echo.
echo ====================================================
echo   Setup complete!
echo   Double-click start-all.bat to launch the game
echo   and multiplayer server.
echo ====================================================
echo.
pause

