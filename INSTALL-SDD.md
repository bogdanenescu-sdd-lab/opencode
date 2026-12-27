# Installing this fork's OpenCode

This fork (`sdd-release`) ships its own OpenCode build with fourteen plugins included:

| Plugin                                                        | What it adds                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [skills](packages/plugins/skills/README.md)                   | Claude Code skill features: `/skill-name` commands with arguments, shell output, subagent skills, tool limits, hooks, `/skill install` and `/skill-doctor`                                                                                                                                                                                                                                                                    |
| [skills-pack](packages/plugins/skills-pack/README.md)         | Seven skills: code-review, security-review, simplify, debug-issue, write-tests, verify and refactor                                                                                                                                                                                                                                                                                                                           |
| [red-skills](packages/plugins/red-skills/README.md)           | 79 offensive security skills from claude-red for authorised testing, rewritten for any model, each a `/red:<area>:<topic>` command with a syntax hint                                                                                                                                                                                                                                                                         |
| [langfuse](packages/plugins/langfuse/README.md)               | Traces to a self-hosted Langfuse, with cost, tokens and latency in the terminal UI; deletes a session's traces when the session is deleted, and warns about a Langfuse Cloud region outside the EU                                                                                                                                                                                                                            |
| [plan-mode](packages/plugins/plan-mode/README.md)             | Lets the model enter Plan mode and leave it once you approve the plan                                                                                                                                                                                                                                                                                                                                                         |
| [monitor](packages/plugins/monitor/README.md)                 | Watches a background command's output and wakes the session when matching lines appear                                                                                                                                                                                                                                                                                                                                        |
| [lsp](packages/plugins/lsp/README.md)                         | Reports language server errors after each edit, for the language servers you have installed                                                                                                                                                                                                                                                                                                                                   |
| [local-discovery](packages/plugins/local-discovery/README.md) | Lists the models a local server (Unsloth Studio, llama.cpp, vLLM, LM Studio, Ollama) has loaded, with its real context window                                                                                                                                                                                                                                                                                                 |
| [session-cost](packages/plugins/session-cost/README.md)       | `/cost`: the session's tokens by model (input, output, reasoning, cache read and write), with cost and time, like Claude Code                                                                                                                                                                                                                                                                                                 |
| [eu-residency](packages/plugins/eu-residency/README.md)       | Keeps AI processing in the EU: hides every model whose provider, region, location, Azure deployment or server address the organisation's residency policy doesn't approve, records where requests went, and signs Azure requests with managed or workload identity. Off until a policy is installed                                                                                                                           |
| [audit-trail](packages/plugins/audit-trail/README.md)         | A local, append-only record of sessions, model requests, tool calls and permission decisions, with who and when: metadata only, never prompt, answer or tool content. Off until its settings are installed                                                                                                                                                                                                                    |
| [data-protection](packages/plugins/data-protection/README.md) | Masks personal data (emails, international phone numbers, IBANs, card numbers, public IP addresses, EU national identification numbers) in every request before it reaches the model, or reports it; screens tool output for injected instructions; removes old sessions; exports or erases a person's sessions on request (`/gdpr-export`, `/gdpr-erase`). Off until its settings are installed                              |
| [ai-oversight](packages/plugins/ai-oversight/README.md)       | A notice on using AI that each person acknowledges; a person approves each high-impact action (push, publish, infrastructure changes, `sudo`, recursive deletes) every time; marks the commits the agent makes with `AI-Assisted: opencode <provider/model>`; `/compliance` shows every EU control's state and exports evidence (system description, record of processing, DPIA inputs). Off until its settings are installed |
| [project](packages/plugins/sdd-project/README.md)             | `/project-*` commands for the project tool (`--project`), read-only project tools for the model, the format skills and the project-analyst agent                                                                                                                                                                                                                                                                              |

Each `sdd-v*` tag publishes it to this repository's [GitHub Releases](https://github.com/bogdanenescu-sdd-lab/opencode/releases), which anyone can download without a GitHub account. A release has:

| File                           | What it is                                          |
| ------------------------------ | --------------------------------------------------- |
| `opencode-darwin-arm64.tar.gz` | macOS, Apple silicon (M1 and later)                 |
| `opencode-darwin-x64.tar.gz`   | macOS, Intel                                        |
| `opencode-linux-x64.tar.gz`    | Linux, x64                                          |
| `opencode-linux-arm64.tar.gz`  | Linux, arm64                                        |
| `opencode-windows-x64.zip`     | Windows, x64 (Windows on Arm runs it too)           |
| `opencode-plugins.tar.gz`      | The fourteen plugins, for macOS and Linux           |
| `opencode-plugins.zip`         | The same plugins, for Windows                       |
| `checksums.txt`                | The sha256 of each file, which the installer checks |

The installer needs nothing but `curl` and `tar` on macOS and Linux, or PowerShell on Windows. It takes about a minute, most of it downloading the 115 MB binary.

## macOS

1. Open Terminal and run:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash
   ```

2. Open a new Terminal window (or run `exec $SHELL`), so `opencode` is on your PATH.
3. Check it:

   ```sh
   opencode --version     # the upstream version plus this release, such as v2.4.3+sdd.1.2.1
   opencode plugin list   # opencode.skills, opencode.skills-pack, opencode.red-skills, opencode.langfuse, opencode.plan-mode, opencode.monitor, opencode.lsp, opencode.local-discovery, opencode.eu-residency, opencode.audit-trail, opencode.data-protection, opencode.ai-oversight, and sdd-session-cost listed by its folder
   ```

   The plugins load in the background, so run `opencode plugin list` again if the first run shows `-` instead of their IDs.

4. Start it in a project folder with `opencode`.

The same command works on Linux.

## Windows

1. Open PowerShell (not Command Prompt) and run:

   ```powershell
   irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1 | iex
   ```

2. Open a new PowerShell window, so `opencode` is on your PATH.
3. Check it:

   ```powershell
   opencode --version     # the upstream version plus this release, such as v2.4.3+sdd.1.2.1
   opencode plugin list   # opencode.skills, opencode.skills-pack, opencode.red-skills, opencode.langfuse, opencode.plan-mode, opencode.monitor, opencode.lsp, opencode.local-discovery, opencode.eu-residency, opencode.audit-trail, opencode.data-protection, opencode.ai-oversight, and sdd-session-cost listed by its folder
   ```

4. Start it in a project folder with `opencode`.

## What the installer does

- Downloads the release for your system and its plugins, and checks both against `checksums.txt`. Nothing is installed if a check fails.
- Installs `opencode` in `~/.opencode/bin` (`%USERPROFILE%\.opencode\bin` on Windows), replacing the public OpenCode if it is there, after stopping OpenCode's background server.
- Puts the plugins in OpenCode's global plugins folder, `~/.config/opencode/plugins/` (`%USERPROFILE%\.config\opencode\plugins\` on Windows), as `sdd-<plugin>`, such as `sdd-skills`. OpenCode loads every folder there. An earlier version of these folders is replaced whole.
- Removes the Git plugin entries that `sdd-v1.0.0` added to your config, so the plugins aren't loaded twice.
- Turns off updates from opencode.ai by adding `"update": "disable", // added by install-sdd` to `~/.config/opencode/opencode.json`, so the public release doesn't replace this one. If you already have an `update` setting, it is left as it is.
- Adds `~/.opencode/bin` to PATH: a line in `~/.zshrc`, `~/.bashrc`, fish's `config.fish` or `~/.profile` on macOS and Linux, or your user PATH on Windows.

Running it again updates to the latest release.

## Options

| macOS and Linux           | Windows                 | Meaning                                                                                                                                                                                                                               |
| ------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--version sdd-v1.1.0`    | `-Version sdd-v1.1.0`   | Install that release instead of the latest                                                                                                                                                                                            |
| `--no-plugins`            | `-NoPlugins`            | OpenCode only                                                                                                                                                                                                                         |
| `--no-modify-path`        | `-NoModifyPath`         | Don't change PATH                                                                                                                                                                                                                     |
| `--uninstall`             | `-Uninstall`            | Remove it again                                                                                                                                                                                                                       |
| `--gitlab <url>`          | `-GitLab <url>`         | Install from a GitLab copy of the fork, with a token in `OPENCODE_SDD_GITLAB_TOKEN`; see [README.md](README.md#installing-from-a-gitlab-copy)                                                                                         |
| `--gitlab-project <path>` | `-GitLabProject <path>` | The GitLab project, when it isn't `sd/opencode` (until `sdd-v1.7.0`: `--project` / `-Project`)                                                                                                                                        |
| `--eu-profile`            | `-EuProfile`            | Also install the EU profile as the system configuration, and the EU residency policy and the audit trail, data protection and AI oversight settings beside it (administrator rights; from `sdd-v1.6.0`)                               |
| `--project`               | `-Project`              | Also install the project tool, the command `sdd-stack`, which plans and builds an application from requirements; see [sdd-stack/README.md](sdd-stack/README.md) (from `sdd-v1.7.0`; there `--harness` / `-Harness`, which still work) |

With options, macOS and Linux add `bash -s --`:

```sh
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash -s -- --version sdd-v1.1.0
```

Windows runs the script as a script block:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Version sdd-v1.1.0
```

`--eu-profile` installs [the EU profile](compliance/README.md), an administrator-managed configuration that allows only approved providers, turns off web search, update checks and session sharing, and asks before each web fetch, with the EU residency policy the `eu-residency` plugin reads and the settings that turn on the `audit-trail`, `data-protection` and `ai-oversight` plugins. Users can't override them. [compliance/README.md](compliance/README.md) explains what it does, how to approve providers and what OpenCode still contacts.

`sdd-v1.0.0` has no plugin files, so installing it gives OpenCode without the plugins. `sdd-v1.1.0` has only skills, skills-pack and langfuse, `sdd-v1.3.0` adds local-discovery, `sdd-v1.4.0` adds session-cost, in `sdd-v1.5.0` local-discovery starts compaction with 30% of the window free, `sdd-v1.6.0` adds eu-residency, audit-trail, data-protection, ai-oversight and the EU profile (`--eu-profile`), and `sdd-v1.7.0` adds the project tool, the SDD build harness (`--harness`, since renamed `--project`), and asks for Unsloth Studio's endpoint as well as its key when you connect it. Releases after `sdd-v1.12.0` add red-skills; releases after `sdd-v1.15.0` rename its commands from `/offensive-*` to `/red:<area>:<topic>` (old names in its `exclude` option still work, with a warning). Releases after `sdd-v1.13.0` rename the project tool's command from `sdd-harness` to `sdd-stack`: the installer removes the old command, so in a project made earlier, replace `sdd-harness` with `sdd-stack` and `SDD_HARNESS` with `SDD_STACK` in `.harness/Makefile.inc`. To install `sdd-v1.13.0` or an earlier release with the project tool, use that release's own `install-sdd.sh`.

## The plugins

| Plugin                                                        | Source                             |
| ------------------------------------------------------------- | ---------------------------------- |
| [Skills](packages/plugins/skills/README.md)                   | `packages/plugins/skills`          |
| [Skills pack](packages/plugins/skills-pack/README.md)         | `packages/plugins/skills-pack`     |
| [Red skills](packages/plugins/red-skills/README.md)           | `packages/plugins/red-skills`      |
| [Langfuse](packages/plugins/langfuse/README.md)               | `packages/plugins/langfuse`        |
| [Plan mode](packages/plugins/plan-mode/README.md)             | `packages/plugins/plan-mode`       |
| [Monitor](packages/plugins/monitor/README.md)                 | `packages/plugins/monitor`         |
| [LSP](packages/plugins/lsp/README.md)                         | `packages/plugins/lsp`             |
| [Local discovery](packages/plugins/local-discovery/README.md) | `packages/plugins/local-discovery` |
| [Session cost](packages/plugins/session-cost/README.md)       | `packages/plugins/session-cost`    |
| [EU residency](packages/plugins/eu-residency/README.md)       | `packages/plugins/eu-residency`    |
| [Audit trail](packages/plugins/audit-trail/README.md)         | `packages/plugins/audit-trail`     |
| [Data protection](packages/plugins/data-protection/README.md) | `packages/plugins/data-protection` |
| [AI oversight](packages/plugins/ai-oversight/README.md)       | `packages/plugins/ai-oversight`    |
| [Project](packages/plugins/sdd-project/README.md)             | `packages/plugins/sdd-project`     |

The project plugin comes with the project tool, `sdd-stack` ([sdd-stack/README.md](sdd-stack/README.md)), from `packages/plugins/sdd-stack` and the `sdd-stack-*` folders. Upstream's own plugins in `packages/plugins` (Figma and the three artifact plugins) are not part of these releases.

## Configuring the plugins

They work without configuration. The lsp plugin checks only languages whose servers you have installed (see [its README](packages/plugins/lsp/README.md#install-language-servers)). Langfuse needs its keys before it sends anything, and these come only from environment variables:

macOS (add to `~/.zshrc`, then open a new terminal):

```sh
export LANGFUSE_PUBLIC_KEY=pk-lf-...
export LANGFUSE_SECRET_KEY=sk-lf-...
export LANGFUSE_HOST=http://localhost:3000
```

Windows (then open a new PowerShell window):

```powershell
setx LANGFUSE_PUBLIC_KEY "pk-lf-..."
setx LANGFUSE_SECRET_KEY "sk-lf-..."
setx LANGFUSE_HOST "http://localhost:3000"
```

OpenCode's background server keeps the environment it started with, so run `opencode service stop` after changing them; it starts again with the new values.

To give a plugin options, name its folder in `plugins` in `~/.config/opencode/opencode.json`. The plugin still loads once, with these options:

```jsonc
{
  "plugins": [
    {
      "package": "/Users/you/.config/opencode/plugins/sdd-skills", // C:/Users/you/.config/opencode/plugins/sdd-skills on Windows
      "options": { "listBudgetChars": 12000 },
    },
  ],
}
```

Each plugin's options are in its README, linked in the table at the top.

To turn a plugin off, add a minus sign and its ID to `plugins`. This lasts across reinstalls, which put its folder back:

```jsonc
{
  "plugins": ["-opencode.lsp"],
}
```

## Connecting a local model server

The local-discovery plugin asks an OpenAI-compatible server which models it has loaded and how large a context each one holds, so you never type a context or output limit. It is idle until you point it at a server.

For Unsloth Studio, the simplest way is `/connect` → **Unsloth Studio**, which asks for the server's API endpoint and key. Connect once per machine, then switch between them in the same dialog; see [the plugin's README](packages/plugins/local-discovery/README.md#unsloth-studio-with-connect). The environment variables below suit any OpenAI-compatible server, and scripts.

The server is read when OpenCode's server process starts, so pass the variables with `--standalone`, which starts a private server from this terminal's environment. Your sampling settings go in `OPENCODE_CONFIG_CONTENT`, applied to every model of the provider.

macOS and Linux:

```sh
OPENCODE_DISCOVER_URL=http://192.168.1.20:8888/v1 \
OPENCODE_DISCOVER_API_KEY=sk-... \
OPENCODE_DISCOVER_NAME="Unsloth Studio" \
OPENCODE_CONFIG_CONTENT='{"providers":{"local":{"body":{"temperature":0.6,"top_p":0.95,"top_k":20}}}}' \
opencode --standalone
```

Windows (PowerShell):

```powershell
$env:OPENCODE_DISCOVER_URL = "http://192.168.1.20:8888/v1"
$env:OPENCODE_DISCOVER_API_KEY = "sk-..."
$env:OPENCODE_DISCOVER_NAME = "Unsloth Studio"
$env:OPENCODE_CONFIG_CONTENT = '{"providers":{"local":{"body":{"temperature":0.6,"top_p":0.95,"top_k":20}}}}'
opencode --standalone
```

The models appear as `local/<model ID>` within a few seconds; pick one with `/models`. Several servers, a refresh interval and unloaded models are set in the plugin's options; see [its README](packages/plugins/local-discovery/README.md).

The plugin starts compaction for these models when 30% of the context window is still free, instead of OpenCode's default 15%. A compaction summary has only the room left in the window, and a model that reasons at length before writing can run out of it, which fails with "Compaction summary reached the output token limit". With a 216,832-token window, 30% compacts at about 152k tokens and leaves about 65k for the summary. If a summary still runs out of room, raise it with `OPENCODE_DISCOVER_COMPACTION_BUFFER="40%"`; `"0%"` turns it off. Remove any `compaction.buffer` you set for these models before: it now applies on top of the plugin's, and `"30%"` would start compaction at about 58% of the window.

Leave out any per-model `limit` block for these models. Your config is applied after discovery, so an old `limit` such as `{"context":32768,"output":8192}` would override the discovered window and bring back both the frequent compactions and this error.

## Installing by hand

Without the script, on macOS (Apple silicon shown; use `darwin-x64` on Intel):

```sh
curl -fLO https://github.com/bogdanenescu-sdd-lab/opencode/releases/latest/download/opencode-darwin-arm64.tar.gz
curl -fLO https://github.com/bogdanenescu-sdd-lab/opencode/releases/latest/download/opencode-plugins.tar.gz
mkdir -p ~/.opencode/bin ~/.config/opencode/plugins
tar -xzf opencode-darwin-arm64.tar.gz -C ~/.opencode/bin
tar -xzf opencode-plugins.tar.gz -C ~/.config/opencode/plugins
```

On Windows, download `opencode-windows-x64.zip` and `opencode-plugins.zip` from the release page, unzip the first into `%USERPROFILE%\.opencode\bin` and the second into `%USERPROFILE%\.config\opencode\plugins`.

Then add `~/.opencode/bin` to PATH and `"update": "disable"` to `~/.config/opencode/opencode.json`.

## Uninstall

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash -s -- --uninstall
```

Windows:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -Uninstall
```

This stops the background server, then removes the binary, the plugin folders (and Git plugin entries from `sdd-v1.0.0`), the update setting it added, the PATH entry and OpenCode's cache. Sessions and settings stay. To go back to the public OpenCode afterwards: `curl -fsSL https://opencode.ai/v2/install | bash`.

## Publishing a release

Push a tag such as `sdd-v1.1.1` on `sdd-release`, or start the "sdd-release binaries" workflow by hand with the tag. It builds the binaries, bundles the plugins, checks that the Linux binary loads all of them, and publishes the release. Then start "sdd installer test" by hand (a release the workflow publishes doesn't start it), which installs and uninstalls the release on Linux (x64 and arm64), macOS and Windows. Its macOS job runs on GitHub's Intel runners, because jobs waiting for an Apple silicon runner were often cancelled for lack of capacity; check an Apple silicon install by hand, in a separate `HOME`:

```sh
HOME=$(mktemp -d) bash -c 'curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash -s -- --version sdd-v1.5.0 && ~/.opencode/bin/opencode --version'
```

If the release build fails with `Failed to resolve Bun release ...: 403`, GitHub's API refused the request for a while; run the failed job again (`gh run rerun <run> --failed`).

### On a GitLab copy

A GitLab copy runs [.gitlab-ci.yml](.gitlab-ci.yml). A tag such as `sdd-v1.6.0` runs the checks, unit tests and security gates first. Only if they all pass does it build the same files as the GitHub workflow, then:

- checks that the Linux binary starts with the release's version and loads its plugins;
- fails if any file it ships contains a secret;
- adds SBOMs and vulnerability reports: one of the JavaScript packages in `bun.lock`, made by `.gitlab/ci/sbom.ts` because Trivy and Syft don't read `bun.lock`, and one of the other lockfiles;
- uploads every file, with `checksums.txt`, to the project's generic package registry and creates a GitLab release that links them.

The installers' `--gitlab` / `-GitLab` option installs from there.

Merges into `sdd-release` need a passing pipeline. Besides lint, typecheck and the unit tests, it runs these gates:

- **secrets:** gitleaks over every commit; reviewed findings are listed by fingerprint in `.gitlab/gitleaksignore`.
- **dependency-audit:** `bun audit` of production dependencies, failing on high or critical advisories.
- **trivy:** fixable high or critical vulnerabilities in the other lockfiles.
- **SAST:** high or critical Semgrep findings.

An accepted finding needs an entry with a reason and an expiry date, in `.gitlab/security-exceptions.json` or `.gitlab/trivyignore.yaml`, and fails again once it expires. A nightly schedule merges upstream OpenCode into `upstream-sync` and opens a merge request, which runs the same pipeline. If the merge conflicts, it opens an issue with the commands to merge by hand.

## Checks on pull requests

The upstream `check-test` workflow runs on this fork's pull requests too: the unit tests of the affected packages and the lint checks, on Linux. Upstream runs it on its own Blacksmith runners, which a fork does not have, so on a fork it uses GitHub's hosted runners instead, installs the ripgrep version OpenCode uses (the hosted image has none, and tests may not download it), and starts PowerShell once before the tests (its first start can outlast a test's 15-second limit). Upstream's runs are unchanged.

The fork's plugins are checked with the rest, so they must pass `bun run lint:effect-simplifications` from the repository root; for example, recover from a failure with a fixed value through `Effect.orElseSucceed`, not `Effect.catch(() => Effect.succeed(...))`.

The binaries report the upstream version they are built from, with the release added after a `+`: tag `sdd-v1.2.1` on upstream 2.4.3 gives `2.4.3+sdd.1.2.1`. opencode.ai reads that version and refuses versions it considers too old; `sdd-v1.0.0` to `sdd-v1.2.0` reported `1.x.y-sdd` and could not use the free tier.

A plugin's `.ts` file must not import `solid-js` or `@opentui/*`: the released plugins have no `node_modules`, and the terminal UI supplies those packages only to `.tsx` files. The release workflow fails if one does.
