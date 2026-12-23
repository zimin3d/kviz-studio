@echo off
cd /d "%~dp0"
chcp 65001 >nul
title Kviz Studio - Online Tunnel

powershell -NoProfile -ExecutionPolicy Bypass -File "portable\tunnel.ps1"
if errorlevel 1 pause
