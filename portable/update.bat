@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Квиз-студия — Обновление

powershell -NoProfile -ExecutionPolicy Bypass -File "portable\update.ps1"
echo.
pause
