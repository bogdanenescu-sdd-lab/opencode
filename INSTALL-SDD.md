# Installing this fork's OpenCode

This fork (`sdd-release`) ships its own OpenCode build, with the `skills`, `skills-pack` and `langfuse` plugins. Each `sdd-v*` tag publishes binaries for macOS (Apple silicon and Intel), Linux (x64 and arm64) and Windows (x64) to this repository's [GitHub Releases](https://github.com/bogdanenescu-sdd-lab/opencode/releases), which anyone can download.

## Install

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1 | iex
```

The installer downloads the latest release for your system, checks its sha256, installs `opencode` in `~/.opencode/bin` (replacing the public OpenCode there), adds it to PATH, turns off updates from opencode.ai, and adds the three plugins at the same release. Adding the plugins needs `git` and takes a few minutes the first time.

Options (macOS and Linux: `| bash -s -- <options>`; Windows: `& ([scriptblock]::Create((irm <url>))) <options>`):

| macOS and Linux        | Windows               | Meaning                                    |
| ---------------------- | --------------------- | ------------------------------------------ |
| `--version sdd-v1.0.0` | `-Version sdd-v1.0.0` | Install that release instead of the latest |
| `--no-plugins`         | `-NoPlugins`          | OpenCode only                              |
| `--no-modify-path`     | `-NoModifyPath`       | Don't change PATH                          |
| `--uninstall`          | `-Uninstall`          | Remove it again                            |

## Uninstall

```sh
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash -s -- --uninstall
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Uninstall
```

This removes the binary, the plugins and the update setting it added, the PATH entry and OpenCode's cache. Sessions and settings stay. To go back to the public OpenCode afterwards: `curl -fsSL https://opencode.ai/v2/install | bash`.

## Publishing a release

Push a tag such as `sdd-v1.0.1` on `sdd-release`, or start the "sdd-release binaries" workflow by hand with the tag. Then start "sdd installer test", which installs and uninstalls the release on Linux (x64 and arm64), macOS and Windows.
