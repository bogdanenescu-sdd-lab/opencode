# Installs or uninstalls this fork's OpenCode (sdd-release) on Windows, with its skills, skills-pack and langfuse
# plugins. macOS and Linux: install-sdd.sh.
#
#   irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1 | iex
#
# With options, run it as a script block:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Version sdd-v1.0.0
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Uninstall
param(
  # A release such as sdd-v1.0.0; the latest when empty.
  [string]$Version = $env:OPENCODE_SDD_VERSION,
  # Remove OpenCode and its plugins, keeping sessions and settings.
  [switch]$Uninstall,
  # Install OpenCode without the skills, skills-pack and langfuse plugins.
  [switch]$NoPlugins,
  # Don't add OpenCode to the user's PATH.
  [switch]$NoModifyPath
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:OPENCODE_SDD_REPO) { $env:OPENCODE_SDD_REPO } else { "bogdanenescu-sdd-lab/opencode" }
$InstallDir = Join-Path $HOME ".opencode\bin"
$Exe = Join-Path $InstallDir "opencode.exe"
$Plugins = @("skills", "skills-pack", "langfuse")
$Marker = "// added by install-sdd"
$ConfigHome = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $HOME ".config" }
$ConfigDir = Join-Path $ConfigHome "opencode"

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
  # JSONC allows a trailing comma, so the line goes right after the opening brace.
  $index = $text.IndexOf("{")
  if ($index -lt 0) { return }
  $text = $text.Insert($index + 1, "`n  `"update`": `"disable`", $Marker")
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
    $expected = (Get-Content (Join-Path $work "checksums.txt") | Where-Object { $_ -match "\s\*?$([regex]::Escape($archive))$" } | ForEach-Object { ($_ -split "\s+")[0] }) | Select-Object -First 1
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $work $archive)).Hash.ToLowerInvariant()
    if (-not $expected -or $expected.ToLowerInvariant() -ne $actual) { throw "$archive does not match its checksum; nothing was installed." }

    Expand-Archive -Force -Path (Join-Path $work $archive) -DestinationPath $work
    # A running background server holds the old binary; stop it so the new one can replace it.
    if (Test-Path -LiteralPath $Exe) { & $Exe service stop *> $null }
    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    Copy-Item -Force (Join-Path $work "opencode.exe") $Exe
  }
  finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
  }
  Write-Host "Installed $(& $Exe --version) in $InstallDir"

  if (-not $NoPlugins) {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
      Write-Host "git is not installed, so the plugins were not added. Install git and run this again to add them."
    }
    else {
      foreach ($plugin in $Plugins) {
        Write-Host "Adding the $plugin plugin..."
        & $Exe plugin add "git+https://github.com/$Repo.git#$tag::path:packages/plugins/$plugin"
        if ($LASTEXITCODE -ne 0) { Write-Host "Could not add the $plugin plugin; OpenCode works without it." }
      }
    }
  }
  Disable-Updates
  Add-ToPath
  Write-Host "Done. Run: opencode"
}

function Uninstall-OpenCode {
  $bin = if (Test-Path -LiteralPath $Exe) { $Exe } else { (Get-Command opencode -ErrorAction SilentlyContinue).Source }
  $file = Get-ConfigFile
  if ($bin -and (Test-Path -LiteralPath $file)) {
    # Only this fork's plugin entries, by the exact text they were added with.
    $pattern = '"(git\+https://github\.com/' + [regex]::Escape($Repo) + '\.git#[^"]*)"'
    foreach ($match in [regex]::Matches((Get-Content -LiteralPath $file -Raw), $pattern)) {
      & $bin plugin remove $match.Groups[1].Value | Out-Null
      Write-Host "Removed plugin $($match.Groups[1].Value)"
    }
  }
  if (Test-Path -LiteralPath $file) {
    $lines = Get-Content -LiteralPath $file | Where-Object { -not $_.Contains($Marker) }
    [IO.File]::WriteAllText($file, (($lines -join "`n") + "`n"))
  }
  # Stops the background server and removes the cache; sessions and settings stay.
  if ($bin) { & $bin uninstall --force }
  Remove-Item -Force -LiteralPath $Exe -ErrorAction SilentlyContinue
  Remove-FromPath
  Write-Host "OpenCode is uninstalled. Sessions and settings are kept in your OpenCode data and config folders."
}

if ($Uninstall -or $env:OPENCODE_SDD_UNINSTALL -eq "1") { Uninstall-OpenCode } else { Install-OpenCode }
