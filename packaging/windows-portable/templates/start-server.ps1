$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$envFile = Join-Path $root "config\app.env"
$nodePath = Join-Path $root "runtime\node.exe"
$serverPath = Join-Path $root "app\server.js"
$pidFile = Join-Path $root "run\server.pid"
$logFile = Join-Path $root "logs\server.log"

if (!(Test-Path $envFile)) {
  Write-Error "Missing config file: $envFile"
}
if (!(Test-Path $nodePath)) {
  Write-Error "Missing runtime: $nodePath"
}
if (!(Test-Path $serverPath)) {
  Write-Error "Missing server file: $serverPath"
}

Get-Content $envFile | ForEach-Object {
  $line = $_.Trim()
  if ($line -eq "" -or $line.StartsWith("#")) { return }
  $parts = $line -split "=", 2
  if ($parts.Length -eq 2) {
    [Environment]::SetEnvironmentVariable($parts[0].Trim(), $parts[1].Trim(), "Process")
  }
}

if (-not $env:HOST) { $env:HOST = "127.0.0.1" }
if (-not $env:PORT) { $env:PORT = "3000" }
if (-not $env:NODE_ENV) { $env:NODE_ENV = "production" }

$url = "http://$($env:HOST):$($env:PORT)"
$healthUrl = "$url/health"

if (Test-Path $pidFile) {
  try {
    $existingPid = [int](Get-Content $pidFile -ErrorAction Stop)
    $proc = Get-Process -Id $existingPid -ErrorAction SilentlyContinue
    if ($proc) {
      Write-Host "Server already running (PID: $existingPid). Opening browser..."
      Start-Process $url
      exit 0
    }
  } catch {}
}

New-Item -ItemType Directory -Force -Path (Split-Path -Parent $pidFile) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $logFile) | Out-Null

$process = Start-Process -FilePath $nodePath -ArgumentList "`"$serverPath`"" -WorkingDirectory (Join-Path $root "app") -RedirectStandardOutput $logFile -RedirectStandardError $logFile -PassThru -WindowStyle Hidden
Set-Content -Path $pidFile -Value $process.Id

$maxAttempts = 30
for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
  Start-Sleep -Milliseconds 500
  try {
    $response = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 2
    if ($response.StatusCode -eq 200) {
      Write-Host "Server is healthy at $url"
      Start-Process $url
      exit 0
    }
  } catch {
    $proc = Get-Process -Id $process.Id -ErrorAction SilentlyContinue
    if (-not $proc) {
      Write-Error "Server exited early. Check logs at $logFile"
    }
  }
}

Write-Error "Server did not become healthy in time. Check logs at $logFile"
