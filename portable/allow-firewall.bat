@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title Квиз-студия — Открытие порта в Брандмауэре Windows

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
  echo Запрашиваем права администратора для добавления правила Брандмауэра Windows (TCP порт %PORT%)...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo Добавляем правило Брандмауэра Windows для входящих подключений на TCP порт %PORT%...
netsh advfirewall firewall delete rule name="Kviz Studio (TCP %PORT%)" >nul 2>&1
netsh advfirewall firewall add rule name="Kviz Studio (TCP %PORT%)" dir=in action=allow protocol=TCP localport=%PORT% profile=any
if errorlevel 1 (
  echo [ОШИБКА] Не удалось добавить правило брандмауэра.
) else (
  echo.
  echo [OK] Порт %PORT% открыт для всех локальных сетей (Wi-Fi / LAN).
  echo Теперь смартфоны и Smart TV в вашей сети смогут подключаться к Квиз-студии!
)
echo.
pause
