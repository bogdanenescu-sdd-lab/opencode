<p align="center">
  <a href="https://opencode.ai">
    <picture>
      <source srcset=".github/assets/logo-ornate-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset=".github/assets/logo-ornate-light.svg" media="(prefers-color-scheme: light)">
      <img src=".github/assets/logo-ornate-light.svg" alt="OpenCode logo">
    </picture>
  </a>
</p>
<p align="center">The open source AI coding agent.</p>
<p align="center">
  <a href="https://opencode.ai/discord"><img alt="Discord" src="https://img.shields.io/discord/1391832426048651334?style=flat-square&label=discord" /></a>
  <a href="https://www.npmjs.com/package/@opencode/cli"><img alt="npm" src="https://img.shields.io/npm/v/@opencode/cli?style=flat-square" /></a>
  <a href="https://github.com/anomalyco/opencode/actions/workflows/release.yml"><img alt="Build status" src="https://img.shields.io/github/actions/workflow/status/anomalyco/opencode/release.yml?style=flat-square&branch=dev" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zht.md">繁體中文</a> |
  <a href="README.ko.md">한국어</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.da.md">Dansk</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.pl.md">Polski</a> |
  <a href="README.ru.md">Русский</a> |
  <a href="README.bs.md">Bosanski</a> |
  <a href="README.ar.md">العربية</a> |
  <a href="README.no.md">Norsk</a> |
  <a href="README.br.md">Português (Brasil)</a> |
  <a href="README.th.md">ไทย</a> |
  <a href="README.tr.md">Türkçe</a> |
  <a href="README.uk.md">Українська</a> |
  <a href="README.bn.md">বাংলা</a> |
  <a href="README.gr.md">Ελληνικά</a> |
  <a href="README.vi.md">Tiếng Việt</a>
</p>

[![OpenCode Terminal UI](services/site/public/v1/docs/assets/lander/screenshot.png)](https://opencode.ai)

---

### This fork (sdd-release)

This branch is OpenCode with extra plugins. Its releases are OpenCode builds for macOS, Linux and Windows that include these plugins.

| Plugin                                                        | What it adds                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [skills](packages/plugins/skills/README.md)                   | Claude Code skill features: `/skill-name` commands with arguments, shell output in skills, skills run as subagents (`context: fork`), per-skill tool limits, hooks and effort, a size budget for the skill list, skills kept after compaction, web skills, `/skill install`, and `/skill-doctor`, a skills page in the terminal UI                                                                                            |
| [skills-pack](packages/plugins/skills-pack/README.md)         | Seven skills: code-review, security-review, simplify, debug-issue, write-tests, verify and refactor                                                                                                                                                                                                                                                                                                                           |
| [red-skills](packages/plugins/red-skills/README.md)           | 79 offensive security skills from claude-red for authorised testing, rewritten for any model, each a `/offensive-*` command                                                                                                                                                                                                                                                                                                   |
| [langfuse](packages/plugins/langfuse/README.md)               | Traces each turn to a self-hosted Langfuse, and shows the session's cost, tokens and latency in the terminal UI and desktop app; deletes a session's traces when the session is deleted, and warns about a Langfuse Cloud region outside the EU                                                                                                                                                                               |
| [plan-mode](packages/plugins/plan-mode/README.md)             | Lets the model enter Plan mode and leave it once you approve the plan                                                                                                                                                                                                                                                                                                                                                         |
| [monitor](packages/plugins/monitor/README.md)                 | Watches a background command's output and wakes the session when matching lines appear                                                                                                                                                                                                                                                                                                                                        |
| [lsp](packages/plugins/lsp/README.md)                         | Reports language server errors after each edit                                                                                                                                                                                                                                                                                                                                                                                |
| [local-discovery](packages/plugins/local-discovery/README.md) | Lists the models a local server (Unsloth Studio, llama.cpp, vLLM, LM Studio, Ollama) has loaded, with its real context window                                                                                                                                                                                                                                                                                                 |
| [session-cost](packages/plugins/session-cost/README.md)       | `/cost`: the session's tokens by model (input, output, reasoning, cache read and write), with cost and time, like Claude Code                                                                                                                                                                                                                                                                                                 |
| [eu-residency](packages/plugins/eu-residency/README.md)       | Keeps AI processing in the EU: hides every model whose provider, region, location, Azure deployment or server address the organisation's residency policy doesn't approve, records where requests went, and signs Azure requests with managed or workload identity. Off until a policy is installed                                                                                                                           |
| [audit-trail](packages/plugins/audit-trail/README.md)         | A local, append-only record of sessions, model requests, tool calls and permission decisions, with who and when: metadata only, never prompt, answer or tool content. Off until its settings are installed                                                                                                                                                                                                                    |
| [data-protection](packages/plugins/data-protection/README.md) | Masks personal data (emails, international phone numbers, IBANs, card numbers, public IP addresses, EU national identification numbers) in every request before it reaches the model, or reports it; screens tool output for injected instructions; removes old sessions; exports or erases a person's sessions on request (`/gdpr-export`, `/gdpr-erase`). Off until its settings are installed                                                   |
| [ai-oversight](packages/plugins/ai-oversight/README.md)       | A notice on using AI that each person acknowledges; a person approves each high-impact action (push, publish, infrastructure changes, `sudo`, recursive deletes) every time; marks the commits the agent makes with `AI-Assisted: opencode <provider/model>`; `/compliance` shows every EU control's state and exports evidence (system description, record of processing, DPIA inputs). Off until its settings are installed |
| [project](packages/plugins/sdd-project/README.md)             | `/project-*` commands for the project tool (`--project`), read-only project tools for the model, the format skills and the project-analyst agent                                                                                                                                                                                                                                                                              |

Install it on macOS or Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash
```

On Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1 | iex
```

To also install the project tool, the command `sdd-harness` that plans and builds an application from requirements, add `--project` (`curl ... | bash -s -- --project`), or `-Project` on Windows. [sdd-harness/README.md](sdd-harness/README.md) explains it.

#### Installing from a GitLab copy

An organisation can keep its own copy of this fork on GitLab, which builds and publishes the same releases after its checks and security scans pass. A private project needs a token for each install:

1. In GitLab, create a token that can read the project: a personal access token with the `read_api` scope, or a project access token with the Reporter role and `read_api`.
2. Put it in `OPENCODE_SDD_GITLAB_TOKEN`, without typing it into the command itself, so it stays out of your shell history. Replace `https://gitlab.example.com` with your server's address and `sd%2Fopencode` with the project's path, its `/` written as `%2F`.

On macOS or Linux:

```bash
read -rs OPENCODE_SDD_GITLAB_TOKEN && export OPENCODE_SDD_GITLAB_TOKEN
curl -fsSL -H "PRIVATE-TOKEN: $OPENCODE_SDD_GITLAB_TOKEN" \
  "https://gitlab.example.com/api/v4/projects/sd%2Fopencode/repository/files/install-sdd.sh/raw?ref=sdd-release" \
  | bash -s -- --gitlab https://gitlab.example.com
```

On Windows (PowerShell):

```powershell
$env:OPENCODE_SDD_GITLAB_TOKEN = Read-Host -MaskInput "GitLab token"
$h = @{ "PRIVATE-TOKEN" = $env:OPENCODE_SDD_GITLAB_TOKEN }
& ([scriptblock]::Create((irm -Headers $h "https://gitlab.example.com/api/v4/projects/sd%2Fopencode/repository/files/install-sdd.ps1/raw?ref=sdd-release"))) -GitLab https://gitlab.example.com
```

The installers take the same options as above (`--version`, `--project`, `--eu-profile`, `--uninstall`, and `-Version`, `-Project`, `-EuProfile`, `-Uninstall` on Windows), plus `--gitlab-project` / `-GitLabProject` when the project isn't `sd/opencode`. They check every file against the release's `checksums.txt`. Use an HTTPS address: over plain HTTP the token and the downloads cross the network unencrypted, and the installers warn about it.

To use a local model server such as Unsloth Studio, point the local-discovery plugin at it when you launch. On macOS or Linux:

```bash
OPENCODE_DISCOVER_URL=http://192.168.1.20:8888/v1 \
OPENCODE_DISCOVER_API_KEY=sk-... \
opencode --standalone
```

The plugin finds the model's real context window, and starts compaction when 30% of it is still free instead of 15%. That leaves a reasoning model room to finish its summary rather than fail with "Compaction summary reached the output token limit". [INSTALL-SDD.md](INSTALL-SDD.md#connecting-a-local-model-server) has the Windows command and sampling settings.

For organisations under the GDPR and the EU AI Act, `--eu-profile` also installs an administrator-managed configuration that allows only approved providers and limits what OpenCode sends elsewhere; see [compliance/README.md](compliance/README.md).

[INSTALL-SDD.md](INSTALL-SDD.md) covers the options, uninstalling, configuring the plugins and publishing a release. The rest of this README is upstream OpenCode's.

---

### Installation

```bash
# YOLO
curl -fsSL https://opencode.ai/v2/install | bash

# Package managers
npm i -g @opencode/cli@latest      # or bun/pnpm/yarn
brew install anomalyco/tap/opencode-v2 # macOS and Linux (recommended, always up to date)
brew install opencode              # macOS and Linux (official brew formula, updated less)
sudo pacman -S opencode            # Arch Linux (Stable)
paru -S opencode-beta              # Arch Linux (Latest from AUR)
mise use -g opencode               # Any OS
nix run github:anomalyco/opencode  # Nix
```

> [!TIP]
> Remove versions older than 0.1.x before installing.

### Desktop App (BETA)

OpenCode is also available as a desktop application. Download it from [opencode.ai/download](https://opencode.ai/download).

| Platform              | Download                         |
| --------------------- | -------------------------------- |
| macOS (Apple Silicon) | `opencode-desktop-mac-arm64.dmg` |
| macOS (Intel)         | `opencode-desktop-mac-x64.dmg`   |
| Windows               | `opencode-desktop-win-x64.exe`   |
| Linux                 | `.deb`, `.rpm`, or `.AppImage`   |

```bash
# macOS (Homebrew)
brew install --cask opencode-desktop
```

To build OpenCode (Rune) from source or try `dev` desktop builds, see [`packages/desktop`](./packages/desktop).

#### Installation Directory

The install script installs OpenCode to `$HOME/.opencode/bin`.

### Agents

OpenCode includes two built-in agents you can switch between with the `Tab` key.

- **build** - Default, full-access agent for development work
- **plan** - Read-only agent for analysis and code exploration
  - Denies file edits by default
  - Asks permission before running bash commands
  - Ideal for exploring unfamiliar codebases or planning changes

Also included is a **general** subagent for complex searches and multistep tasks.
This is used internally and can be invoked using `@general` in messages.

Learn more about [agents](https://opencode.ai/docs/agents).

### Documentation

For more info on how to configure OpenCode, [**head over to our docs**](https://opencode.ai/docs).

### Contributing

If you're interested in contributing to OpenCode, please read our [contributing docs](./CONTRIBUTING.md) before submitting a pull request.

### Building on OpenCode

If you are working on a project that's related to OpenCode and is using "opencode" as part of its name, for example "opencode-dashboard" or "opencode-mobile", please add a note to your README to clarify that it is not built by the OpenCode team and is not affiliated with us in any way.

---

**Join our community** [Discord](https://discord.gg/opencode) | [X.com](https://x.com/opencode)
