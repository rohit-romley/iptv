$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$pidFile = Join-Path $root "run\server.pid"

if (!(Test-Path $pidFile)) {
  Write-Host "No PID file found. Server may already be stopped."
  exit 0
}

try {
  $pid = [int](Get-Content $pidFile -ErrorAction Stop)
  $proc = Get-Process -Id $pid -ErrorAction SilentlyContinue
  if ($proc) {
    Stop-Process -Id $pid -Force
    Write-Host "Stopped server process PID $pid"
  } else {
    Write-Host "Process $pid not running."
  }
} catch {
  Write-Host "Could not stop process from PID file."
}

Remove-Item $pidFile -ErrorAction SilentlyContinue
