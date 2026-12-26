# Installs or uninstalls this fork's OpenCode (sdd-release) on Windows, with its plugins (skills,
# skills-pack, red-skills, langfuse, plan-mode, monitor, lsp, local-discovery, session-cost, eu-residency, audit-trail, data-protection, ai-oversight and project)
# and, on request, the project tool (the SDD build harness). macOS and Linux: install-sdd.sh.
#
#   irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1 | iex
#
# With options, run it as a script block:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Version sdd-v1.0.0
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Uninstall
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -EuProfile
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Project
#
# From a GitLab copy of the fork, with a token that can read it in OPENCODE_SDD_GITLAB_TOKEN (see README.md):
#   $h = @{ "PRIVATE-TOKEN" = $env:OPENCODE_SDD_GITLAB_TOKEN }
#   & ([scriptblock]::Create((irm -Headers $h "https://gitlab.example.com/api/v4/projects/sd%2Fopencode/repository/files/install-sdd.ps1/raw?ref=sdd-release"))) -GitLab https://gitlab.example.com
param(
  # A release such as sdd-v1.0.0; the latest when empty.
  [string]$Version = $env:OPENCODE_SDD_VERSION,
  # Remove OpenCode and its plugins, keeping sessions and settings.
  [switch]$Uninstall,
  # Install OpenCode without its plugins.
  [switch]$NoPlugins,
  # Don't add OpenCode to the user's PATH.
  [switch]$NoModifyPath,
  # Also install the EU profile as the system configuration, which users can't override, and the EU residency policy
  # beside it. Needs an Administrator PowerShell. See compliance/README.md.
  [switch]$EuProfile,
  # Also install the project tool, the command sdd-stack: plans and builds an application from requirements, task by
  # task. An installed one is updated by every later install, with or without this switch. -Harness is the old name.
  [Alias("Harness")]
  [switch]$Project,
  # Install from a GitLab server's copy of the fork instead of GitHub, such as https://gitlab.example.com. Reads a token
  # that can read the project from OPENCODE_SDD_GITLAB_TOKEN.
  [string]$GitLab = "",
  # The project on that GitLab server (until sdd-v1.7.0 this was -Project).
  [string]$GitLabProject = "sd/opencode"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:OPENCODE_SDD_REPO) { $env:OPENCODE_SDD_REPO } else { "bogdanenescu-sdd-lab/opencode" }
$InstallDir = Join-Path $HOME ".opencode\bin"
$Exe = Join-Path $InstallDir "opencode.exe"
# The project tool (the SDD build harness): the engine and its stacks, run by OpenCode's own Bun through the
# sdd-stack launcher. sdd-v1.7.0 installed it in .opencode\harness; a later install moves it here.
$ProjectDir = Join-Path $HOME ".opencode\project"
$OldProjectDir = Join-Path $HOME ".opencode\harness"
$ProjectLauncher = Join-Path $InstallDir "sdd-stack.cmd"
# Releases up to sdd-v1.13.0 named the command sdd-harness.
$OldProjectLauncher = Join-Path $InstallDir "sdd-harness.cmd"
$Plugins = @("skills", "skills-pack", "red-skills", "langfuse", "plan-mode", "monitor", "lsp", "local-discovery", "session-cost", "eu-residency", "audit-trail", "data-protection", "ai-oversight", "project")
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
      Invoke-WebRequest -UseBasicParsing $Url -OutFile $OutFile -Headers (Get-TokenHeaders)
      return
    }
    catch {
      if ($attempt -eq 5) { throw "Could not download $Url (check the release tag and your connection): $($_.Exception.Message)" }
      Start-Sleep -Seconds (2 * $attempt)
    }
  }
}

# The GitLab token as a request header when installing from GitLab. It stays in this process, so it never shows in the
# process list or the shell's history.
function Get-TokenHeaders {
  if (-not $GitLab) { return @{} }
  return @{ "PRIVATE-TOKEN" = $env:OPENCODE_SDD_GITLAB_TOKEN }
}

# The GitLab project's API address, with its path encoded as GitLab expects.
function Get-GitLabProjectApi {
  return "$($GitLab.TrimEnd('/'))/api/v4/projects/$([Uri]::EscapeDataString($GitLabProject))"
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

# The project tool replaces an earlier one whole; the launcher runs its engine with OpenCode's Bun (the engine clears
# BUN_BE_BUN again before it starts `opencode run` for an attempt).
function Install-ProjectTool([string]$Work, [string]$Base, [string]$Tag) {
  $expected = Get-ListedChecksum (Join-Path $Work "checksums.txt") "opencode-harness.zip"
  if (-not $expected) {
    Write-Host "Release $Tag doesn't include the project tool; install sdd-v1.7.0 or later to get it."
    return
  }
  $archive = Join-Path $Work "harness.zip"
  Get-File "$Base/opencode-harness.zip" $archive
  if ($expected.ToLowerInvariant() -ne (Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant()) {
    throw "opencode-harness.zip does not match its checksum."
  }
  foreach ($dir in @($ProjectDir, $OldProjectDir)) { Remove-Item -Recurse -Force -LiteralPath $dir -ErrorAction SilentlyContinue }
  Expand-Archive -Force -Path $archive -DestinationPath $ProjectDir
  $cli = Join-Path $ProjectDir "sdd-stack\src\cli.ts"
  if (-not (Test-Path -LiteralPath $cli)) {
    throw "Release $Tag has the project tool under its old name; install it with that release's own install-sdd.ps1."
  }
  Remove-Item -Force -LiteralPath $OldProjectLauncher -ErrorAction SilentlyContinue
  $launcher = "@echo off`r`nrem The project tool (added by install-sdd), run by OpenCode's own Bun.`r`nsetlocal`r`nset BUN_BE_BUN=1`r`n`"$Exe`" `"$cli`" %*`r`n"
  [IO.File]::WriteAllText($ProjectLauncher, $launcher)
  $stacks = @(Get-ChildItem -Directory -LiteralPath $ProjectDir -Filter "sdd-stack-*").Count
  Write-Host "Installed the project tool ($stacks stacks) in $ProjectDir; run: sdd-stack"
}

# Downloads a release file into the work folder and checks it against checksums.txt.
function Get-CheckedFile([string]$Work, [string]$Base, [string]$Tag, [string]$Name) {
  $expected = Get-ListedChecksum (Join-Path $Work "checksums.txt") $Name
  if (-not $expected) { throw "Release $Tag doesn't include the EU profile; install sdd-v1.6.0 or later." }
  $file = Join-Path $Work $Name
  Get-File "$Base/$Name" $file
  if ($expected.ToLowerInvariant() -ne (Get-FileHash -Algorithm SHA256 $file).Hash.ToLowerInvariant()) {
    throw "$Name does not match its checksum."
  }
  return $file
}

function Install-EuProfile([string]$Work, [string]$Base, [string]$Tag) {
  $profileFile = Get-CheckedFile $Work $Base $Tag "opencode-eu-profile.jsonc"
  $policyFile = Get-CheckedFile $Work $Base $Tag "opencode-eu-residency.jsonc"
  # Older releases have no audit trail settings; they install without them.
  $auditFile = if (Get-ListedChecksum (Join-Path $Work "checksums.txt") "opencode-audit-trail.jsonc") { Get-CheckedFile $Work $Base $Tag "opencode-audit-trail.jsonc" }
  $protectionFile = if (Get-ListedChecksum (Join-Path $Work "checksums.txt") "opencode-data-protection.jsonc") { Get-CheckedFile $Work $Base $Tag "opencode-data-protection.jsonc" }
  $oversightFile = if (Get-ListedChecksum (Join-Path $Work "checksums.txt") "opencode-ai-oversight.jsonc") { Get-CheckedFile $Work $Base $Tag "opencode-ai-oversight.jsonc" }
  try {
    Install-ProfileFile $profileFile
    Install-KeptFile $policyFile "eu-residency.jsonc" "EU residency policy"
    if ($auditFile) { Install-KeptFile $auditFile "audit-trail.jsonc" "audit trail settings" }
    if ($protectionFile) { Install-KeptFile $protectionFile "data-protection.jsonc" "data protection settings" }
    if ($oversightFile) { Install-KeptFile $oversightFile "ai-oversight.jsonc" "AI oversight settings" }
  }
  catch [UnauthorizedAccessException] {
    throw "Writing in $SystemConfigDir needs administrator rights; run the installer from an Administrator PowerShell."
  }
  Write-Host "Every provider is denied except local ones until you allow the ones your organisation approved in both files; see compliance/README.md."
}

# The EU profile as the system configuration. One it installed before is kept, since it may list the providers an
# admin approved since; a system configuration it didn't write stops the installer.
function Install-ProfileFile([string]$Source) {
  foreach ($name in @("opencode.json", "opencode.jsonc")) {
    $existing = Join-Path $SystemConfigDir $name
    if (-not (Test-Path -LiteralPath $existing -PathType Leaf)) { continue }
    if ((Get-Content -LiteralPath $existing -Raw).Contains($ProfileMarker)) {
      Write-Host "Keeping the EU profile in $existing."
      return
    }
    throw "$existing already holds your organisation's settings; merge compliance/eu-profile.jsonc into it by hand."
  }
  New-Item -ItemType Directory -Force -Path $SystemConfigDir | Out-Null
  Copy-Item -Force $Source (Join-Path $SystemConfigDir "opencode.jsonc")
  Write-Host "Installed the EU profile in $(Join-Path $SystemConfigDir 'opencode.jsonc')."
}

# A plugin's settings beside the system configuration. An existing file is the organisation's, whoever wrote it, so it
# is kept.
function Install-KeptFile([string]$Source, [string]$Name, [string]$Label) {
  $target = Join-Path $SystemConfigDir $Name
  if (Test-Path -LiteralPath $target -PathType Leaf) {
    Write-Host "Keeping the $Label in $target."
    return
  }
  New-Item -ItemType Directory -Force -Path $SystemConfigDir | Out-Null
  Copy-Item -Force $Source $target
  Write-Host "Installed the $Label in $target."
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
  if ($GitLab) {
    if (-not $env:OPENCODE_SDD_GITLAB_TOKEN) { throw "Set OPENCODE_SDD_GITLAB_TOKEN to a token that can read $GitLabProject on $GitLab." }
    if (-not $GitLab.StartsWith("https://")) {
      Write-Host "Warning: $GitLab is not HTTPS, so the token and the downloads cross the network unencrypted."
    }
    $latest = "$(Get-GitLabProjectApi)/releases/permalink/latest"
    $source = "$GitLabProject on $GitLab"
  }
  else {
    $latest = "https://api.github.com/repos/$Repo/releases/latest"
    $source = $Repo
  }
  $tag = $Version
  if (-not $tag) {
    $tag = (Invoke-RestMethod -UseBasicParsing $latest -Headers (Get-TokenHeaders)).tag_name
    if (-not $tag) { throw "Could not find the latest release of $source." }
  }
  # GitLab keeps a release's files in the project's generic package registry, under the release's tag.
  $base = if ($GitLab) { "$(Get-GitLabProjectApi)/packages/generic/opencode/$tag" } else { "https://github.com/$Repo/releases/download/$tag" }
  # OPENCODE_SDD_BASE_URL serves the files from elsewhere, such as a local copy for testing.
  if ($env:OPENCODE_SDD_BASE_URL) { $base = $env:OPENCODE_SDD_BASE_URL }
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
    if ($Project -or (Test-Path -LiteralPath $ProjectDir) -or (Test-Path -LiteralPath $OldProjectDir)) { Install-ProjectTool $work $base $tag }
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
  Remove-Item -Force -LiteralPath $ProjectLauncher, $OldProjectLauncher -ErrorAction SilentlyContinue
  foreach ($dir in @($ProjectDir, $OldProjectDir)) { Remove-Item -Recurse -Force -LiteralPath $dir -ErrorAction SilentlyContinue }
  Remove-FromPath
  Write-Host "OpenCode is uninstalled. Sessions and settings are kept in your OpenCode data and config folders."
  # The EU profile and residency policy are the organisation's, so they are only ever removed by hand.
  foreach ($name in @("opencode.json", "opencode.jsonc")) {
    $existing = Join-Path $SystemConfigDir $name
    if ((Test-Path -LiteralPath $existing -PathType Leaf) -and (Get-Content -LiteralPath $existing -Raw).Contains($ProfileMarker)) {
      Write-Host "The EU profile in $existing is kept; delete it by hand if it is no longer needed."
    }
  }
  foreach ($name in @("eu-residency.jsonc", "audit-trail.jsonc", "data-protection.jsonc", "ai-oversight.jsonc")) {
    $kept = Join-Path $SystemConfigDir $name
    if (Test-Path -LiteralPath $kept -PathType Leaf) {
      Write-Host "$kept is kept; delete it by hand if it is no longer needed."
    }
  }
}

if ($Uninstall -or $env:OPENCODE_SDD_UNINSTALL -eq "1") { Uninstall-OpenCode } else { Install-OpenCode }
