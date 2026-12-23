@echo off
cd /d "%~dp0"
chcp 65001 >nul
title Kviz Studio - Update

powershell -NoProfile -ExecutionPolicy Bypass -File "portable\update.ps1"
echo.
pause
