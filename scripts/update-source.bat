@echo off
cd /d "%~dp0\.."
chcp 65001 >nul
title Kviz Studio - Git Update

echo [1/3] Pulling latest changes from GitHub...
git pull --ff-only
if errorlevel 1 (
  echo [ERROR] git pull failed.
  pause
  exit /b 1
)

echo [2/3] Installing dependencies...
call npm.cmd install --no-audit --no-fund
call npm.cmd --prefix client install --no-audit --no-fund

echo [3/3] Building frontend...
call npm.cmd run build

echo.
echo Done! Kviz Studio is up to date.
pause
