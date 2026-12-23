@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
chcp 65001 >nul
title Kviz Studio - Windows Firewall

set "PORT=3000"
if exist "config.env" (
  for /f "usebackq tokens=1,* delims==" %%A in ("config.env") do (
    set "LINE=%%A"
    if not "!LINE!"=="" if not "!LINE:~0,1!"=="#" (
      if /I "%%A"=="PORT" set "PORT=%%B"
    )
  )
)

net session >nul 2>&1
if errorlevel 1 (
  echo Requesting Administrator rights to open TCP port %PORT% in Windows Firewall...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo Adding Windows Firewall rule for incoming TCP port %PORT%...
netsh advfirewall firewall delete rule name="Kviz Studio (TCP %PORT%)" >nul 2>&1
netsh advfirewall firewall add rule name="Kviz Studio (TCP %PORT%)" dir=in action=allow protocol=TCP localport=%PORT% profile=any
if errorlevel 1 (
  echo [ERROR] Failed to add Windows Firewall rule.
) else (
  echo.
  echo [OK] TCP port %PORT% is now open for local Wi-Fi / LAN devices.
)
echo.
pause
