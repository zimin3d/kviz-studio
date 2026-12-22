@echo off
chcp 65001 >nul
cd /d "%~dp0\.."
title Квиз-студия — Обновление из Git

echo [1/3] Получаем свежие изменения из GitHub...
git pull --ff-only
if errorlevel 1 (
  echo [ОШИБКА] Не удалось выполнить git pull.
  pause
  exit /b 1
)

echo [2/3] Обновляем зависимости...
call npm.cmd install --no-audit --no-fund
call npm.cmd --prefix client install --no-audit --no-fund

echo [3/3] Пересобираем фронтенд...
call npm.cmd run build

echo.
echo Готово! Квиз-студия обновлена до последней версии.
pause
