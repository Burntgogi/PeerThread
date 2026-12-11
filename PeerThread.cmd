@echo off
setlocal
chcp 65001 >nul
title PeerThread
cd /d "%~dp0"

set "NODE_BIN="
if exist "%~dp0runtime\node.exe" (
  set "NODE_BIN=%~dp0runtime\node.exe"
) else (
  where node >nul 2>nul
  if %errorlevel%==0 (
    set "NODE_BIN=node"
  )
)

if "%NODE_BIN%"=="" (
  echo.
  echo [PeerThread] Node.js 22.19+ runtime was not found.
  echo Install Node.js 22.19+ or download the PeerThread Windows Portable ZIP from GitHub Releases.
  echo.
  pause
  exit /b 1
)

if not exist "%~dp0apps\server\dist\main.js" (
  echo.
  echo [PeerThread] Build output ^(apps\server\dist\main.js^) is missing.
  echo Run "npm ci && npm run setup" first, or use the prebuilt Portable ZIP.
  echo.
  pause
  exit /b 1
)

echo Starting PeerThread...
"%NODE_BIN%" "%~dp0apps\server\dist\main.js" --open %*
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [PeerThread] Exited with code %EXIT_CODE%.
  pause
)
exit /b %EXIT_CODE%
