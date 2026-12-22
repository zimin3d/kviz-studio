param(
  [Parameter(Mandatory = $false)]
  [string]$SshTarget = $env:KVIZ_SSH_TARGET,
  [string]$RemoteDir = $(if ($env:KVIZ_REMOTE_DIR) { $env:KVIZ_REMOTE_DIR } else { '/opt/kviz-studio' }),
  [string]$ServiceName = 'kviz-studio.service'
)

$ErrorActionPreference = 'Stop'

if (-not $SshTarget) {
  Write-Host "Укажите SSH-адрес сервера: .\scripts\deploy-server.ps1 -SshTarget user@your-server.com [-RemoteDir /opt/kviz-studio]" -ForegroundColor Yellow
  exit 1
}

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

Write-Host "[1/3] Сборка фронтенда..." -ForegroundColor Cyan
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Ошибка сборки фронтенда" }

$TempTar = Join-Path $env:TEMP 'kviz-studio-deploy.tar.gz'
if (Test-Path $TempTar) { Remove-Item $TempTar -Force }
tar.exe -czf $TempTar package.json server client/dist quizzes README.md

Write-Host "[2/3] Загрузка обновления на $SshTarget..." -ForegroundColor Cyan
scp -o BatchMode=yes $TempTar "${SshTarget}:/tmp/kviz-studio-deploy.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "Ошибка копирования по SCP" }
Remove-Item $TempTar -Force

Write-Host "[3/3] Обновление файлов (без затрагивания data/) и перезапуск $ServiceName..." -ForegroundColor Cyan
$RemoteCmd = @"
set -e
rm -rf $RemoteDir/client/dist
tar -xzf /tmp/kviz-studio-deploy.tar.gz -C $RemoteDir
rm -f /tmp/kviz-studio-deploy.tar.gz
sudo systemctl restart $ServiceName
sleep 2
systemctl is-active $ServiceName
"@

$RemoteCmd | ssh -o BatchMode=yes $SshTarget "tr -d '\r' | bash -s"
if ($LASTEXITCODE -ne 0) { throw "Ошибка перезапуска сервиса на сервере" }

Write-Host "Сервер $SshTarget успешно обновлён!" -ForegroundColor Green
