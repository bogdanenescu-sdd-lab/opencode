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

This branch is OpenCode with extra plugins and a spec-driven project tool. Its releases are OpenCode builds for macOS, Linux and Windows with all of them included. Every plugin works with any model that `opencode models` lists.

**Skills**

| Plugin                                                | What it adds                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [skills](packages/plugins/skills/README.md)           | Claude Code skill features: `/skill-name` commands with arguments, shell output in skills, skills run as subagents (`context: fork`), `effort`, tool limits and hooks per skill, a size budget for the skill list, subfolder, managed and web skills, skills kept after compaction, `/skill install\|list\|update\|remove`, and `/skill doctor` with a `/skill-doctor` page in the terminal UI |
| [skills-pack](packages/plugins/skills-pack/README.md) | Seven bundled skills: code-review, security-review, simplify, debug-issue, write-tests, verify and refactor. You can exclude any of them or replace it with your own                                                                                                                                                                                                                           |
| [red-skills](packages/plugins/red-skills/README.md)   | The 79 offensive security skills of claude-red, for authorised testing only, reworded to work with any model, each a `/offensive-*` command. The largest are split into parts, and each starts with a scope reminder. You can filter them by category or skill ID                                                                                                                              |

**Agent tools**

| Plugin                                            | What it adds                                                                                                                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [plan-mode](packages/plugins/plan-mode/README.md) | `enter_plan` and `exit_plan`: the model switches itself to the read-only Plan agent, and returns to its previous agent once you approve the plan                            |
| [monitor](packages/plugins/monitor/README.md)     | `monitor` and `monitor_stop`: watch a background command's output for a pattern and wake the session when lines match, with stop pattern, event and time limits             |
| [lsp](packages/plugins/lsp/README.md)             | Language server errors added to the result of every edit, write or patch, plus a `diagnostics` tool. TypeScript and Python servers by default; any server can be configured |

**Observability, cost and local models**

| Plugin                                                        | What it adds                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [langfuse](packages/plugins/langfuse/README.md)               | A Langfuse trace for every turn, model call and tool call. Content is sent only when you turn it on, with secrets redacted. Shows live cost, tokens and latency in the terminal UI sidebar, a `/trace` page and a desktop app tab. Reads history back from Langfuse, records good and bad ratings, deletes a session's traces with the session, and warns about a region outside the EU |
| [session-cost](packages/plugins/session-cost/README.md)       | `/cost`: the session's tokens by model (input, output, reasoning, cache read and write), with cost, API and wall time, context use and cache hit rate, subagents included                                                                                                                                                                                                               |
| [local-discovery](packages/plugins/local-discovery/README.md) | Lists the models loaded on a local OpenAI-compatible server (Unsloth Studio, llama.cpp, vLLM, LM Studio, Ollama), with the context window the server really holds, and starts compaction with 30% of it free                                                                                                                                                                            |

**EU compliance** (GDPR and the EU AI Act, the same for all 27 member states; each plugin is off until its settings are installed, for example with `--eu-profile`, see [compliance/README.md](compliance/README.md))

| Plugin                                                        | What it adds                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [eu-residency](packages/plugins/eu-residency/README.md)       | Hides every model the organisation's residency policy doesn't approve. It checks the provider, the Bedrock region, the Vertex location, the Azure region and deployment type, and self-hosted addresses. Records where requests went, and can sign Azure requests with a managed or workload identity instead of a key                                                |
| [audit-trail](packages/plugins/audit-trail/README.md)         | A local, append-only, hash-chained record of sessions, prompts, model calls, tool calls and permission decisions, with who and when. It holds metadata only, never content. Adds `/audit-verify`, retention (180 days by default) and an optional copy to an OpenTelemetry collector                                                                                  |
| [data-protection](packages/plugins/data-protection/README.md) | Masks personal data (emails, phone numbers, IBANs, card numbers, public IPv4 addresses, and the national ID numbers of every EU state) before a request reaches the model. Screens tool output for prompt injection, removes inactive sessions, and adds `/gdpr-export` and `/gdpr-erase`                                                                             |
| [ai-oversight](packages/plugins/ai-oversight/README.md)       | A notice on AI use that each person acknowledges (`/ai-notice`), a person's approval for every high-impact action (push, publish, infrastructure changes, `sudo`, recursive deletes), and an `AI-Assisted` trailer on the agent's commits. `/compliance` reports every control's state and exports evidence: system description, record of processing and DPIA inputs |

**Project tool**

`sdd-stack` plans an application from your requirements into specifications, decision records and a backlog, which a person approves. Then it builds the backlog task by task with any model. It accepts work only through deterministic gates (scope, tests, architecture, secrets, pinned versions, coverage, one coherent stack). Each task runs in its own git worktree, under budgets, with rule approval and an audit ledger. You can drive it from OpenCode, from a terminal, or from a web dashboard with accounts. [sdd-stack/README.md](sdd-stack/README.md) is the guide.

| Package                                                                                                               | What it is                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [project](packages/plugins/sdd-project/README.md)                                                                     | The tool inside OpenCode: `/project-init`, `/project-plan`, `/project-approve`, `/project-run` and the other `/project-*` commands, read-only project tools for the model, the format skills, the project-analyst agent and a sidebar panel |
| [sdd-stack](packages/plugins/sdd-stack/README.md)                                                                     | The engine and the `sdd-stack` command, with the dashboard                                                                                                                                                                                  |
| [quarkus-quinoa](packages/plugins/sdd-stack-quarkus-quinoa/README.md)                                                 | Quarkus (Java, Maven) with a React UI served by Quinoa, PostgreSQL and Keycloak; Flowable and Drools when the requirements need them                                                                                                        |
| [spring](packages/plugins/sdd-stack-spring/README.md)                                                                 | Spring Boot (Java 25, Maven) with a React UI, PostgreSQL and Keycloak                                                                                                                                                                       |
| [dotnet](packages/plugins/sdd-stack-dotnet/README.md)                                                                 | ASP.NET Core minimal APIs on .NET 10 with EF Core, a React UI, PostgreSQL and Keycloak                                                                                                                                                      |
| [node](packages/plugins/sdd-stack-node/README.md)                                                                     | NestJS on Node.js 26 with a React UI in one npm workspace, PostgreSQL through `pg`, and Keycloak                                                                                                                                            |
| [python-unittest](packages/plugins/sdd-stack-python-unittest/README.md)                                               | Plain Python with `unittest`                                                                                                                                                                                                                |
| [generic](packages/plugins/sdd-stack-generic/README.md) and [web-base](packages/plugins/sdd-stack-web-base/README.md) | The bases other stacks extend: stack-neutral gates, and the PostgreSQL, Keycloak and React layer of the four web stacks                                                                                                                     |

Install it on macOS or Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash
```

On Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1 | iex
```

The `/project-*` commands come with every install. To also install the `sdd-stack` command they run, add `--project` (`curl ... | bash -s -- --project`), or `-Project` on Windows.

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
OPENCODE_DISCOVER_URL=http://<host>:8888/v1 \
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
