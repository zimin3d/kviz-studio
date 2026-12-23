$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$AppDir = Split-Path -Parent $PSScriptRoot
Set-Location $AppDir

$Port = '3000'
$HostPin = '1234'

$ConfigPath = Join-Path $AppDir 'config.env'
if (Test-Path $ConfigPath) {
  Get-Content $ConfigPath | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#') -and $line.Contains('=')) {
      $parts = $line.Split('=', 2)
      $k = $parts[0].Trim()
      $v = $parts[1].Trim()
      [Environment]::SetEnvironmentVariable($k, $v, 'Process')
      if ($k -eq 'PORT') { $Port = $v }
      if ($k -eq 'HOST_PIN') { $HostPin = $v }
    }
  }
}

$env:AUTO_OPEN_BROWSER = '0'

$RuntimeDir = Join-Path $AppDir 'runtime'
New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null

$Cloudflared = Join-Path $RuntimeDir 'cloudflared.exe'
if (-not (Test-Path $Cloudflared)) {
  Write-Host "Первый запуск онлайн-режима: скачиваем официальный Cloudflare Tunnel (cloudflared.exe)..." -ForegroundColor Cyan
  $CfUrl = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
  Invoke-WebRequest -Uri $CfUrl -OutFile $Cloudflared -UseBasicParsing
}

$NodeBin = Join-Path $RuntimeDir 'node.exe'
if (-not (Test-Path $NodeBin)) { $NodeBin = 'node' }

Write-Host "Запускаем локальный сервер Квиз-студии на порту $Port (PIN ведущего: $HostPin)..." -ForegroundColor Yellow
$ServerProc = Start-Process -FilePath $NodeBin -ArgumentList '--no-warnings', 'server\index.js' -PassThru -NoNewWindow
Start-Sleep -Seconds 2

Write-Host ""
Write-Host "Открываем публичный HTTPS-туннель..." -ForegroundColor Cyan
Write-Host "Найдите ниже ссылку вида https://xxxx-xxxx.trycloudflare.com" -ForegroundColor Green
Write-Host "Откройте её с добавлением /host для ведущего (PIN: $HostPin) и /screen для ТВ." -ForegroundColor Green
Write-Host ""

try {
  & $Cloudflared tunnel --url "http://localhost:$Port"
} finally {
  if ($ServerProc -and -not $ServerProc.HasExited) {
    Stop-Process -Id $ServerProc.Id -Force
  }
}
