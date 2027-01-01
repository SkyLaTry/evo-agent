# YODIA local-AI full stack — ONE command, everything automatic (Windows x64/ARM64).
#
#   irm https://github.com/SkyLaTry/evo-agent/releases/latest/download/install-fullstack.ps1 | iex
#
# What happens (every download checksum-verified):
#   [1/4] EVO agent engine     -> %USERPROFILE%\.local\bin\evo.exe
#   [2/4] YSR local router     -> %LOCALAPPDATA%\yodia-smart-router\bin\ysr.exe
#   [3/4] Inference engine     -> llama-server pack matched to your GPU (CUDA > Vulkan > CPU)
#   [4/4] Autostart            -> Startup-folder entry (hidden) + the router starts right now
# EVO detects the running router automatically at 127.0.0.1:18765 — nothing else to do.
#
# Flags / environment:
#   -NoAutostart | $env:EVO_NO_AUTOSTART=1   skip the Startup entry (still starts now)
#   $env:EVO_VERSION / $env:YSR_VERSION      pin versions (default: latest release)
#   $env:EVO_RELEASE_BASE / $env:YSR_RELEASE_BASE   release bases (mirrors / testing)
#
# Requires Windows 10 or newer, 64-bit (x64 or ARM64). PowerShell 5.1+.

param(
  [switch]$NoAutostart
)

$ErrorActionPreference = "Stop"
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12, [Net.SecurityProtocolType]::Tls13
} catch {
}

$EvoRepo = "SkyLaTry/evo-agent"
$YsrRepo = "SkyLaTry/yodia-smart-router"
$EvoBase = if ($env:EVO_RELEASE_BASE) { $env:EVO_RELEASE_BASE.TrimEnd("/") } else { "https://github.com/$EvoRepo/releases" }
$YsrBase = if ($env:YSR_RELEASE_BASE) { $env:YSR_RELEASE_BASE.TrimEnd("/") } else { "https://github.com/$YsrRepo/releases" }
$Port = if ($env:YSR_PORT) { $env:YSR_PORT } else { "18765" }
$NoAutostart = $NoAutostart -or ($env:EVO_NO_AUTOSTART -eq "1")

# --- architecture ---------------------------------------------------------
$Arch = $env:PROCESSOR_ARCHITECTURE
if ($env:PROCESSOR_ARCHITEW6432) { $Arch = $env:PROCESSOR_ARCHITEW6432 }
if (-not $Arch) { $Arch = "unknown" }
switch ($Arch) {
  "AMD64" { $Target = "windows-x64" }
  "ARM64" { $Target = "windows-arm64" }
  default {
    Write-Host "EVO does not support this system ($Arch)."
    Write-Host "The full stack needs 64-bit Windows: x64 (most PCs) or ARM64 (Snapdragon laptops)."
    exit 1
  }
}

$LocalBin = Join-Path $env:USERPROFILE ".local\bin"
$EvoInstallDir = Join-Path $env:USERPROFILE ".local\lib\evo\bin"
$EvoInstalled = Join-Path $EvoInstallDir "evo.exe"
$EvoLink = Join-Path $LocalBin "evo.exe"
$LocalApp = $env:LOCALAPPDATA
if (-not $LocalApp) { $LocalApp = Join-Path $env:USERPROFILE "AppData\Local" }
$YsrBinDir = Join-Path $LocalApp "yodia-smart-router\bin"
$YsrExe = Join-Path $YsrBinDir "ysr.exe"

$Tmp = Join-Path ([IO.Path]::GetTempPath()) "evo-fullstack-install-$PID"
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

function Add-UserPathEntry([string]$Dir) {
  if (-not (Test-Path -LiteralPath $Dir)) { New-Item -ItemType Directory -Force -Path $Dir | Out-Null }
  try {
    $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $UserPath) { $UserPath = "" }
    $Parts = @($UserPath -split ";" | Where-Object { $_ })
    if ($Parts -notcontains $Dir) {
      [Environment]::SetEnvironmentVariable("Path", (($Parts + $Dir) -join ";"), "User")
      Write-Host "Added $Dir to your user PATH."
    }
  } catch {
    Write-Host "Could not update the user PATH automatically."
  }
  if (($env:Path -split ";") -notcontains $Dir) { $env:Path = "$env:Path;$Dir" }
}

try {
  # [1/4] EVO ------------------------------------------------------------
  Write-Host "[1/4] EVO agent engine"
  $EvoAsset = "evo-$Target.exe"
  if ($env:EVO_VERSION) {
    $EvoUrl = "$EvoBase/download/v$($env:EVO_VERSION.TrimStart('v'))"
  } else {
    $EvoUrl = "$EvoBase/latest/download"
  }
  $EvoFile = Join-Path $Tmp $EvoAsset
  $EvoSums = Join-Path $Tmp "evo-SHA256SUMS"
  Download "$EvoUrl/$EvoAsset" $EvoFile
  Download "$EvoUrl/SHA256SUMS" $EvoSums
  $Line = Select-String -Path $EvoSums -Pattern ([regex]::Escape($EvoAsset)) | Select-Object -First 1
  if (-not $Line) { throw "SHA256SUMS has no entry for $EvoAsset" }
  $Expected = ($Line.Line -split "\s+")[0].ToLowerInvariant()
  $Actual = (Get-FileHash -Path $EvoFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($Expected -ne $Actual) { throw "Checksum mismatch for $EvoAsset" }
  Write-Host "Checksum OK."
  New-Item -ItemType Directory -Path $EvoInstallDir -Force | Out-Null
  New-Item -ItemType Directory -Path $LocalBin -Force | Out-Null
  try {
    Copy-Item -Path $EvoFile -Destination $EvoInstalled -Force
    Copy-Item -Path $EvoInstalled -Destination $EvoLink -Force
  } catch {
    Write-Host "Could not replace $EvoInstalled. If EVO is running, close it and run again."
    throw
  }
  # POSIX execute bits for non-Windows hosts (Copy-Item does not carry the
  # mode bit there; a no-op concern on Windows, where .exe needs no bit).
  if ($env:OS -ne "Windows_NT") {
    foreach ($f in @($EvoInstalled, $EvoLink)) { chmod 755 $f 2>$null }
  }
  Add-UserPathEntry $LocalBin
  & $EvoLink --version

  # [2/4] YSR router -----------------------------------------------------
  Write-Host ""
  Write-Host "[2/4] Yodia Smart Router (local-first LLM router)"
  $YsrAsset = "ysr-$Target.exe"
  if ($env:YSR_VERSION) {
    $YsrUrl = "$YsrBase/download/v$($env:YSR_VERSION.TrimStart('v'))"
  } else {
    $YsrUrl = "$YsrBase/latest/download"
  }
  $YsrFile = Join-Path $Tmp $YsrAsset
  $YsrSum = Join-Path $Tmp "ysr-sha256"
  Download "$YsrUrl/$YsrAsset" $YsrFile
  Download "$YsrUrl/$YsrAsset.sha256" $YsrSum
  $YsrExpected = ((Get-Content $YsrSum -First 1) -split "\s+")[0].ToLowerInvariant()
  $YsrActual = (Get-FileHash -Path $YsrFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($YsrExpected -ne $YsrActual) { throw "Checksum mismatch for $YsrAsset" }
  Write-Host "Checksum OK."
  New-Item -ItemType Directory -Path $YsrBinDir -Force | Out-Null
  Copy-Item -Path $YsrFile -Destination $YsrExe -Force
  if ($env:OS -ne "Windows_NT") { chmod 755 $YsrExe 2>$null }
  Add-UserPathEntry $YsrBinDir

  # [3/4] engine ---------------------------------------------------------
  Write-Host ""
  Write-Host "[3/4] Inference engine (matched to your GPU — this can be a large download)"
  try {
    & $YsrExe engine update
    if ($LASTEXITCODE -eq 0) {
      Write-Host "Engine ready."
    } else {
      throw "engine update exited $LASTEXITCODE"
    }
  } catch {
    Write-Host "Warning: engine download failed. The router still works with LM Studio/Ollama"
    Write-Host "peers or a manual YSR_LLAMA_SERVER. Retry any time: ysr engine update"
  }

  # [4/4] service ----------------------------------------------------------
  Write-Host ""
  Write-Host "[4/4] Router service"

  function Test-RouterHealthy {
    try {
      Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3 | Out-Null
      return $true
    } catch {
      return $false
    }
  }

  if (Test-RouterHealthy) {
    Write-Host "A router is already running on port $Port — EVO will use it; not starting a second one."
  } else {
    # Start now (hidden on Windows; -WindowStyle is Windows-only).
    if ($env:OS -eq "Windows_NT") {
      Start-Process -FilePath $YsrExe -ArgumentList "serve" -WindowStyle Hidden
    } else {
      Start-Process -FilePath $YsrExe -ArgumentList "serve"
    }
    Write-Host "Router started."
    if (-not $NoAutostart -and $env:OS -eq "Windows_NT") {
      try {
        $StartupDir = [Environment]::GetFolderPath("Startup")
        $Shell = New-Object -ComObject WScript.Shell
        $Lnk = $Shell.CreateShortcut((Join-Path $StartupDir "Yodia Smart Router.lnk"))
        $Lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
        $Lnk.Arguments = "-NoProfile -WindowStyle Hidden -Command `"& '$YsrExe' serve`""
        $Lnk.WindowStyle = 7
        $Lnk.Description = "Yodia Smart Router (local-first LLM router for EVO)"
        $Lnk.Save()
        Write-Host "Autostart installed (Startup folder, hidden): starts at login."
      } catch {
        Write-Host "Warning: could not create the Startup entry — the router runs now, but not at login."
      }
    }
  }

  $Healthy = $false
  for ($i = 0; $i -lt 10; $i++) {
    if (Test-RouterHealthy) { $Healthy = $true; break }
    Start-Sleep -Seconds 2
  }
  if ($Healthy) {
    Write-Host "Router healthy: http://127.0.0.1:$Port/health"
  } else {
    Write-Host "Warning: the router is not answering yet — check %LOCALAPPDATA%\yodia-smart-router\logs"
  }

  Write-Host ""
  Write-Host "All set. Open a NEW terminal and run: evo"
  Write-Host "YSR models appear in EVO automatically (provider 'yodia-smart-router')."
  Write-Host "First model:  ysr models pull-smoke   (or import your own GGUFs: ysr models import <file>)"
  Write-Host ""
  Write-Host "Note: the binaries are not code-signed. If Windows SmartScreen warns,"
  Write-Host "choose 'More info' -> 'Run anyway' on the first start."
} finally {
  Remove-Item $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}