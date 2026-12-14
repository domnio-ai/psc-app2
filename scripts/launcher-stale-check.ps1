<#
  Used by Start_App2.bat when a port is already in use. Works out whether the process listening
  there was started BEFORE the latest change to the code it serves; if so, it is serving old code.

  Exit codes: 0 = current, 20 = started before the latest code change (stale),
              21 = a build snapshot (vite preview) older than the latest frontend change, 1 = could not tell.
  It never stops a process; the launcher tells the person which window to close.
#>
param(
  [Parameter(Mandatory = $true)][int]$Port,
  [Parameter(Mandatory = $true)][string]$AppRoot,
  [Parameter(Mandatory = $true)][ValidateSet('backend', 'frontend')][string]$Kind
)

try {
  $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
  $process = Get-Process -Id $listener.OwningProcess -ErrorAction Stop
  $started = $process.StartTime
} catch {
  exit 1
}

# The code each server serves.
$paths = if ($Kind -eq 'backend') {
  @((Join-Path $AppRoot 'backend\src'), (Join-Path $AppRoot 'backend\migrations'), (Join-Path $AppRoot 'backend\package.json'))
} else {
  @((Join-Path $AppRoot 'src'), (Join-Path $AppRoot 'index.html'), (Join-Path $AppRoot 'vite.config.ts'), (Join-Path $AppRoot 'package.json'))
}
$newest = $paths | Where-Object { Test-Path $_ } | ForEach-Object {
  if ((Get-Item $_).PSIsContainer) { Get-ChildItem $_ -Recurse -File -ErrorAction SilentlyContinue } else { Get-Item $_ }
} | Sort-Object LastWriteTime -Descending | Select-Object -First 1

if (-not $newest) { exit 1 }

if ($Kind -eq 'frontend') {
  # The Vite dev server reloads changed code by itself; only a built snapshot (vite preview) goes stale.
  $commandLine = (Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)" -ErrorAction SilentlyContinue).CommandLine
  if ($commandLine -notmatch 'preview') { exit 0 }
  if ($newest.LastWriteTime -gt $started) {
    Write-Host ("Port {0} serves a frontend build made at {1:HH:mm dd MMM}; the code changed at {2:HH:mm dd MMM} ({3})." -f $Port, $started, $newest.LastWriteTime, $newest.Name)
    exit 21
  }
  exit 0
}

if ($newest.LastWriteTime -gt $started) {
  Write-Host ("Port {0} runs code started at {1:HH:mm dd MMM}; the code changed at {2:HH:mm dd MMM} ({3})." -f $Port, $started, $newest.LastWriteTime, $newest.Name)
  exit 20
}
exit 0
