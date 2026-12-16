$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$dataDir = Join-Path $root 'data'
if (-not (Test-Path $dataDir)) { New-Item -ItemType Directory -Path $dataDir | Out-Null }
$log = Join-Path $dataDir 'tunnel.log'
$errLog = Join-Path $dataDir 'tunnel.err.log'
if (Test-Path $log) { Remove-Item $log -Force -ErrorAction SilentlyContinue }
if (Test-Path $errLog) { Remove-Item $errLog -Force -ErrorAction SilentlyContinue }

Write-Host ''
Write-Host 'Starting the free public tunnel...'
$sshArgs = @(
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'BatchMode=yes',
  '-o', 'ServerAliveInterval=30',
  '-o', 'ServerAliveCountMax=3',
  '-o', 'ExitOnForwardFailure=yes',
  '-R', '80:127.0.0.1:4173',
  'nokey@localhost.run'
)
$proc = Start-Process -FilePath 'ssh' -ArgumentList $sshArgs -RedirectStandardOutput $log -RedirectStandardError $errLog -PassThru -WindowStyle Hidden
$url = $null
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 750
  if (Test-Path $log) {
    $text = Get-Content $log -Raw -ErrorAction SilentlyContinue
    if ($text -match 'https://[a-z0-9]+\.app\.lhr\.life') { $url = $Matches[0]; break }
  }
  if ($proc.HasExited) { break }
}
if (-not $url) {
  Write-Host ''
  Write-Host 'Could not get a public tunnel link. Check your internet connection and run Start-Silicon.cmd again.'
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  exit 1
}

Write-Host ''
Write-Host 'Backend tunnel link:' $url
Write-Host 'Updating the always-on website address...'
& node (Join-Path $root 'scripts\update-pages-config.mjs') $url
Write-Host ''
Write-Host 'Always-on website: https://wixxy0-ai.github.io/Silicon/'
Write-Host 'Keep this window and the server window open while people use the app.'
Write-Host 'Press Ctrl+C to stop the tunnel.'
try { Wait-Process -Id $proc.Id } finally {
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
}
