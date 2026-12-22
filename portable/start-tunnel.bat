@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Квиз-студия — Онлайн-режим (Cloudflare Tunnel)

powershell -NoProfile -ExecutionPolicy Bypass -File "portable\tunnel.ps1"
if errorlevel 1 pause
