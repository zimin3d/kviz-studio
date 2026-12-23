param(
  [string]$Version = 'v2.0.1'
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

Write-Host "=== Сборка Kviz Studio Portable ($Version) ===" -ForegroundColor Yellow

# 1. Build frontend
Write-Host "[1/5] Сборка фронтенда (client/dist)..." -ForegroundColor Cyan
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Ошибка сборки фронтенда" }

# 2. Download & cache official Node.js v22 LTS Windows x64 binary
$CacheDir = Join-Path $RootDir '.node-cache'
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null

$CachedNodeExe = Join-Path $CacheDir 'node.exe'
if (-not (Test-Path $CachedNodeExe)) {
  Write-Host "[2/5] Скачиваем официальный портативный Node.js v22 LTS (win-x64)..." -ForegroundColor Cyan
  $Shasums = (Invoke-WebRequest -UseBasicParsing 'https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt').Content
  $Line = ($Shasums -split "`n" | Where-Object { $_ -match 'node-v22\.\d+\.\d+-win-x64\.zip' } | Select-Object -First 1).Trim()
  if (-not $Line) { throw "Не удалось определить последнюю версию Node.js v22 win-x64" }
  $Parts = $Line -split '\s+'
  $ExpectedHash = $Parts[0]
  $ZipName = $Parts[1]
  $NodeZipPath = Join-Path $CacheDir $ZipName

  Invoke-WebRequest -Uri "https://nodejs.org/dist/latest-v22.x/$ZipName" -OutFile $NodeZipPath -UseBasicParsing
  $ActualHash = (Get-FileHash -Path $NodeZipPath -Algorithm SHA256).Hash.ToLower()
  if ($ActualHash -ne $ExpectedHash.ToLower()) {
    throw "Несовпадение SHA256 для $ZipName"
  }

  $ExtractDir = Join-Path $CacheDir 'extracted'
  if (Test-Path $ExtractDir) { Remove-Item $ExtractDir -Recurse -Force }
  Expand-Archive -Path $NodeZipPath -DestinationPath $ExtractDir -Force
  $FoundExe = Get-ChildItem -Path $ExtractDir -Recurse -Filter 'node.exe' | Select-Object -First 1
  Copy-Item -Path $FoundExe.FullName -Destination $CachedNodeExe -Force
  Remove-Item $ExtractDir -Recurse -Force
} else {
  Write-Host "[2/5] Используем закэшированный runtime node.exe..." -ForegroundColor Cyan
}

# 3. Assemble portable directory
Write-Host "[3/5] Формируем структуру portable-папки..." -ForegroundColor Cyan
$ReleaseDir = Join-Path $RootDir 'release'
$StageRoot = Join-Path $ReleaseDir 'kviz-studio'
if (Test-Path $StageRoot) { Remove-Item $StageRoot -Recurse -Force }

New-Item -ItemType Directory -Force -Path (Join-Path $StageRoot 'runtime') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $StageRoot 'client') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $StageRoot 'portable') | Out-Null

Copy-Item -Path $CachedNodeExe -Destination (Join-Path $StageRoot 'runtime\node.exe') -Force
Copy-Item -Path (Join-Path $RootDir 'server') -Destination (Join-Path $StageRoot 'server') -Recurse -Force
Copy-Item -Path (Join-Path $RootDir 'client\dist') -Destination (Join-Path $StageRoot 'client\dist') -Recurse -Force
Copy-Item -Path (Join-Path $RootDir 'node_modules') -Destination (Join-Path $StageRoot 'node_modules') -Recurse -Force
if (Test-Path (Join-Path $RootDir 'quizzes')) {
  Copy-Item -Path (Join-Path $RootDir 'quizzes') -Destination (Join-Path $StageRoot 'quizzes') -Recurse -Force
}
Copy-Item -Path (Join-Path $RootDir 'package.json') -Destination (Join-Path $StageRoot 'package.json') -Force

# Launcher & updater scripts
Copy-Item -Path (Join-Path $RootDir 'portable\start.bat') -Destination (Join-Path $StageRoot 'start.bat') -Force
Copy-Item -Path (Join-Path $RootDir 'portable\start-tunnel.bat') -Destination (Join-Path $StageRoot 'start-tunnel.bat') -Force
Copy-Item -Path (Join-Path $RootDir 'portable\update.bat') -Destination (Join-Path $StageRoot 'update.bat') -Force
Copy-Item -Path (Join-Path $RootDir 'portable\allow-firewall.bat') -Destination (Join-Path $StageRoot 'allow-firewall.bat') -Force
Copy-Item -Path (Join-Path $RootDir 'portable\README-PORTABLE.txt') -Destination (Join-Path $StageRoot 'README-PORTABLE.txt') -Force
Copy-Item -Path (Join-Path $RootDir 'portable\config.env.example') -Destination (Join-Path $StageRoot 'config.env') -Force
Copy-Item -Path (Join-Path $RootDir 'portable\config.env.example') -Destination (Join-Path $StageRoot 'portable\config.env.example') -Force
Copy-Item -Path (Join-Path $RootDir 'portable\update.ps1') -Destination (Join-Path $StageRoot 'portable\update.ps1') -Force
Copy-Item -Path (Join-Path $RootDir 'portable\tunnel.ps1') -Destination (Join-Path $StageRoot 'portable\tunnel.ps1') -Force

# Normalize line endings & BOMs for Windows 10 cmd.exe / PowerShell 5.1 compatibility
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false
$Utf8Bom   = New-Object System.Text.UTF8Encoding $true

foreach ($BatFile in (Get-ChildItem -Path $StageRoot -Filter '*.bat')) {
  $Content = [System.IO.File]::ReadAllText($BatFile.FullName, $Utf8NoBom) -replace "`r?`n", "`r`n"
  [System.IO.File]::WriteAllText($BatFile.FullName, $Content, $Utf8NoBom)
}
foreach ($Ps1File in (Get-ChildItem -Path (Join-Path $StageRoot 'portable') -Filter '*.ps1')) {
  $Content = [System.IO.File]::ReadAllText($Ps1File.FullName) -replace "`r?`n", "`r`n"
  [System.IO.File]::WriteAllText($Ps1File.FullName, $Content, $Utf8Bom)
}
foreach ($EnvFile in @('config.env', 'portable\config.env.example')) {
  $EnvPath = Join-Path $StageRoot $EnvFile
  if (Test-Path $EnvPath) {
    $Content = [System.IO.File]::ReadAllText($EnvPath) -replace "`r?`n", "`r`n"
    [System.IO.File]::WriteAllText($EnvPath, $Content, $Utf8NoBom)
  }
}
$ReadmePath = Join-Path $StageRoot 'README-PORTABLE.txt'
$ReadmeContent = [System.IO.File]::ReadAllText($ReadmePath) -replace "`r?`n", "`r`n"
[System.IO.File]::WriteAllText($ReadmePath, $ReadmeContent, $Utf8Bom)

[System.IO.File]::WriteAllText((Join-Path $StageRoot 'VERSION'), "$Version`n", $Utf8NoBom)

# 4. Pack ZIP archive
$ZipOut = Join-Path $ReleaseDir "kviz-studio-$Version-win-x64.zip"
if (Test-Path $ZipOut) { Remove-Item $ZipOut -Force }

Write-Host "[4/5] Упаковываем архив $ZipOut..." -ForegroundColor Cyan
tar.exe -a -c -f $ZipOut -C $ReleaseDir 'kviz-studio'

$ZipHash = (Get-FileHash -Path $ZipOut -Algorithm SHA256).Hash.ToLower()
$SumsFile = Join-Path $ReleaseDir 'SHA256SUMS.txt'
[System.IO.File]::WriteAllText($SumsFile, "$ZipHash  kviz-studio-$Version-win-x64.zip`n")

$ZipInfo = Get-Item $ZipOut
$SizeMb = [Math]::Round($ZipInfo.Length / 1MB, 2)
Write-Host "[5/5] Готово! Архив: $ZipOut ($SizeMb МБ, SHA256: $ZipHash)" -ForegroundColor Green
