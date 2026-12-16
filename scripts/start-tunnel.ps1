$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$dataDir = Join-Path $root 'data'
if (-not (Test-Path $dataDir)) { New-Item -ItemType Directory -Path $dataDir | Out-Null }
$ngrok = Join-Path $root 'tools\ngrok.exe'
$tokenFile = Join-Path $dataDir 'ngrok-token.txt'
$log = Join-Path $dataDir 'tunnel.log'
$errLog = Join-Path $dataDir 'tunnel.err.log'

if (-not (Test-Path $ngrok)) {
  Write-Host 'Missing tools\ngrok.exe. Restore the tools folder and try again.'
  exit 1
}

$token = ''
if (Test-Path $tokenFile) { $token = (Get-Content $tokenFile -Raw).Trim() }
if ($token.Length -lt 10) {
  Write-Host ''
  Write-Host 'One-time setup: paste your free ngrok authtoken.'
  Write-Host 'Get it from https://dashboard.ngrok.com/get-started/your-authtoken'
  $secure = Read-Host 'Authtoken (hidden)' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $token = [Runtime.InteropServices.Marshal]::PtrToStringAuto($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  $token = $token.Trim()
  if ($token.Length -lt 10) { Write-Host 'No token entered. Stopped.'; exit 1 }
  Set-Content -Path $tokenFile -Value $token -NoNewline -Encoding ASCII
  Write-Host 'Token saved for next time.'
}
$env:NGROK_AUTHTOKEN = $token

if (Test-Path $log) { Remove-Item $log -Force -ErrorAction SilentlyContinue }
if (Test-Path $errLog) { Remove-Item $errLog -Force -ErrorAction SilentlyContinue }

Write-Host ''
Write-Host 'Starting the stable free tunnel...'
$proc = Start-Process -FilePath $ngrok -ArgumentList @('http', '4173', '--log=stdout', '--log-format=logfmt') -RedirectStandardOutput $log -RedirectStandardError $errLog -PassThru -WindowStyle Hidden
$url = $null
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 750
  if (Test-Path $log) {
    $text = Get-Content $log -Raw -ErrorAction SilentlyContinue
    if ($text -match 'https://[a-z0-9.-]+\.ngrok-free\.app') { $url = $Matches[0]; break }
  }
  if ($proc.HasExited) { break }
}
if (-not $url) {
  Write-Host ''
  Write-Host 'Could not get an ngrok link. Check your internet connection and token, then run Start-Silicon.cmd again.'
  if (Test-Path $log) { Get-Content $log -Tail 4 | ForEach-Object { Write-Host $_ } }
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
