# dsh-restart fallback launcher (ASCII only, so PowerShell never guesses the encoding).
# Closes the running DeepSeek Harness window, waits, force-kills leftovers, then starts it again.
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [switch]$DryRun
)
$ErrorActionPreference = 'SilentlyContinue'

if (-not (Test-Path -LiteralPath $Exe)) { Write-Output ("MISSING_EXE " + $Exe); exit 2 }

# The process name keeps the spaces ("DeepSeek Harness"); Get-Process -Name takes it verbatim.
$processName = [System.IO.Path]::GetFileNameWithoutExtension($Exe)

if ($DryRun) {
  $found = Get-Process -Name $processName
  if (-not $found) { Write-Output ("DRYRUN no process named " + $processName); exit 3 }
  foreach ($p in $found) { Write-Output ("DRYRUN pid=" + $p.Id + " window=" + $p.MainWindowHandle) }
  exit 0
}

# Let the HTTP response of /dsh-restart/run leave the process first.
Start-Sleep -Milliseconds 700

# Ask every window of the app to close (normal quit path).
Get-Process -Name $processName | ForEach-Object {
  if ($_.MainWindowHandle -ne 0) { $_.CloseMainWindow() | Out-Null }
}

# Give it up to 10 seconds to exit on its own.
$deadline = (Get-Date).AddSeconds(10)
while ((Get-Date) -lt $deadline) {
  if (-not (Get-Process -Name $processName)) { break }
  Start-Sleep -Milliseconds 300
}

# Anything still alive is stuck (or a "task is running" dialog blocked the quit): kill it.
Get-Process -Name $processName | Stop-Process -Force
Start-Sleep -Milliseconds 900

# Relaunch from the same folder so relative resources still resolve, then make sure it stayed up.
$workdir = Split-Path -Parent $Exe
for ($attempt = 1; $attempt -le 2; $attempt++) {
  Start-Process -FilePath $Exe -WorkingDirectory $workdir
  Start-Sleep -Seconds 5
  if (Get-Process -Name $processName) { exit 0 }
}
exit 1
