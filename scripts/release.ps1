# Release build without installers. The Start menu shortcut and file
# associations point directly at src-tauri\target\release\photo-viewer.exe,
# so this build *is* the installed app. Windows locks a running exe, so any
# running instance is closed first and relaunched (with the same file) after.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root "src-tauri\target\release\photo-viewer.exe"

$running = @(Get-CimInstance Win32_Process -Filter "Name = 'photo-viewer.exe'" |
  Where-Object { $_.ExecutablePath -eq $exe })
$relaunchArgs = @()
foreach ($p in $running) {
  # Recover the file argument (everything after the quoted/unquoted exe path)
  $argLine = $p.CommandLine -replace '^\s*("[^"]*"|\S+)\s*', ''
  $relaunchArgs += , $argLine
  Stop-Process -Id $p.ProcessId -Force
}
if ($running.Count) {
  Write-Host "Closed $($running.Count) running instance(s)."
  Start-Sleep -Milliseconds 500
}

Push-Location $root
try {
  npm run tauri build -- --no-bundle
  $buildOk = $LASTEXITCODE -eq 0
} finally {
  Pop-Location
}

foreach ($a in $relaunchArgs) {
  if ($a) { Start-Process -FilePath $exe -ArgumentList $a } else { Start-Process -FilePath $exe }
}
if ($relaunchArgs.Count) { Write-Host "Relaunched $($relaunchArgs.Count) instance(s)." }

if (-not $buildOk) { Write-Error "Build failed." }
