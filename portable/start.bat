@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title Квиз-студия — Сервер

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

echo Запуск Квиз-студии...
echo Для остановки сервера закройте это окно или нажмите Ctrl+C.

"%NODE_BIN%" --no-warnings server\index.js
if errorlevel 1 (
  echo.
  echo [ОШИБКА] Сервер завершился с ошибкой. Проверьте, не занят ли порт %PORT%.
  pause
)
