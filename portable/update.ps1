param(
  [string]$Repo = 'zimin3d/kviz-studio',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$AppDir = Split-Path -Parent $PSScriptRoot
$VersionFile = Join-Path $AppDir 'VERSION'
$CurrentVersion = if (Test-Path $VersionFile) { (Get-Content $VersionFile -Raw).Trim() } else { 'v0.0.0' }

Write-Host "=== Обновление Квиз-студии ===" -ForegroundColor Yellow
Write-Host "Текущая версия: $CurrentVersion"

if ($Repo -notmatch '^[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+$') {
  Write-Host "Некорректное имя репозитория: $Repo" -ForegroundColor Red
  exit 1
}

$ApiUrl = "https://api.github.com/repos/$Repo/releases/latest"
try {
  $Release = Invoke-RestMethod -Uri $ApiUrl -Headers @{ 'User-Agent' = 'KvizStudio-Updater' }
} catch {
  Write-Host "Не удалось проверить обновления на GitHub ($Repo): $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}

$LatestVersion = ([string]$Release.tag_name).Trim()
if ($LatestVersion -notmatch '^v?\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$') {
  Write-Host "Некорректный тег релиза: $LatestVersion" -ForegroundColor Red
  exit 1
}

Write-Host "Последняя версия на GitHub: $LatestVersion"

if (($LatestVersion -eq $CurrentVersion) -and (-not $Force)) {
  Write-Host "У вас уже установлена актуальная версия ($CurrentVersion)!" -ForegroundColor Green
  exit 0
}

$Asset = $Release.assets | Where-Object { $_.name -like '*win-x64.zip' } | Select-Object -First 1
if (-not $Asset -or (-not $Asset.browser_download_url.StartsWith('https://github.com/'))) {
  Write-Host "В релизе $LatestVersion не найден доверенный архив win-x64.zip." -ForegroundColor Red
  exit 1
}

$SumsAsset = $Release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1

# Stop running portable node.exe from this directory if active
$LocalNodePath = Join-Path $AppDir 'runtime\node.exe'
Get-Process -Name 'node' -ErrorAction SilentlyContinue | ForEach-Object {
  try {
    if ($_.Path -and ($_.Path -ieq $LocalNodePath)) {
      Write-Host "Останавливаем запущенный сервер Квиз-студии (PID $($_.Id))..."
      Stop-Process -Id $_.Id -Force
      Start-Sleep -Seconds 1
    }
  } catch {}
}

$TempZip = Join-Path $env:TEMP "kviz-studio-update-$LatestVersion.zip"
$TempExtract = Join-Path $env:TEMP "kviz-studio-extract-$LatestVersion"

if (Test-Path $TempZip) { Remove-Item $TempZip -Force }
if (Test-Path $TempExtract) { Remove-Item $TempExtract -Recurse -Force }

Write-Host "Скачиваем $($Asset.name)..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $TempZip -UseBasicParsing

if ($SumsAsset -and $SumsAsset.browser_download_url.StartsWith('https://github.com/')) {
  Write-Host "Проверяем контрольную сумму SHA256..." -ForegroundColor Cyan
  $SumsText = (Invoke-WebRequest -Uri $SumsAsset.browser_download_url -UseBasicParsing).Content
  if ($SumsText -is [byte[]]) {
    $SumsText = [System.Text.Encoding]::UTF8.GetString($SumsText)
  }
  $ExpectedHash = $null
  foreach ($Line in ($SumsText -split "`n")) {
    if ($Line.Trim() -match '^([a-fA-F0-9]{64})\s+(.+)$') {
      if ($Matches[2].Trim() -eq $Asset.name) {
        $ExpectedHash = $Matches[1].ToLower()
      }
    }
  }
  if ($ExpectedHash) {
    $ActualHash = (Get-FileHash -Path $TempZip -Algorithm SHA256).Hash.ToLower()
    if ($ActualHash -ne $ExpectedHash) {
      Remove-Item $TempZip -Force -ErrorAction SilentlyContinue
      Write-Host "Ошибка проверки SHA256! Ожидалось $ExpectedHash, получено $ActualHash." -ForegroundColor Red
      exit 1
    }
  }
}

Write-Host "Распаковываем обновление..." -ForegroundColor Cyan
Expand-Archive -Path $TempZip -DestinationPath $TempExtract -Force

$SourceRoot = Join-Path $TempExtract 'kviz-studio'
if (-not (Test-Path $SourceRoot)) {
  $SourceRoot = $TempExtract
}

# Safe swap of application directories while keeping data/ and config.env intact
foreach ($DirName in @('server', 'client', 'node_modules', 'quizzes')) {
  $SrcDir = Join-Path $SourceRoot $DirName
  $DstDir = Join-Path $AppDir $DirName
  $BakDir = Join-Path $AppDir "$DirName.old"
  if (Test-Path $SrcDir) {
    if (Test-Path $BakDir) { Remove-Item $BakDir -Recurse -Force }
    if (Test-Path $DstDir) { Rename-Item -Path $DstDir -NewName "$DirName.old" }
    try {
      Copy-Item -Path $SrcDir -Destination $DstDir -Recurse -Force
      if (Test-Path $BakDir) { Remove-Item $BakDir -Recurse -Force }
    } catch {
      if ((Test-Path $BakDir) -and (-not (Test-Path $DstDir))) {
        Rename-Item -Path $BakDir -NewName $DirName
      }
      throw
    }
  }
}

# Update runtime/node.exe (preserve cloudflared.exe if present)
$SrcNode = Join-Path $SourceRoot 'runtime\node.exe'
if (Test-Path $SrcNode) {
  $RuntimeDir = Join-Path $AppDir 'runtime'
  New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
  Copy-Item -Path $SrcNode -Destination (Join-Path $RuntimeDir 'node.exe') -Force
}

foreach ($FileName in @('package.json', 'VERSION', 'README-PORTABLE.txt', 'start.bat', 'start-tunnel.bat', 'update.bat', 'allow-firewall.bat')) {
  $SrcFile = Join-Path $SourceRoot $FileName
  if (Test-Path $SrcFile) {
    Copy-Item -Path $SrcFile -Destination (Join-Path $AppDir $FileName) -Force
  }
}

foreach ($ScriptName in @('update.ps1', 'tunnel.ps1', 'config.env.example')) {
  $SrcScript = Join-Path $SourceRoot "portable\$ScriptName"
  if (Test-Path $SrcScript) {
    Copy-Item -Path $SrcScript -Destination (Join-Path $AppDir "portable\$ScriptName") -Force
  }
}

if (-not (Test-Path (Join-Path $AppDir 'config.env'))) {
  $ExampleCfg = Join-Path $SourceRoot 'config.env'
  if (Test-Path $ExampleCfg) {
    Copy-Item -Path $ExampleCfg -Destination (Join-Path $AppDir 'config.env')
  }
}

Remove-Item $TempZip -Force -ErrorAction SilentlyContinue
Remove-Item $TempExtract -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Обновление до версии $LatestVersion успешно завершено!" -ForegroundColor Green
Write-Host "Ваши квизы, история игр (data/) и настройки (config.env) сохранены." -ForegroundColor Green
