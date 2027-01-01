# EVO for Windows - standalone installer (no Bun, no git, no build step needed)
#
#   irm https://github.com/SkyLaTry/evo-agent/releases/latest/download/install.ps1 | iex
#
# Installs the prebuilt evo.exe from the GitHub release into
#   %USERPROFILE%\.local\lib\evo\bin\evo.exe   (the binary)
#   %USERPROFILE%\.local\bin\evo.exe           (the command on PATH)
# ...the same layout script/install-evo.ts uses, so both install paths agree.
#
# Environment overrides:
#   $env:EVO_VERSION = "2.6.8"   install a pinned version (default: latest release)
#   $env:EVO_BASE_URL = "..."    release base URL (mirrors / local testing)
#
# Requires Windows 10 or newer, 64-bit (x64 or ARM64). PowerShell 5.1+.

$ErrorActionPreference = "Stop"
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12, [Net.SecurityProtocolType]::Tls13
} catch {
}

$Repo = "SkyLaTry/evo-agent"
$Base = if ($env:EVO_BASE_URL) { $env:EVO_BASE_URL.TrimEnd("/") } else { "https://github.com/$Repo/releases" }
$Version = $env:EVO_VERSION

# --- architecture ---------------------------------------------------------
# PROCESSOR_ARCHITEW6432 is set when a 32-bit PowerShell runs on 64-bit Windows.
$Arch = $env:PROCESSOR_ARCHITECTURE
if ($env:PROCESSOR_ARCHITEW6432) { $Arch = $env:PROCESSOR_ARCHITEW6432 }
if (-not $Arch) { $Arch = "unknown" }
switch ($Arch) {
  "AMD64" { $Target = "windows-x64" }
  "ARM64" { $Target = "windows-arm64" }
  default {
    Write-Host "EVO does not support this system ($Arch)."
    Write-Host "EVO needs 64-bit Windows: x64 (most PCs) or ARM64 (Snapdragon laptops)."
    exit 1
  }
}

$Asset = "evo-$Target.exe"
if ($Version) {
  $Prefix = "$Base/download/v$($Version.TrimStart('v'))"
} else {
  $Prefix = "$Base/latest/download"
}

$LocalBin = Join-Path $env:USERPROFILE ".local\bin"
$InstallDir = Join-Path $env:USERPROFILE ".local\lib\evo\bin"
$Installed = Join-Path $InstallDir "evo.exe"
$Link = Join-Path $LocalBin "evo.exe"

$Tmp = Join-Path ([IO.Path]::GetTempPath()) "evo-install-$PID"
if (Test-Path $Tmp) { Remove-Item $Tmp -Recurse -Force }
New-Item -ItemType Directory -Path $Tmp | Out-Null

function Download($Url, $Out) {
  Write-Host "Downloading $Url"
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & curl.exe --fail --location --silent --show-error --output $Out $Url
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url (curl exit $LASTEXITCODE)" }
  } else {
    Invoke-WebRequest -Uri $Url -OutFile $Out -UseBasicParsing
  }
}

try {
  # --- fetch + verify -------------------------------------------------------
  $Binary = Join-Path $Tmp $Asset
  $Sums = Join-Path $Tmp "SHA256SUMS"
  Download "$Prefix/$Asset" $Binary
  Download "$Prefix/SHA256SUMS" $Sums

  $Line = Select-String -Path $Sums -Pattern ([regex]::Escape($Asset)) | Select-Object -First 1
  if (-not $Line) { throw "SHA256SUMS has no entry for $Asset" }
  $Expected = ($Line.Line -split "\s+")[0].ToLowerInvariant()
  $Actual = (Get-FileHash -Path $Binary -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($Expected -ne $Actual) {
    throw "Checksum mismatch for $Asset`n  expected: $Expected`n  actual:   $Actual"
  }
  Write-Host "Checksum OK."

  # --- install --------------------------------------------------------------
  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  New-Item -ItemType Directory -Path $LocalBin -Force | Out-Null

  $Staged = Join-Path $Tmp $Asset
  try {
    # Move-Item fails while a running evo.exe holds the file; that is the only
    # expected failure here, so say what to do instead of dumping a stack trace.
    Move-Item -Path $Staged -Destination $Installed -Force
    Copy-Item -Path $Installed -Destination $Link -Force
  } catch {
    Write-Host "Could not replace $Installed."
    Write-Host "If EVO is running, close it (check the tray) and run the installer again."
    throw
  }

  # --- PATH (user scope, no admin needed) ------------------------------------
  # The persistent user-PATH write is a convenience; if the platform refuses the
  # "User" scope the install still succeeds and we print the manual hint below.
  $PathPersisted = $false
  $PathNewlyAdded = $false
  try {
    $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $UserPath) { $UserPath = "" }
    $Parts = $UserPath -split ";" | Where-Object { $_ }
    if ($Parts -notcontains $LocalBin) {
      [Environment]::SetEnvironmentVariable("Path", (($Parts + $LocalBin) -join ";"), "User")
      $PathPersisted = $true
      $PathNewlyAdded = $true
      Write-Host "Added $LocalBin to your user PATH."
    } else {
      $PathPersisted = $true
    }
  } catch {
    Write-Host "Could not update the user PATH automatically."
  }
  if (($env:Path -split ";") -notcontains $LocalBin) { $env:Path = "$env:Path;$LocalBin" }

  # --- verify ----------------------------------------------------------------
  $VersionOut = & $Link --version
  Write-Host ""
  Write-Host "EVO installed: $VersionOut"
  Write-Host "Command: $Link"
  Write-Host ""
  if ($PathNewlyAdded) {
    Write-Host "Open a NEW terminal for the PATH change to take effect, then run: evo"
  } elseif (-not $PathPersisted) {
    Write-Host "Add $LocalBin to your PATH (or open a new shell) and run: evo"
  } else {
    Write-Host "Run: evo"
  }
  Write-Host "Note: the binary is not code-signed. If Windows SmartScreen warns,"
  Write-Host "choose 'More info' -> 'Run anyway' on the first start."
} finally {
  Remove-Item $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}