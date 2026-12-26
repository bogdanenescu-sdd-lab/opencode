#!/usr/bin/env bash
# Installs or uninstalls this fork's OpenCode (sdd-release) on macOS and Linux, with its plugins (skills,
# skills-pack, red-skills, langfuse, plan-mode, monitor, lsp, local-discovery, session-cost, eu-residency, audit-trail, data-protection, ai-oversight and project)
# and, on request, the project tool (the SDD build harness). Windows: install-sdd.ps1.
#
#   curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash
#   curl -fsSL .../install-sdd.sh | bash -s -- --version sdd-v1.0.0
#   curl -fsSL .../install-sdd.sh | bash -s -- --uninstall
#   curl -fsSL .../install-sdd.sh | bash -s -- --eu-profile
#   curl -fsSL .../install-sdd.sh | bash -s -- --project      # also the project tool (`sdd-stack`)
#
# From a GitLab copy of the fork, with a token that can read it in OPENCODE_SDD_GITLAB_TOKEN (see README.md):
#   curl -fsSL -H "PRIVATE-TOKEN: $OPENCODE_SDD_GITLAB_TOKEN" \
#     "https://gitlab.example.com/api/v4/projects/sd%2Fopencode/repository/files/install-sdd.sh/raw?ref=sdd-release" \
#     | bash -s -- --gitlab https://gitlab.example.com
set -euo pipefail

REPO="${OPENCODE_SDD_REPO:-bogdanenescu-sdd-lab/opencode}"
INSTALL_DIR="$HOME/.opencode/bin"
# The project tool (the SDD build harness): the engine and its stacks, run by OpenCode's own Bun through the
# sdd-stack launcher. sdd-v1.7.0 installed it in ~/.opencode/harness; a later install moves it here.
PROJECT_DIR="$HOME/.opencode/project"
OLD_PROJECT_DIR="$HOME/.opencode/harness"
PLUGINS="skills skills-pack red-skills langfuse plan-mode monitor lsp local-discovery session-cost eu-residency audit-trail data-protection ai-oversight project"
MARKER="// added by install-sdd"
# The first line of the EU profile, so the installer knows a system config it wrote from one an admin wrote.
PROFILE_MARKER="OpenCode EU profile (sdd)"

usage() {
  cat <<EOF
OpenCode (sdd-release) installer

Usage: install-sdd.sh [options]

  -v, --version <tag>   Install this release, such as sdd-v1.0.0 (default: the latest)
      --gitlab <url>    Install from a GitLab server's copy of the fork instead of GitHub; reads a token that can
                        read the project from OPENCODE_SDD_GITLAB_TOKEN
      --gitlab-project <path>
                        The project on that GitLab server (default: sd/opencode)
      --uninstall       Remove OpenCode and its plugins, keeping sessions and settings
      --no-plugins      Install OpenCode without its plugins
      --no-modify-path  Don't add OpenCode to PATH in the shell's config file
      --project         Also install the project tool, the command sdd-stack: plans and builds an application
                        from requirements, task by task (an installed one is updated by every later install,
                        with or without this option; --harness is the old name)
      --eu-profile      Also install the EU profile as the system configuration, which users can't override,
                        and the EU residency policy, audit trail and data protection settings beside it
                        (asks for an administrator password); see compliance/README.md
  -h, --help            Show this help
EOF
}

say() { printf '%s\n' "$*"; }
fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

version=""
uninstall=false
plugins=true
modify_path=true
eu_profile=false
project_tool=false
gitlab=""
project="sd/opencode"
while [ $# -gt 0 ]; do
  case "$1" in
    -v | --version)
      [ $# -ge 2 ] || fail "--version needs a tag, such as sdd-v1.0.0"
      version="$2"
      shift 2
      ;;
    --gitlab)
      [ $# -ge 2 ] || fail "--gitlab needs the server's address, such as https://gitlab.example.com"
      gitlab="${2%/}"
      shift 2
      ;;
    --gitlab-project)
      [ $# -ge 2 ] || fail "--gitlab-project needs the project's path, such as sd/opencode"
      project="$2"
      shift 2
      ;;
    --project)
      # Until sdd-v1.7.0, --project <path> named the GitLab project; with a path after it, it still does.
      if [ $# -ge 2 ] && [ -n "$2" ] && [ "${2#-}" = "$2" ]; then
        say "Note: --project <path> is now --gitlab-project <path>; --project alone installs the project tool."
        project="$2"
        shift 2
      else
        project_tool=true
        shift
      fi
      ;;
    --uninstall) uninstall=true && shift ;;
    --no-plugins) plugins=false && shift ;;
    --no-modify-path) modify_path=false && shift ;;
    --eu-profile) eu_profile=true && shift ;;
    --harness) project_tool=true && shift ;;
    -h | --help) usage && exit 0 ;;
    *) fail "unknown option $1 (see --help)" ;;
  esac
done

config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
# OpenCode loads every folder in its global plugins folder; the installed plugins are the sdd-* ones.
plugins_dir="$config_dir/plugins"

# The global config file OpenCode reads, as `opencode plugin add` picks it.
config_file() {
  for name in opencode.json opencode.jsonc .opencode/opencode.json .opencode/opencode.jsonc; do
    [ -f "$config_dir/$name" ] && printf '%s' "$config_dir/$name" && return
  done
  printf '%s' "$config_dir/opencode.json"
}

# Keeps this build from updating itself, with a marker so uninstalling removes only this line.
disable_updates() {
  local file
  file=$(config_file)
  mkdir -p "$(dirname "$file")"
  [ -f "$file" ] || printf '{}\n' >"$file"
  grep -Fq "$MARKER" "$file" && return
  if grep -Eq '"(update|autoupdate)"[[:space:]]*:' "$file"; then
    say "Leaving the update setting in $file as it is; set \"update\": \"disable\" to keep this build."
    return
  fi
  local entry="  \"update\": \"disable\", $MARKER"
  # JSONC allows a trailing comma, so the line goes right after the opening brace, on a line of its own so the comment
  # doesn't swallow what followed the brace.
  awk -v entry="$entry" '!done && /\{/ { sub(/\{/, "{\n" entry "\n"); done = 1 } { print }' "$file" >"$file.tmp" && mv "$file.tmp" "$file"
}

# OpenCode's system configuration folder, which loads last and outranks user and project settings.
# OPENCODE_SDD_SYSTEM_CONFIG_DIR writes it elsewhere, for testing; OpenCode itself still reads the real one.
system_config_dir() {
  if [ -n "${OPENCODE_SDD_SYSTEM_CONFIG_DIR:-}" ]; then
    printf '%s' "$OPENCODE_SDD_SYSTEM_CONFIG_DIR"
    return
  fi
  case "$(uname -s)" in
    Darwin) printf '%s' "/Library/Application Support/opencode" ;;
    *) printf '%s' "/etc/opencode" ;;
  esac
}

# Runs a command that writes in a system folder, with sudo only when that folder isn't writable as this user.
as_admin() {
  local dir="$1"
  shift
  local probe="$dir"
  while [ ! -e "$probe" ]; do probe=$(dirname "$probe"); done
  if [ -w "$probe" ]; then
    "$@"
    return
  fi
  command -v sudo >/dev/null 2>&1 || fail "writing in $dir needs administrator rights; run the installer as root"
  say "Writing in $dir needs administrator rights."
  sudo "$@"
}

# Downloads a release file into the work folder and checks it against checksums.txt.
download_checked() {
  local work="$1" base="$2" tag="$3" name="$4" expected
  expected=$(listed_checksum "$work/checksums.txt" "$name")
  [ -n "$expected" ] || fail "release $tag doesn't include the EU profile; install sdd-v1.6.0 or later"
  download "$base/$name" "$work/$name" || fail "could not download $name from release $tag"
  [ "$expected" = "$(sha256 "$work/$name")" ] || fail "$name does not match its checksum"
}

install_eu_profile() {
  local work="$1" base="$2" tag="$3" dir
  download_checked "$work" "$base" "$tag" opencode-eu-profile.jsonc
  download_checked "$work" "$base" "$tag" opencode-eu-residency.jsonc
  dir=$(system_config_dir)
  install_profile "$work" "$dir"
  install_kept_file "$work/opencode-eu-residency.jsonc" "$dir" eu-residency.jsonc "EU residency policy"
  # Older releases have no audit trail settings; they install without them.
  if [ -n "$(listed_checksum "$work/checksums.txt" opencode-audit-trail.jsonc)" ]; then
    download_checked "$work" "$base" "$tag" opencode-audit-trail.jsonc
    install_kept_file "$work/opencode-audit-trail.jsonc" "$dir" audit-trail.jsonc "audit trail settings"
  fi
  if [ -n "$(listed_checksum "$work/checksums.txt" opencode-data-protection.jsonc)" ]; then
    download_checked "$work" "$base" "$tag" opencode-data-protection.jsonc
    install_kept_file "$work/opencode-data-protection.jsonc" "$dir" data-protection.jsonc "data protection settings"
  fi
  if [ -n "$(listed_checksum "$work/checksums.txt" opencode-ai-oversight.jsonc)" ]; then
    download_checked "$work" "$base" "$tag" opencode-ai-oversight.jsonc
    install_kept_file "$work/opencode-ai-oversight.jsonc" "$dir" ai-oversight.jsonc "AI oversight settings"
  fi
  say "Every provider is denied except local ones until you allow the ones your organisation approved in both files;"
  say "see compliance/README.md."
}

# The EU profile as the system configuration. One it installed before is kept, since it may list the providers an
# admin approved since; a system configuration it didn't write stops the installer.
install_profile() {
  local work="$1" dir="$2" name target
  for name in opencode.json opencode.jsonc; do
    target="$dir/$name"
    [ -f "$target" ] || continue
    if grep -Fq "$PROFILE_MARKER" "$target"; then
      say "Keeping the EU profile in $target."
      return 0
    fi
    fail "$target already holds your organisation's settings; merge compliance/eu-profile.jsonc into it by hand"
  done
  target="$dir/opencode.jsonc"
  as_admin "$dir" mkdir -p "$dir"
  as_admin "$dir" cp "$work/opencode-eu-profile.jsonc" "$target"
  as_admin "$dir" chmod 644 "$target"
  say "Installed the EU profile in $target."
}

# A plugin's settings beside the system configuration. An existing file is the organisation's, whoever wrote it, so it
# is kept.
install_kept_file() {
  local source="$1" dir="$2" target="$2/$3" label="$4"
  if [ -f "$target" ]; then
    say "Keeping the $label in $target."
    return 0
  fi
  as_admin "$dir" mkdir -p "$dir"
  as_admin "$dir" cp "$source" "$target"
  as_admin "$dir" chmod 644 "$target"
  say "Installed the $label in $target."
}

platform() {
  local os arch
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "unsupported system $(uname -s); on Windows use install-sdd.ps1" ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) fail "unsupported processor $(uname -m)" ;;
  esac
  # An Intel shell under Rosetta still gets the Apple silicon build.
  if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
    arch=arm64
  fi
  printf '%s-%s' "$os" "$arch"
}

download() {
  with_token curl -fL --retry 5 --retry-delay 2 --retry-all-errors --connect-timeout 20 -C - --progress-bar "$1" -o "$2"
}

# Runs curl with the GitLab token, when installing from GitLab. The token goes in through standard input, so it never
# shows in the process list or the shell's history.
with_token() {
  if [ -z "$gitlab" ]; then
    "$@"
    return
  fi
  printf 'header = "PRIVATE-TOKEN: %s"\n' "$OPENCODE_SDD_GITLAB_TOKEN" | "$@" -K -
}

# The GitLab project's API address, with its path encoded as GitLab expects.
gitlab_project_api() {
  printf '%s/api/v4/projects/%s' "$gitlab" "$(printf '%s' "$project" | sed 's|/|%2F|g')"
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

# The checksum checksums.txt lists for a release file, or nothing when the release doesn't have it.
listed_checksum() {
  awk -v name="$2" '$2 == name || $2 == "*" name { print $1 }' "$1"
}

# Removes this fork's plugins that earlier releases added from Git, by the exact text they were added with.
remove_git_plugins() {
  local bin="$1" file
  file=$(config_file)
  [ -f "$file" ] || return 0
  { grep -o "\"git+https://github.com/$REPO\.git#[^\"]*\"" "$file" || true; } | tr -d '"' | while read -r spec; do
    "$bin" plugin remove "$spec" >/dev/null && say "Removed plugin $spec"
  done
}

install_plugins() {
  local work="$1" base="$2" tag="$3" expected
  expected=$(listed_checksum "$work/checksums.txt" opencode-plugins.tar.gz)
  if [ -z "$expected" ]; then
    say "Release $tag doesn't include the plugins; install sdd-v1.1.0 or later to get them."
    return 0
  fi
  download "$base/opencode-plugins.tar.gz" "$work/plugins.tar.gz" || fail "could not download the plugins from release $tag"
  [ "$expected" = "$(sha256 "$work/plugins.tar.gz")" ] || fail "opencode-plugins.tar.gz does not match its checksum"
  mkdir -p "$work/plugins" && tar -xzf "$work/plugins.tar.gz" -C "$work/plugins"
  remove_git_plugins "$INSTALL_DIR/opencode"
  mkdir -p "$plugins_dir"
  local added=""
  for plugin in $PLUGINS; do
    # Replaced whole, so no file of an older version is left behind.
    rm -rf "${plugins_dir:?}/sdd-$plugin"
    # Older releases have fewer plugins.
    [ -d "$work/plugins/sdd-$plugin" ] || continue
    mv "$work/plugins/sdd-$plugin" "$plugins_dir/sdd-$plugin"
    added="$added $plugin"
  done
  say "Added the plugins:$added, in $plugins_dir"
}

# The project tool replaces an earlier one whole; the launcher runs its engine with OpenCode's Bun (the engine clears
# BUN_BE_BUN again before it starts `opencode run` for an attempt).
install_project_tool() {
  local work="$1" base="$2" tag="$3" expected
  expected=$(listed_checksum "$work/checksums.txt" opencode-harness.tar.gz)
  if [ -z "$expected" ]; then
    say "Release $tag doesn't include the project tool; install sdd-v1.7.0 or later to get it."
    return 0
  fi
  download "$base/opencode-harness.tar.gz" "$work/harness.tar.gz" || fail "could not download the project tool from release $tag"
  [ "$expected" = "$(sha256 "$work/harness.tar.gz")" ] || fail "opencode-harness.tar.gz does not match its checksum"
  mkdir -p "$work/harness" && tar -xzf "$work/harness.tar.gz" -C "$work/harness"
  rm -rf "${PROJECT_DIR:?}" "${OLD_PROJECT_DIR:?}"
  mkdir -p "$(dirname "$PROJECT_DIR")"
  mv "$work/harness" "$PROJECT_DIR"
  # Releases up to sdd-v1.13.0 named the engine and the command differently; their own install-sdd.sh installs them.
  [ -f "$PROJECT_DIR/sdd-stack/src/cli.ts" ] ||
    fail "release $tag has the project tool under its old name; install it with that release's own install-sdd.sh"
  rm -f "$INSTALL_DIR/sdd-harness"
  cat >"$INSTALL_DIR/sdd-stack" <<LAUNCHER
#!/bin/sh
# The project tool (added by install-sdd), run by OpenCode's own Bun.
BUN_BE_BUN=1 exec "$INSTALL_DIR/opencode" "$PROJECT_DIR/sdd-stack/src/cli.ts" "\$@"
LAUNCHER
  chmod 755 "$INSTALL_DIR/sdd-stack"
  say "Installed the project tool ($(ls "$PROJECT_DIR" | grep -c '^sdd-stack-') stacks) in $PROJECT_DIR; run: sdd-stack"
}

add_to_path() {
  [ "$modify_path" = true ] || return 0
  case ":$PATH:" in *":$INSTALL_DIR:"*) return 0 ;; esac
  local shell_name rc line
  shell_name=$(basename "${SHELL:-bash}")
  case "$shell_name" in
    zsh) rc="${ZDOTDIR:-$HOME}/.zshrc" line="export PATH=$INSTALL_DIR:\$PATH" ;;
    fish) rc="$HOME/.config/fish/config.fish" line="fish_add_path $INSTALL_DIR" ;;
    bash) rc="$HOME/.bashrc" line="export PATH=$INSTALL_DIR:\$PATH" ;;
    *) rc="$HOME/.profile" line="export PATH=$INSTALL_DIR:\$PATH" ;;
  esac
  mkdir -p "$(dirname "$rc")" && touch "$rc"
  grep -Fxq "$line" "$rc" && return 0
  # The same form OpenCode's own installer writes, so `opencode uninstall` removes it.
  printf '\n# opencode\n%s\n' "$line" >>"$rc"
  say "Added $INSTALL_DIR to PATH in $rc. Open a new terminal, or run: exec \$SHELL"
}

install_opencode() {
  command -v curl >/dev/null 2>&1 || fail "curl is needed"
  command -v tar >/dev/null 2>&1 || fail "tar is needed"
  local target tag base work archive expected actual latest source
  target=$(platform)
  if [ -n "$gitlab" ]; then
    [ -n "${OPENCODE_SDD_GITLAB_TOKEN:-}" ] || fail "set OPENCODE_SDD_GITLAB_TOKEN to a token that can read $project on $gitlab"
    case "$gitlab" in
      https://*) ;;
      *) say "Warning: $gitlab is not HTTPS, so the token and the downloads cross the network unencrypted." ;;
    esac
    latest="$(gitlab_project_api)/releases/permalink/latest"
    source="$project on $gitlab"
  else
    latest="https://api.github.com/repos/$REPO/releases/latest"
    source="$REPO"
  fi
  if [ -n "$version" ]; then
    tag="$version"
  else
    tag=$(with_token curl -fsSL "$latest" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1) ||
      fail "could not read the latest release of $source (check the address, and that the token can read the project)"
    [ -n "$tag" ] || fail "could not find the latest release of $source"
  fi
  # GitLab keeps a release's files in the project's generic package registry, under the release's tag.
  if [ -n "$gitlab" ]; then
    base="$(gitlab_project_api)/packages/generic/opencode/$tag"
  else
    base="https://github.com/$REPO/releases/download/$tag"
  fi
  # OPENCODE_SDD_BASE_URL serves the files from elsewhere, such as a local copy for testing.
  base="${OPENCODE_SDD_BASE_URL:-$base}"
  archive="opencode-$target.tar.gz"
  work=$(mktemp -d)
  # Expanded now: the trap runs after this function's locals are gone.
  # shellcheck disable=SC2064
  trap "rm -rf '$work'" EXIT

  say "Downloading OpenCode $tag for $target..."
  # Large downloads can be cut off; curl retries them, resuming where it stopped.
  download "$base/$archive" "$work/$archive" || fail "could not download $archive from release $tag (check the tag and your connection)"
  download "$base/checksums.txt" "$work/checksums.txt" || fail "could not download checksums.txt from release $tag"
  expected=$(listed_checksum "$work/checksums.txt" "$archive")
  actual=$(sha256 "$work/$archive")
  [ -n "$expected" ] && [ "$expected" = "$actual" ] || fail "$archive does not match its checksum; nothing was installed"

  tar -xzf "$work/$archive" -C "$work"
  # A running background server holds the old binary; stop it so the new one is used.
  [ -x "$INSTALL_DIR/opencode" ] && "$INSTALL_DIR/opencode" service stop >/dev/null 2>&1 || true
  mkdir -p "$INSTALL_DIR"
  mv -f "$work/opencode" "$INSTALL_DIR/opencode"
  chmod 755 "$INSTALL_DIR/opencode"
  say "Installed $("$INSTALL_DIR/opencode" --version 2>/dev/null || echo opencode) in $INSTALL_DIR"

  if [ "$plugins" = true ]; then install_plugins "$work" "$base" "$tag"; fi
  if [ "$eu_profile" = true ]; then install_eu_profile "$work" "$base" "$tag"; fi
  if [ "$project_tool" = true ] || [ -d "$PROJECT_DIR" ] || [ -d "$OLD_PROJECT_DIR" ]; then install_project_tool "$work" "$base" "$tag"; fi
  disable_updates
  add_to_path
  say "Done. Run: opencode"
}

uninstall_opencode() {
  local bin="$INSTALL_DIR/opencode" file
  [ -x "$bin" ] || bin=$(command -v opencode || true)
  file=$(config_file)
  # Stops the background server first, so it isn't using the plugins while they are removed.
  if [ -n "$bin" ]; then "$bin" service stop >/dev/null 2>&1 || true; fi
  if [ -n "$bin" ]; then remove_git_plugins "$bin"; fi
  for plugin in $PLUGINS; do rm -rf "${plugins_dir:?}/sdd-$plugin"; done
  rmdir "$plugins_dir" 2>/dev/null || true
  if [ -f "$file" ]; then
    { grep -Fv "$MARKER" "$file" || true; } >"$file.tmp" && mv "$file.tmp" "$file"
  fi
  # Stops the background server, removes the cache and the PATH line; sessions and settings stay.
  if [ -n "$bin" ]; then "$bin" uninstall --force || true; fi
  rm -f "$INSTALL_DIR/opencode" "$INSTALL_DIR/sdd-stack" "$INSTALL_DIR/sdd-harness"
  rm -rf "${PROJECT_DIR:?}" "${OLD_PROJECT_DIR:?}"
  rmdir "$INSTALL_DIR" 2>/dev/null || true
  say "OpenCode is uninstalled. Sessions and settings are kept in ${XDG_DATA_HOME:-$HOME/.local/share}/opencode and $config_dir."
  # The EU profile and residency policy are the organisation's, so they are only ever removed by hand.
  for name in opencode.json opencode.jsonc; do
    if grep -Fqs "$PROFILE_MARKER" "$(system_config_dir)/$name"; then
      say "The EU profile in $(system_config_dir)/$name is kept; delete it by hand if it is no longer needed."
    fi
  done
  for name in eu-residency.jsonc audit-trail.jsonc data-protection.jsonc ai-oversight.jsonc; do
    if [ -f "$(system_config_dir)/$name" ]; then
      say "$(system_config_dir)/$name is kept; delete it by hand if it is no longer needed."
    fi
  done
}

if [ "$uninstall" = true ]; then uninstall_opencode; else install_opencode; fi
