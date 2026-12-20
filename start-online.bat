@echo off
setlocal
cd /d "%~dp0"
title Strada - Online Public Tunnel

echo ====================================================
echo   STRADA - Play Online With Friends (Public URL)
echo ====================================================
echo.

where cloudflared >nul 2>nul
if errorlevel 1 (
  echo [INFO] Installing Cloudflare Tunnel (cloudflared)...
  winget install --id Cloudflare.cloudflared --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo [ERROR] Could not install cloudflared automatically.
    echo Download from: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
    pause
    exit /b 1
  )
)

echo [INFO] Starting production game + multiplayer server on port 3000...
if not exist "dist\index.html" (
  call npm run build
)
start "Strada Online Server" cmd /k "cd /d "%~dp0" && node server/multiplayer.js --serve-dist --port 3000"

timeout /t 2 /nobreak >nul
echo.
echo [INFO] Opening free HTTPS tunnel... Share the https://*.trycloudflare.com URL below with friends!
echo        Press Ctrl+C to close the public tunnel when done.
echo.
cloudflared tunnel --protocol http2 --url http://localhost:3000
pause

