# Red skills

Adds the offensive security skills of [claude-red](https://github.com/SnailSploit/claude-red) to OpenCode: 79 skills for web, API, cloud, Active Directory, wireless, exploit development, red team operations and more. They are rewritten to work with any model, and each one becomes a command when the [`skills`](../skills) plugin is loaded.

**Intended use:** authorised penetration tests and red team engagements, bug bounty programmes within their rules, CTFs, training labs and security research. Every skill starts with a reminder to work only on systems the user owns or is authorised to test, and to ask about scope when it is unclear.

## Commands

Commands are named `/red:<area>:<topic>`, and the command list shows each one's syntax before its description:

```text
/red:web:sqli https://app.test/item?id=1 id
/red:ad:attacks corp.test 10.0.0.5 jdoe
/red:wifi:wpa2 CorpWiFi wlan0
/red:win:mitigations:stack:cookies "bypass /GS on x64"
```

- Type `/red:` to list the 18 areas, or `/red:web:` for one area's commands.
- `/red` (optionally `/red web`) shows the overview of every command with its syntax.
- [COMMANDS.md](COMMANDS.md) lists them all.
- Arguments in `<>` are needed and those in `[]` are optional. Whatever you type goes at the top of the skill, after the command line. With no input, the model takes the target from the conversation or asks for it and its scope.

| Area          | What it covers                                                     |
| ------------- | ------------------------------------------------------------------ |
| `red:recon`   | OSINT and recon methodology                                        |
| `red:web`     | SQLi, XSS, SSRF, SSTI, XXE, IDOR, smuggling, uploads, logic flaws… |
| `red:api`     | REST, gRPC and WebSocket testing, business-logic abuse             |
| `red:auth`    | JWT and OAuth/OIDC                                                 |
| `red:net`     | Poisoning, MITM, VLAN and IPv6 attacks                             |
| `red:crypto`  | Crypto implementation flaws and TLS audits                         |
| `red:ad`      | Active Directory and NetExec                                       |
| `red:wifi`    | WPA2, WPA3, WPS, Enterprise, evil twin, deauth, KRACK              |
| `red:radio`   | Bluetooth LE and Classic, Zigbee/Thread/Matter, Z-Wave, LoRaWAN    |
| `red:device`  | IoT/embedded and mobile apps                                       |
| `red:cloud`   | AWS, Azure, GCP, Kubernetes and container escapes                  |
| `red:supply`  | Supply chain, dependency confusion and CI/CD                       |
| `red:access`  | Initial access, phishing and social engineering                    |
| `red:post`    | Privilege escalation, lateral movement, persistence, exfiltration  |
| `red:ops`     | Red team operations, C2, EDR evasion, quick checks, reporting      |
| `red:ai`      | AI and LLM testing                                                 |
| `red:exploit` | Exploit development, mitigations, shellcode, crash triage, fuzzing |
| `red:win`     | Windows security boundaries and mitigations courses                |

### Course sections

Four skills are week-long courses, 330–545 KB each, more than most models' context. Each becomes an index command, plus one command per chapter (38 in all), named by topic:

- `red:exploit:basics`: `stack`, `rop`, `heap`, `heap-modern`, `format-string`, `logic`, `integer`, `capstone`
- `red:exploit:crash`: `debugger:basics`, `debugger:advanced`, `asan`, `exploitability`, `reachability`, `dedup`, `poc`, `capstone`
- `red:win:boundaries`: `recon`, `amsi:windows`, `amsi:linux`, `ppl`, `sandbox`, `wdac`, `etw:bypass`, `etw:driver-ioctl`, `capstone`, `redirection-guard`, `app-isolation`
- `red:win:mitigations`: `dep-aslr`, `stack:cookies`, `stack:exploitation`, `cfi`, `heap`, `vbs:internals`, `vbs:lab`, `testing`, `capstone`, `clfs`, `other`

A section is at most about 21k tokens, so it fits a model with a 32k context. A chapter larger than that is cut in two at a heading, and each half is named. The index command lists what each section covers. The model loads the section it needs, or you run it, for example `/red:win:boundaries:amsi:windows`. Sections are left out of the model's skill list.

## What changed from claude-red

[`script/sync.ts`](script/sync.ts) converts claude-red at the commit pinned in [`upstream.json`](upstream.json):

- **Model-agnostic wording.** The parts of claude-red's template addressed to Claude are removed: the `Instructions for Claude` heading becomes `Instructions`, and the `# SKILL:` title and metadata block go. Mentions of Claude that are facts, such as a tool's list of tested models, stay. The sync stops on any other mention of Claude, so it can't slip through.
- **Hierarchical names.** [`names.json`](names.json) maps each claude-red skill ID to its `red:<area>:<topic>` name.
- **Syntax hints.** [`hints.json`](hints.json) gives each command its syntax and an example. They go in the skill's `argument-hint` and in a command line under the scope reminder.
- **Examples kept intact.** When a skill runs as a command, the `skills` plugin fills `$ARGUMENTS`, `$0`, `$1`… and reads `\$` as `$`. The sync escapes those in the skills' text, so shell examples such as `awk '{print $5}'` reach the model unchanged. When the model loads a skill by itself, it sees them escaped (`\$5`).
- **Short list descriptions.** The model's skill list uses a one-line summary per skill from [`summaries.json`](summaries.json), so all 79 fit in the `skills` plugin's list budget next to other skills. claude-red's full description is kept in each skill's text.
- **Courses split by chapter.** [`sections.json`](sections.json) names each course chapter's section, and where to cut a chapter that is over the size limit. The sync stops if a listed chapter is missing or a section is too large.
- **Scope reminder.** A one-line reminder, described above, is added at the top of every skill.

[`NOTICE`](NOTICE) carries claude-red's MIT licence and the commit the skills come from. [`CHANGES.md`](CHANGES.md) lists what the last sync changed.

## Install

This fork's release includes it, turned on: [`install-sdd.sh` or `install-sdd.ps1`](../../../INSTALL-SDD.md) puts it in `~/.config/opencode/plugins/sdd-red-skills`. To turn it off there, add `"-opencode.red-skills"` to `plugins` in your config, or set the `enabled` option to `false`.

For local development, add the directory to `plugins` in the project's `opencode.jsonc`:

```jsonc
{
  "plugins": [{ "package": "./packages/plugins/red-skills" }],
}
```

## Options

```jsonc
{
  "plugins": [
    {
      "package": "./packages/plugins/red-skills",
      "options": { "categories": ["web", "api", "auth"], "exclude": ["red:ops:keylogger"] },
    },
  ],
}
```

| Option       | Effect                                                                                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`    | `false` adds no skills. On by default.                                                                                                                                                          |
| `categories` | Only commands in these areas, plus `/red`: `recon`, `web`, `api`, `auth`, `net`, `crypto`, `ad`, `wifi`, `radio`, `device`, `cloud`, `supply`, `access`, `post`, `ops`, `ai`, `exploit`, `win`. |
| `exclude`    | Commands to leave out. Leaving out a course leaves out its sections.                                                                                                                            |

An unknown option turns the plugin off with a warning. An unknown command or area is reported and ignored. The claude-red IDs used as names before (`offensive-sqli`) still work in `exclude`, with a warning that names the new command.

A skill with the same ID in a config folder replaces the plugin's. On Windows, folder names can't contain `:`, so a red skill can't be replaced there; use `exclude` instead.

## Updating from claude-red

1. Set `commit` (and `committed`) in `upstream.json` to the claude-red commit you want.
2. Run `bun run sync` (or `bun script/sync.ts --from <dir>` to convert an already unpacked copy offline). Without `--from` it downloads that commit as a tarball, unpacks it into a temporary folder, runs nothing from it, and rewrites `src/skills`, `src/catalog.ts`, `COMMANDS.md`, `NOTICE` and `CHANGES.md`.
3. If it stops:
   - for a new skill, add its name to `names.json`, and its hint and example to `hints.json` and its summary to `summaries.json`;
   - for a skill over 100 KB, or a changed course chapter, list its chapters in `sections.json`;
   - for a new way of mentioning Claude, rewrite it in `neutral()` or list it in `FACTUAL_MENTIONS` in `script/sync.ts`.
4. Run `bun test`, review the diff and `CHANGES.md`, and open a merge request.
5. The pipeline's secrets job (gitleaks) flags sample keys in the skills' examples, such as the `Sec-WebSocket-Key` values in WebSocket handshakes. Review each finding. Only a sample that is not a secret goes in [`.gitlab/gitleaksignore`](../../../.gitlab/gitleaksignore), and only with the maintainer's agreement.

Running the sync again at the same commit changes nothing.

## Development

```sh
bun test
bun typecheck
bun run typecheck:tsc
```
