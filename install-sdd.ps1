# Installs or uninstalls this fork's OpenCode (sdd-release) on Windows, with its plugins (skills,
# skills-pack, langfuse, plan-mode, monitor, lsp, local-discovery and session-cost). macOS and Linux: install-sdd.sh.
#
#   irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1 | iex
#
# With options, run it as a script block:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Version sdd-v1.0.0
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Uninstall
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -EuProfile
param(
  # A release such as sdd-v1.0.0; the latest when empty.
  [string]$Version = $env:OPENCODE_SDD_VERSION,
  # Remove OpenCode and its plugins, keeping sessions and settings.
  [switch]$Uninstall,
  # Install OpenCode without its plugins.
  [switch]$NoPlugins,
  # Don't add OpenCode to the user's PATH.
  [switch]$NoModifyPath,
  # Also install the EU profile as the system configuration, which users can't override. Needs an Administrator
  # PowerShell. See compliance/README.md.
  [switch]$EuProfile
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:OPENCODE_SDD_REPO) { $env:OPENCODE_SDD_REPO } else { "bogdanenescu-sdd-lab/opencode" }
$InstallDir = Join-Path $HOME ".opencode\bin"
$Exe = Join-Path $InstallDir "opencode.exe"
$Plugins = @("skills", "skills-pack", "langfuse", "plan-mode", "monitor", "lsp", "local-discovery", "session-cost")
$Marker = "// added by install-sdd"
# The first line of the EU profile, so the installer knows a system config it wrote from one an admin wrote.
$ProfileMarker = "OpenCode EU profile (sdd)"
# OpenCode's system configuration folder, which loads last and outranks user and project settings.
# OPENCODE_SDD_SYSTEM_CONFIG_DIR writes it elsewhere, for testing; OpenCode itself still reads the real one.
$SystemConfigDir = if ($env:OPENCODE_SDD_SYSTEM_CONFIG_DIR) { $env:OPENCODE_SDD_SYSTEM_CONFIG_DIR } else { Join-Path $(if ($env:ProgramData) { $env:ProgramData } else { "C:\ProgramData" }) "opencode" }
$ConfigHome = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $HOME ".config" }
$ConfigDir = Join-Path $ConfigHome "opencode"
# OpenCode loads every folder in its global plugins folder; the installed plugins are the sdd-* ones.
$PluginsDir = Join-Path $ConfigDir "plugins"

# The global config file OpenCode reads, as `opencode plugin add` picks it.
function Get-ConfigFile {
  foreach ($name in @("opencode.json", "opencode.jsonc", ".opencode\opencode.json", ".opencode\opencode.jsonc")) {
    $candidate = Join-Path $ConfigDir $name
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
  }
  return Join-Path $ConfigDir "opencode.json"
}

# Keeps this build from updating itself, with a marker so uninstalling removes only this line.
function Disable-Updates {
  $file = Get-ConfigFile
  New-Item -ItemType Directory -Force -Path (Split-Path $file) | Out-Null
  if (-not (Test-Path -LiteralPath $file)) { Set-Content -LiteralPath $file -Value "{}" -Encoding utf8 }
  $text = Get-Content -LiteralPath $file -Raw
  if ($text.Contains($Marker)) { return }
  if ($text -match '"(update|autoupdate)"\s*:') {
    Write-Host "Leaving the update setting in $file as it is; set `"update`": `"disable`" to keep this build."
    return
  }
  # JSONC allows a trailing comma, so the line goes right after the opening brace, on a line of its own so the comment
  # doesn't swallow what followed the brace.
  $index = $text.IndexOf("{")
  if ($index -lt 0) { return }
  $text = $text.Insert($index + 1, "`n  `"update`": `"disable`", $Marker`n")
  [IO.File]::WriteAllText($file, $text)
}

# Large downloads can be cut off, so each is tried a few times before giving up.
function Get-File([string]$Url, [string]$OutFile) {
  for ($attempt = 1; $attempt -le 5; $attempt++) {
    try {
      Invoke-WebRequest -UseBasicParsing $Url -OutFile $OutFile
      return
    }
    catch {
      if ($attempt -eq 5) { throw "Could not download $Url (check the release tag and your connection): $($_.Exception.Message)" }
      Start-Sleep -Seconds (2 * $attempt)
    }
  }
}

# The checksum checksums.txt lists for a release file, or nothing when the release doesn't have it.
function Get-ListedChecksum([string]$ChecksumFile, [string]$Name) {
  Get-Content $ChecksumFile | Where-Object { $_ -match "\s\*?$([regex]::Escape($Name))$" } | ForEach-Object { ($_ -split "\s+")[0] } | Select-Object -First 1
}

# Removes this fork's plugins that earlier releases added from Git, by the exact text they were added with.
function Remove-GitPlugins([string]$Bin) {
  $file = Get-ConfigFile
  if (-not (Test-Path -LiteralPath $file)) { return }
  $pattern = '"(git\+https://github\.com/' + [regex]::Escape($Repo) + '\.git#[^"]*)"'
  foreach ($match in [regex]::Matches((Get-Content -LiteralPath $file -Raw), $pattern)) {
    & $Bin plugin remove $match.Groups[1].Value | Out-Null
    Write-Host "Removed plugin $($match.Groups[1].Value)"
  }
}

function Remove-SddPlugins {
  foreach ($plugin in $Plugins) {
    Remove-Item -Recurse -Force -LiteralPath (Join-Path $PluginsDir "sdd-$plugin") -ErrorAction SilentlyContinue
  }
}

function Install-Plugins([string]$Work, [string]$Base, [string]$Tag) {
  $expected = Get-ListedChecksum (Join-Path $Work "checksums.txt") "opencode-plugins.zip"
  if (-not $expected) {
    Write-Host "Release $Tag doesn't include the plugins; install sdd-v1.1.0 or later to get them."
    return
  }
  $archive = Join-Path $Work "plugins.zip"
  Get-File "$Base/opencode-plugins.zip" $archive
  if ($expected.ToLowerInvariant() -ne (Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant()) {
    throw "opencode-plugins.zip does not match its checksum."
  }
  $unpacked = Join-Path $Work "plugins"
  Expand-Archive -Force -Path $archive -DestinationPath $unpacked
  Remove-GitPlugins $Exe
  New-Item -ItemType Directory -Force -Path $PluginsDir | Out-Null
  # Replaced whole, so no file of an older version is left behind.
  Remove-SddPlugins
  # Older releases have fewer plugins.
  $added = @($Plugins | Where-Object { Test-Path -LiteralPath (Join-Path $unpacked "sdd-$_") })
  foreach ($plugin in $added) { Move-Item -LiteralPath (Join-Path $unpacked "sdd-$plugin") -Destination (Join-Path $PluginsDir "sdd-$plugin") }
  Write-Host "Added the plugins ($($added -join ', ')) in $PluginsDir"
}

function Install-EuProfile([string]$Work, [string]$Base, [string]$Tag) {
  $expected = Get-ListedChecksum (Join-Path $Work "checksums.txt") "opencode-eu-profile.jsonc"
  if (-not $expected) { throw "Release $Tag doesn't include the EU profile; install sdd-v1.6.0 or later." }
  $downloaded = Join-Path $Work "eu-profile.jsonc"
  Get-File "$Base/opencode-eu-profile.jsonc" $downloaded
  if ($expected.ToLowerInvariant() -ne (Get-FileHash -Algorithm SHA256 $downloaded).Hash.ToLowerInvariant()) {
    throw "opencode-eu-profile.jsonc does not match its checksum."
  }
  foreach ($name in @("opencode.json", "opencode.jsonc")) {
    $existing = Join-Path $SystemConfigDir $name
    if (-not (Test-Path -LiteralPath $existing -PathType Leaf)) { continue }
    if ((Get-Content -LiteralPath $existing -Raw).Contains($ProfileMarker)) {
      Write-Host "Keeping the EU profile in $existing, which may list the providers you approved."
      return
    }
    throw "$existing already holds your organisation's settings; merge compliance/eu-profile.jsonc into it by hand."
  }
  try {
    New-Item -ItemType Directory -Force -Path $SystemConfigDir | Out-Null
    Copy-Item -Force $downloaded (Join-Path $SystemConfigDir "opencode.jsonc")
  }
  catch [UnauthorizedAccessException] {
    throw "Writing in $SystemConfigDir needs administrator rights; run the installer from an Administrator PowerShell."
  }
  Write-Host "Installed the EU profile in $(Join-Path $SystemConfigDir 'opencode.jsonc'). Every provider is denied except local ones until you allow the ones your organisation approved there; see compliance/README.md."
}

function Add-ToPath {
  if ($NoModifyPath) { return }
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $parts = @($userPath -split ";" | Where-Object { $_ -ne "" })
  if ($parts -notcontains $InstallDir) {
    [Environment]::SetEnvironmentVariable("Path", (($parts + $InstallDir) -join ";"), "User")
    Write-Host "Added $InstallDir to your PATH. Open a new terminal to use it."
  }
  if (($env:Path -split ";") -notcontains $InstallDir) { $env:Path = "$env:Path;$InstallDir" }
}

function Remove-FromPath {
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not $userPath) { return }
  $parts = @($userPath -split ";" | Where-Object { $_ -ne "" -and $_ -ne $InstallDir })
  [Environment]::SetEnvironmentVariable("Path", ($parts -join ";"), "User")
}

function Install-OpenCode {
  # Windows on Arm runs the x64 build.
  if (-not [Environment]::Is64BitOperatingSystem) { throw "OpenCode needs 64-bit Windows." }
  $tag = $Version
  if (-not $tag) {
    $tag = (Invoke-RestMethod -UseBasicParsing "https://api.github.com/repos/$Repo/releases/latest").tag_name
    if (-not $tag) { throw "Could not find the latest release of $Repo." }
  }
  # OPENCODE_SDD_BASE_URL serves the files from elsewhere, such as a local copy for testing.
  $base = if ($env:OPENCODE_SDD_BASE_URL) { $env:OPENCODE_SDD_BASE_URL } else { "https://github.com/$Repo/releases/download/$tag" }
  $archive = "opencode-windows-x64.zip"
  $work = Join-Path ([IO.Path]::GetTempPath()) ("opencode-sdd-" + [Guid]::NewGuid())
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  try {
    Write-Host "Downloading OpenCode $tag for windows-x64..."
    Get-File "$base/$archive" (Join-Path $work $archive)
    Get-File "$base/checksums.txt" (Join-Path $work "checksums.txt")
    $expected = Get-ListedChecksum (Join-Path $work "checksums.txt") $archive
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $work $archive)).Hash.ToLowerInvariant()
    if (-not $expected -or $expected.ToLowerInvariant() -ne $actual) { throw "$archive does not match its checksum; nothing was installed." }

    Expand-Archive -Force -Path (Join-Path $work $archive) -DestinationPath $work
    # A running background server holds the old binary; stop it so the new one can replace it.
    if (Test-Path -LiteralPath $Exe) { & $Exe service stop *> $null }
    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    # The stopped server's process can hold opencode.exe for a moment after the stop returns.
    for ($attempt = 1; ; $attempt++) {
      try {
        Copy-Item -Force (Join-Path $work "opencode.exe") $Exe
        break
      }
      catch [IO.IOException] {
        if ($attempt -eq 10) { throw "Could not replace $Exe; close OpenCode and run the installer again." }
        Start-Sleep -Seconds 1
      }
    }
    Write-Host "Installed $(& $Exe --version) in $InstallDir"
    if (-not $NoPlugins) { Install-Plugins $work $base $tag }
    if ($EuProfile) { Install-EuProfile $work $base $tag }
  }
  finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
  }
  Disable-Updates
  Add-ToPath
  Write-Host "Done. Run: opencode"
}

function Uninstall-OpenCode {
  $bin = if (Test-Path -LiteralPath $Exe) { $Exe } else { (Get-Command opencode -ErrorAction SilentlyContinue).Source }
  $file = Get-ConfigFile
  # Stops the background server first, so it isn't holding the plugins' files while they are removed.
  if ($bin) {
    & $bin service stop *> $null
    Remove-GitPlugins $bin
  }
  Remove-SddPlugins
  if ((Test-Path -LiteralPath $PluginsDir) -and -not (Get-ChildItem -Force -LiteralPath $PluginsDir)) { Remove-Item -Force -LiteralPath $PluginsDir }
  if (Test-Path -LiteralPath $file) {
    $lines = Get-Content -LiteralPath $file | Where-Object { -not $_.Contains($Marker) }
    [IO.File]::WriteAllText($file, (($lines -join "`n") + "`n"))
  }
  # Stops the background server and removes the cache; sessions and settings stay.
  if ($bin) { & $bin uninstall --force }
  Remove-Item -Force -LiteralPath $Exe -ErrorAction SilentlyContinue
  Remove-FromPath
  Write-Host "OpenCode is uninstalled. Sessions and settings are kept in your OpenCode data and config folders."
  # The EU profile is the organisation's policy, so it is only ever removed by hand.
  foreach ($name in @("opencode.json", "opencode.jsonc")) {
    $existing = Join-Path $SystemConfigDir $name
    if ((Test-Path -LiteralPath $existing -PathType Leaf) -and (Get-Content -LiteralPath $existing -Raw).Contains($ProfileMarker)) {
      Write-Host "The EU profile in $existing is kept; delete it by hand if it is no longer needed."
    }
  }
}

if ($Uninstall -or $env:OPENCODE_SDD_UNINSTALL -eq "1") { Uninstall-OpenCode } else { Install-OpenCode }
