@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
chcp 65001 >nul
title Kviz Studio - Server

if exist "config.env" (
  for /f "usebackq tokens=1,* delims==" %%A in ("config.env") do (
    set "LINE=%%A"
    if not "!LINE!"=="" if not "!LINE:~0,1!"=="#" (
      set "%%A=%%B"
    )
  )
)

if exist "runtime\node.exe" (
  set "NODE_BIN=runtime\node.exe"
) else (
  set "NODE_BIN=node"
)

echo Starting Kviz Studio...
echo Close this window or press Ctrl+C to stop the server.

"%NODE_BIN%" --no-warnings server\index.js
if errorlevel 1 (
  echo.
  echo [ERROR] Server exited with an error. Check if port %PORT% is already in use.
  pause
)
