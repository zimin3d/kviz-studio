param(
  [string]$Repo = 'zimin3d/kviz-studio',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$AppDir = Split-Path -Parent $PSScriptRoot
$VersionFile = Join-Path $AppDir 'VERSION'
$CurrentVersion = if (Test-Path $VersionFile) { (Get-Content $VersionFile -Raw).Trim() } else { 'v0.0.0' }

Write-Host "=== Обновление Квиз-студии ===" -ForegroundColor Yellow
Write-Host "Текущая версия: $CurrentVersion"

$ApiUrl = "https://api.github.com/repos/$Repo/releases/latest"
try {
  $Release = Invoke-RestMethod -Uri $ApiUrl -Headers @{ 'User-Agent' = 'KvizStudio-Updater' }
} catch {
  Write-Host "Не удалось проверить обновления на GitHub ($Repo): $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}

$LatestVersion = $Release.tag_name
Write-Host "Последняя версия на GitHub: $LatestVersion"

if (($LatestVersion -eq $CurrentVersion) -and (-not $Force)) {
  Write-Host "У вас уже установлена актуальная версия ($CurrentVersion)!" -ForegroundColor Green
  exit 0
}

$Asset = $Release.assets | Where-Object { $_.name -like '*win-x64.zip' } | Select-Object -First 1
if (-not $Asset) {
  Write-Host "В релизе $LatestVersion не найден архив win-x64.zip." -ForegroundColor Red
  exit 1
}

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

Write-Host "Распаковываем обновление..." -ForegroundColor Cyan
Expand-Archive -Path $TempZip -DestinationPath $TempExtract -Force

$SourceRoot = Join-Path $TempExtract 'kviz-studio'
if (-not (Test-Path $SourceRoot)) {
  $SourceRoot = $TempExtract
}

# Update application directories while keeping data/ and config.env intact
foreach ($DirName in @('server', 'client', 'node_modules', 'quizzes')) {
  $SrcDir = Join-Path $SourceRoot $DirName
  $DstDir = Join-Path $AppDir $DirName
  if (Test-Path $SrcDir) {
    if (Test-Path $DstDir) { Remove-Item $DstDir -Recurse -Force }
    Copy-Item -Path $SrcDir -Destination $DstDir -Recurse -Force
  }
}

# Update runtime/node.exe (preserve cloudflared.exe if present)
$SrcNode = Join-Path $SourceRoot 'runtime\node.exe'
if (Test-Path $SrcNode) {
  $RuntimeDir = Join-Path $AppDir 'runtime'
  New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
  Copy-Item -Path $SrcNode -Destination (Join-Path $RuntimeDir 'node.exe') -Force
}

# Update root & helper files (excluding update.ps1 while running, copy via temp if present)
foreach ($FileName in @('package.json', 'VERSION', 'README-PORTABLE.txt', 'start.bat', 'start-tunnel.bat', 'update.bat', 'allow-firewall.bat')) {
  $SrcFile = Join-Path $SourceRoot $FileName
  if (Test-Path $SrcFile) {
    Copy-Item -Path $SrcFile -Destination (Join-Path $AppDir $FileName) -Force
  }
}

foreach ($ScriptName in @('tunnel.ps1', 'config.env.example')) {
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
