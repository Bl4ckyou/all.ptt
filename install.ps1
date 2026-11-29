# Installs the latest all.ptt binary on Windows.
# Usage: irm https://github.com/Bl4ckyou/all.ptt/releases/latest/download/install.ps1 | iex
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:PTT_REPO) { $env:PTT_REPO } else { 'Bl4ckyou/all.ptt' }
$Base = if ($env:PTT_HOME) { $env:PTT_HOME } else { Join-Path $env:LOCALAPPDATA 'all.ptt' }
$Target = Join-Path $Base 'ptt.exe'
$Programs = [Environment]::GetFolderPath('Programs')
$Shortcut = Join-Path $Programs 'all.ptt.lnk'

function Remove-FromPath([string]$Directory) {
  $current = [Environment]::GetEnvironmentVariable('Path', 'User')
  $parts = @($current -split ';' | Where-Object { $_ -and $_ -ne $Directory })
  [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')
}

if ($Uninstall) {
  Remove-Item -Force $Shortcut -ErrorAction SilentlyContinue
  Remove-FromPath $Base
  Remove-Item -Recurse -Force $Base -ErrorAction SilentlyContinue
  Write-Host 'all.ptt removed.'
  exit 0
}

$Architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($Architecture -ne 'AMD64') {
  throw "all.ptt currently ships a Windows x64 binary; this is $Architecture."
}

if ($env:PTT_VERSION) {
  $Tag = 'v' + $env:PTT_VERSION.TrimStart('v')
} else {
  $headers = @{}
  if ($env:GITHUB_TOKEN) { $headers['Authorization'] = "Bearer $($env:GITHUB_TOKEN)" }
  $release = Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/latest" -Headers $headers
  $Tag = $release.tag_name
}
$Version = $Tag.TrimStart('v')
$Asset = "ptt-$Version-windows-x64.exe"
$BaseUrl = "https://github.com/$Repo/releases/download/$Tag"

$Temp = Join-Path $env:TEMP ("ptt-install-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $Temp | Out-Null
try {
  Write-Host "Downloading all.ptt $Version..."
  $Download = Join-Path $Temp $Asset
  Invoke-WebRequest "$BaseUrl/$Asset" -OutFile $Download
  $Sums = (Invoke-RestMethod "$BaseUrl/SHA256SUMS") -split "`r?`n"
  $Line = $Sums |
    ForEach-Object { $_.Trim() } |
    Where-Object { $_ -match "\s+\*?$([regex]::Escape($Asset))$" } |
    Select-Object -First 1
  if (-not $Line) { throw "No checksum for $Asset." }
  $Expected = ($Line -split '\s+')[0].ToLowerInvariant()
  $Actual = (Get-FileHash $Download -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($Actual -ne $Expected) { throw 'Checksum mismatch; download rejected.' }

  New-Item -ItemType Directory -Force $Base | Out-Null
  if (Test-Path $Target) {
    try {
      Move-Item -Force $Target "$Target.old"
    } catch {
      throw 'Close all.ptt before installing an update.'
    }
  }
  Move-Item $Download $Target
  Unblock-File $Target
  Remove-Item -Force "$Target.old" -ErrorAction SilentlyContinue

  $Wsh = New-Object -ComObject WScript.Shell
  $Link = $Wsh.CreateShortcut($Shortcut)
  $Link.TargetPath = $Target
  $Link.WorkingDirectory = $Base
  $Link.Arguments = '--open'
  $Link.IconLocation = "$Target,0"
  $Link.Description = 'Local AI, in your language'
  $Link.Save()

  $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $Parts = @($UserPath -split ';' | Where-Object { $_ })
  if ($Parts -notcontains $Base) {
    [Environment]::SetEnvironmentVariable('Path', (($Parts + $Base) -join ';'), 'User')
  }

  Write-Host ''
  Write-Host "all.ptt $Version installed."
  Write-Host "  binary: $Target"
  Write-Host "  start menu: all.ptt"
  Write-Host "Run 'ptt --open' in a new terminal, or launch all.ptt from the Start menu."
} finally {
  Remove-Item -Recurse -Force $Temp -ErrorAction SilentlyContinue
}
