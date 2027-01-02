# Skills

Brings Claude Code skill features to OpenCode as a plugin, without changing OpenCode itself. OpenCode already loads `SKILL.md` skills, including from `.claude/skills` and `.agents/skills`, but it reads only `name`, `description` and `disable-model-invocation`. This plugin adds the rest.

## What it adds

| Feature                                                                 | Section                                                          |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Reads every skill field and logs fields it can't apply                  | [Warnings](#warnings)                                            |
| A `/skill-name` command per skill, with arguments                       | [Skill commands](#skill-commands)                                |
| Shell command output inside skills                                      | [Shell commands in skills](#shell-commands-in-skills)            |
| Skills that run in a subagent (`context: fork`)                         | [Skills that run as a subagent](#skills-that-run-as-a-subagent)  |
| Per-skill `effort`                                                      | [Effort](#effort)                                                |
| Tool limits per skill (`allowed-tools`, `disallowed-tools`)             | [Tool limits per skill](#tool-limits-per-skill)                  |
| Skill `hooks` (`PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `Stop`) | [Skill hooks](#skill-hooks)                                      |
| A size budget for the model's skill list                                | [The skill list's size](#the-skill-lists-size)                   |
| Subfolder and company-managed skill folders, `paths`                    | [More skill folders, and `paths`](#more-skill-folders-and-paths) |
| Web skills kept fresh, with sha256 checks                               | [Web skills](#web-skills)                                        |
| `/skill doctor` and the `/skill-doctor` page                            | [Checking skills](#checking-skills)                              |
| `/skill install`, `list`, `update`, `remove`                            | [Installing skills](#installing-skills)                          |
| Used skills brought back after compaction                               | [Skills after compaction](#skills-after-compaction)              |

Skill content comes from elsewhere: OpenCode's skill folders, the [`skills-pack`](../skills-pack) and [`red-skills`](../red-skills) plugins, web indexes, or `/skill install`. The design notes from the first spike are in [docs/spike/findings.md](docs/spike/findings.md).

## Install

This fork's release includes it: [`install-sdd.sh` or `install-sdd.ps1`](../../../INSTALL-SDD.md) puts it in `~/.config/opencode/plugins/sdd-skills`, which OpenCode loads on its own. To give it options there, see [Configuring the plugins](../../../INSTALL-SDD.md#configuring-the-plugins). To turn it off, add `"-opencode.skills"` to `plugins` in your config.

For local development, add the directory to `plugins` in the project's `opencode.jsonc`:

```jsonc
{
  "plugins": [{ "package": "./packages/plugins/skills" }],
}
```

## Which skills it reads

The plugin does not load skills itself. It reads the list OpenCode already has (built-in skills, the `skill/` and `skills/` folders of each config folder, `.claude/skills`, `.agents/skills`, and the paths and URLs in `skills` in config), and parses each `SKILL.md` on disk for the fields OpenCode drops. Skills that have no file, such as the built-in ones and skills from MCP servers, are left alone. The list is read again whenever OpenCode says its skills changed.

## Warnings

Each skill that sets a field nothing applies yet, or that has a problem such as a value of the wrong kind or an unknown field, is reported once in the server log:

```
Skill "greet" (.opencode/skills/greet/SKILL.md): OpenCode does not apply arguments, allowed-tools, context.
```

A skill is reported again only when what's wrong with it changes. The fields Claude Code documents are `name`, `description`, `when_to_use`, `argument-hint`, `arguments`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `disallowed-tools`, `model`, `effort`, `context`, `agent`, `background`, `hooks`, `paths` and `shell`. `metadata`, `license` and `compatibility` are accepted and not acted on, as in Claude Code.

## Skill commands

Every skill you may invoke gets a command with its ID: `.opencode/skills/fix-issue/SKILL.md` becomes `/fix-issue`. Skills without a file, such as the [skills pack](../skills-pack)'s and OpenCode's built-in ones, get one too. The command sends what you typed, with the skill attached, so the transcript shows `/fix-issue 42` and the skill as a chip. The model gets the skill's instructions with the arguments filled in, in place of the raw text OpenCode would attach:

| Placeholder                               | Replaced with                                                              |
| ----------------------------------------- | -------------------------------------------------------------------------- |
| `$ARGUMENTS`                              | Everything typed after the command                                         |
| `$ARGUMENTS[0]`, `$0`, `$1`, ...          | One argument, counting from 0. Quotes group words: `/fix "two words" next` |
| `$name`                                   | The argument at that position in the skill's `arguments` list              |
| `${SKILL_DIR}`, `${CLAUDE_SKILL_DIR}`     | The skill's folder                                                         |
| `${PROJECT_DIR}`, `${CLAUDE_PROJECT_DIR}` | The project folder                                                         |
| `${SESSION_ID}`, `${CLAUDE_SESSION_ID}`   | The session's ID                                                           |

- `\$` keeps a literal dollar sign. Any other `$word`, such as `$HOME` in a shell example, is left as it is.
- If a skill has no argument placeholder and you typed arguments, they are added at the end as `ARGUMENTS: ...`.
- `argument-hint` is shown before the description in the command list.
- `user-invocable: false` gives the skill no command; the model can still load it.
- If another command already has the name, such as OpenCode's `/init` and `/review` or a command from config, that command keeps it and the skill gets none. This is reported once in the log.
- The terminal UI has commands of its own that the server doesn't list, such as `/debug`, `/status`, `/skills` and `/diff`. A skill with one of those names gets no command either, and this is reported once. The names are kept in `src/shared/tui-commands.ts`; check them after upgrading OpenCode.

## Shell commands in skills

A skill can ask for command output to be put in its text before the model reads it, the way Claude Code does:

````markdown
Current branch: !`git branch --show-current`

```!
git status --short
git log -5 --oneline
```
````

- `` !`command` `` is replaced by the command's output, and a block opened with ` ```! ` by the output of its lines. Ordinary code blocks are examples and are left alone.
- This happens both when you run `/skill-name` and when the model loads the skill itself. Arguments are filled in first, so `` !`git show $0` `` works.
- Each command needs the same permission as OpenCode's shell tool (`shell`), so your `permissions` rules apply and OpenCode asks you when they say to ask. A command line is checked as its separate commands: `git status && rm -rf build` is checked as `git status` and `rm -rf build`, so an allow rule for `git *` does not let the `rm` through, and a deny rule for `rm *` still stops it. Commands inside `$(...)` and backticks are checked too, and a wrapped command such as `sudo rm x` is checked at every word, so a deny rule still matches and anything unclear is asked about. Commands passed as text to `bash -c` or `eval`, and redirection targets, are not looked into: allow those only if you trust every skill that may use them.
- Commands run one after another in the project folder, with `bash` (or `pwsh` when the skill sets `shell: powershell`) and no input. Each may run for `shellTimeoutMs` (30 seconds by default), and at most `shellMaxOutputChars` (10,000) of its output is kept.
- A command that is refused, can't start, exits with an error or runs out of time stops the skill. With `/skill-name` you get the error; when the model loaded the skill, it is told the skill was not loaded and why.
- Turn this off with `shellCommands: false`. Commands are then not run, and each placeholder says so.

## Skills that run as a subagent

A skill with `context: fork` runs in a session of its own, which starts with only the skill's text (arguments and command output filled in), not the conversation:

- `agent` picks the OpenCode agent: Claude Code's `general-purpose` (the default) is OpenCode's `general`; `explore`, `plan` and your own agents work by name.
- `model` picks the model as `provider/model` or `provider/model#variant`. Without it, or with a value that has no `/` (such as `inherit` or a Claude Code model alias), the subagent uses the session's model. `model` only applies to these skills; on any other skill it is reported and ignored.
- `disallowed-tools` are denied in the subagent's session, and `allowed-tools` pre-approve there, as described below. The session that ran the skill is not limited.
- **In the background** (the default): the subagent is a child of your session, `/skill-name` returns at once, and when the subagent finishes OpenCode delivers its answer to your session as a `<background-result>` and wakes it. When the model loads such a skill, the tool says the skill is running and the result follows the same way.
- **`background: false`**: the subagent runs as a separate session and is waited for. Its answer comes back as a message for `/skill-name`, labelled with the start of the answer in the terminal UI, or as the tool's result when the model loaded the skill.

## Effort

A skill's `effort` (`low`, `medium`, `high`, `xhigh` or `max`) applies from when the skill is loaded until your next message or command, and in the session of a skill that runs as a subagent. The plugin applies it the way OpenCode applies a model variant: when the session's model has a variant with that name, such as `high`, that variant's settings (for example `reasoningEffort`) go into each request; the model's own variant setting is otherwise unchanged.

A model without a variant of that name, or whose variant changes the request body (some local models switch thinking that way), is left as it is, and this is reported once per session. `/skill doctor` lists each skill's effort.

## Tool limits per skill

A skill's `allowed-tools` and `disallowed-tools` apply from when it is loaded, by the model or with `/skill-name`, until your next message or command:

- **`allowed-tools`** approves those uses without asking, the way Claude Code pre-approves them. It only turns an `ask` into `allow`: a `deny` rule in your config still wins, and tools it doesn't name keep their usual rules.
- **`disallowed-tools`** denies those uses, even if your config allows them, and a tool the skill disallows entirely is also taken out of the model's tool list.

Rules use Claude Code's tool names, mapped to OpenCode's permission actions:

| In the skill                                 | OpenCode action         |
| -------------------------------------------- | ----------------------- |
| `Read`                                       | `read`                  |
| `Write`, `Edit`, `MultiEdit`, `NotebookEdit` | `edit`                  |
| `Bash`                                       | `shell`                 |
| `Grep`, `Glob`                               | `grep`, `glob`          |
| `WebFetch`, `WebSearch`                      | `webfetch`, `websearch` |
| `Task`, `Agent`                              | `subagent`              |
| `Skill`                                      | `skill`                 |
| `TodoWrite`, `AskUserQuestion`               | `todo`, `question`      |

`Bash(git log:*)` covers commands starting with `git log`, and `Read(src/**)` covers files under `src`. `WebFetch(domain:example.com)` covers every URL on that host, and `WebFetch(https://example.com/docs/*)` the URLs it matches. OpenCode's own action names work too. A name the plugin doesn't know, such as an MCP tool's, is checked as an OpenCode action of that name and reported once in the log.

These limits work through OpenCode's permission checks, so they also cover tools the model reaches through Code Mode. That includes fetching: since OpenCode 2.7 the model fetches URLs with `fetch()` inside Code Mode, and each fetch is checked as `webfetch`. Disallowing `WebFetch` therefore denies every fetch, but leaves Code Mode in the tool list.

## Skill hooks

A skill's `hooks`, in Claude Code's format, run from when the skill is loaded until the session ends (in a subagent skill's own session, for those):

```yaml
hooks:
  PreToolUse:
    - matcher: "Bash|Write"
      hooks:
        - type: command
          command: ./scripts/check.sh
          timeout: 30
```

- **Events.** `PreToolUse` (before a tool: exit code 2 stops it, and its error output tells the model why), `PostToolUse` (after a tool: what a hook that exits with 2 prints to its error output is added to the result), `UserPromptSubmit` (what the hook prints is added to the prompt in a `<hook-context>` block, which shows under your message) and `Stop` (before the session goes idle: exit code 2 keeps it going with the reason, at most three times in a row). Other events are reported and don't run.
- **Matchers** are regular expressions on Claude Code's tool names (`Bash`, `Edit`, `Write`, `Read`, `Grep`, `Glob`, `WebSearch`, `Task`, `Skill`, `TodoWrite`) or OpenCode's own; none, empty or `*` matches every tool. `WebFetch` matches nothing: since OpenCode 2.7 fetches run inside Code Mode's `execute` tool, which a matcher can name instead.
- **Commands** get the event as JSON on their input, with Claude Code's field names (`session_id`, `cwd`, `hook_event_name`, `tool_name`, `tool_input`, `tool_response`, `prompt`), run in the project folder with `CLAUDE_PROJECT_DIR` set, for at most their `timeout` in seconds (60 by default), and each needs OpenCode's `shell` permission, checked part by part like the skill's own commands.
- A hook that isn't allowed, can't start or exits with an error other than 2 is reported in the log and doesn't block anything.

## The skill list's size

OpenCode tells the model about every skill it may load, with each skill's description, on every model call. With many skills that list grows without limit. Before each call, this plugin rewrites it the way Claude Code keeps its own in check:

- A skill's `when_to_use` is added to its description, as `When to use: ...`.
- Each description, `when_to_use` included, is cut to `listMaxDescriptionChars` (1,536 by default).
- When all the descriptions together are longer than `listBudgetChars` (8,000 by default, about 1% of a 200,000-token context), the least-used skills lose their descriptions first, until the rest fit. Their IDs and names stay in the list, so the model can still load them, and `/skill-name` still works.

Uses are counted when the model loads a skill and when you run `/skill-name`, and the counts are kept in the plugin's storage across restarts. A list the plugin can't read, for example after OpenCode changes its format, is left as it is.

## More skill folders, and `paths`

- **Subfolders.** When a tool reads, writes, edits, globs or greps a file, the skill folders (`.claude/skills`, `.agents/skills`, `.opencode/skills`) of each subfolder between that file and the project are read, once each, as Claude Code does. Their skills are named after the subfolder: `apps/web/.claude/skills/deploy` becomes `apps/web:deploy`, with the command `/apps/web:deploy`. OpenCode tells the model about them as they appear.
- **Company-managed skills.** Skills in `managedSkillFolders` (by default Claude Code's managed folder: `/etc/claude-code/.claude/skills` on Linux, `/Library/Application Support/ClaudeCode/.claude/skills` on macOS, `C:\Program Files\ClaudeCode\.claude\skills` on Windows) win over any other skill with the same ID: their text is what the model loads, `/skill-name` runs, and the list shows.
- **`paths`.** A skill with `paths` (glob patterns relative to the project, such as `src/**/*.ts`) is left out of the model's list of skills until the session has used a matching file. `/skill-name` works at any time.

The list budget, the `paths` filter and managed skills' names and descriptions apply to the skill list in the system prompt and to the updates OpenCode adds when skills appear or change later in a session, such as subfolder skills. The budget counts each skill once across all of them.

## Web skills

OpenCode can load skills from a URL in its `skills` config, but refreshes one only when its `version` changes and checks no digests. List web skill indexes in `remoteSkills` instead, and the plugin keeps them fresh:

```jsonc
{
  "plugins": [
    { "package": "./packages/plugins/skills", "options": { "remoteSkills": ["https://skills.example.com/team"] } },
  ],
}
```

- The index is `<url>/index.json`, in OpenCode's format: `{ "skills": [{ "name": "deploy", "version": "2", "files": ["SKILL.md", "scripts/run.sh"] }] }`, with each file at `<url>/<name>/<file>`.
- A file can carry a sha256: `{ "path": "SKILL.md", "sha256": "<hex>" }` in `files`, or `"sha256": { "SKILL.md": "<hex>" }` on the skill. A skill whose file doesn't match is not installed, or keeps its last good copy, and this is reported.
- Checked when OpenCode starts and every `remoteRefreshMinutes` (60), in the background. ETags avoid downloading unchanged files again, and a skill without a `version` is still updated when a file changes.
- A skill is skipped when its name or a file path could leave its folder, a file is on another site, it has no `SKILL.md` or `<name>.md`, it has more than 100 files, or a file is larger than `remoteMaxFileBytes` (1,000,000). Redirects are refused.
- Files are kept in `$XDG_CACHE_HOME/opencode/skills-plugin` (`~/.cache/...` by default), and a skill's new files replace its old ones all at once.
- A skill with the same ID from a config folder wins over a web skill.

## Checking skills

`/skill doctor` reports on every skill OpenCode has, in the session. In the terminal UI the transcript shows a one-line summary ("/skill doctor: 18 skills, 2 to look at, ~657 tokens listed"); the full report goes to the model:

- the fields it sets that are not applied, values of the wrong kind, unknown fields, tool rules the plugin doesn't know, and `model` without `context: fork`;
- whether the model is offered it (no description, `disable-model-invocation`, `paths`), whether it has a `/command` or another command took the name, whether it runs as a subagent, and whether a company-managed skill replaces it;
- what it costs: its share of the skill list and its size when loaded, in estimated tokens, the list's total against `listBudgetChars`, and which skills lose their description to stay within it.

## The skills page in the terminal UI

`/skill-doctor` (also in the command palette as "Skills doctor") opens a page with the same report, readable in full:

- The totals at the top, then every skill, with `!` before those with something to look at.
- Under the list, the selected skill's file, description, how it was installed, how it is offered and run, its size, and its problems.
- `↑`/`↓` (or `k`/`j`) select, `u` updates and `x` removes a skill `/skill` installed (`x` twice, to confirm), `r` reads the report again, and `esc` goes back. The page updates by itself when skills change.

The page reads the server part of the plugin, so it shows the server's skills.

## Installing skills

The command is `/skill`, not `/skills`, because the terminal UI's own `/skills` opens its skill picker.

`/skill` puts skills into a folder OpenCode already reads, so they work even without this plugin:

```
/skill install <git URL | index URL | folder> [--user] [--skill <name>]
/skill list
/skill update [name]
/skill remove <name> [--user]
```

- **Sources.** A git repository (cloned with `git clone --depth 1`, without a shell), a web skill index (a URL ending in `/index.json` or `/`, with the same checks as web skills, sha256 included), or a folder on this machine. A source that is itself a skill folder (it has `SKILL.md`) installs that skill; otherwise the skill folders in `skills/`, `.claude/skills/`, `.agents/skills/`, `.opencode/skills/` and the source's top level are installed. `--skill <name>` installs only that one.
- **Where.** `.opencode/skills/<name>` in the project, or with `--user` in your OpenCode config folder (`$OPENCODE_CONFIG_DIR`, or `~/.config/opencode`), under `skills/<name>`. OpenCode picks new skills up a moment later.
- **What it touches.** Installed skills are recorded in `.skills-installed.json` in that folder. `/skill` never overwrites or removes a skill it didn't install, and `update` reinstalls from the recorded source. A skill's new files replace its old ones all at once, without `.git`.
- The result is posted in the session. The terminal UI shows such a message as a one-line label, so the label says what happened ("/skill install: installed deploy, lint"); the model gets the full reply and can tell you more.

## Skills after compaction

When OpenCode summarizes a long conversation, the instructions of skills used earlier are no longer in what the model sees. Before each model call, the plugin checks whether each skill used in the session is still in the conversation; once a summary has replaced it, the skill's text, as the model was given it (arguments and command output included), is added to the system prompt again:

- Most recently used first, up to `keepSkillChars` per skill (20,000, about 5,000 tokens) and `keepSkillsTotalChars` in all (100,000, about 25,000 tokens), Claude Code's limits.
- What each session used is kept in the plugin's storage, so it is brought back after a restart too. Each skill keeps only as much text as could be attached again; the 200 most recently used sessions are kept, and sessions unused for 30 days are forgotten. Set `keepSkillChars` to `0` to turn this off.
- A skill in the most recent turns, which OpenCode keeps word for word next to the summary, is still visible to the model, so it isn't attached a second time.

## Options

| Option                    | Default                      | Meaning                                                                                      |
| ------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------- |
| `warnUnapplied`           | `true`                       | Log, once per skill, the fields it sets that are not applied                                 |
| `shellCommands`           | `true`                       | Run the shell commands in skills                                                             |
| `shellTimeoutMs`          | `30000`                      | How long one skill command may run (1,000 to 600,000)                                        |
| `shellMaxOutputChars`     | `10000`                      | Longest output kept from one skill command (100 to 200,000)                                  |
| `listMaxDescriptionChars` | `1536`                       | Longest description one skill has in the model's list, `when_to_use` included (50 to 10,000) |
| `listBudgetChars`         | `8000`                       | Most characters all descriptions in the list may take together (500 to 1,000,000)            |
| `keepSkillChars`          | `20000`                      | Most characters of one skill attached again after compaction; `0` turns this off             |
| `keepSkillsTotalChars`    | `100000`                     | Most characters of all skills attached again after compaction                                |
| `managedSkillFolders`     | Claude Code's managed folder | Company-managed skill folders, whose skills win over any other with the same ID              |
| `remoteSkills`            | `[]`                         | Web skill index URLs (`http://` or `https://`) to load and keep fresh                        |
| `remoteRefreshMinutes`    | `60`                         | How often web skills are checked (1 to 10,080)                                               |
| `remoteMaxFileBytes`      | `1000000`                    | Largest file a web skill, or a skill installed from an index, may have                       |

An unknown option, a value out of range, or a `remoteSkills` entry that is not an `http(s)` URL turns the plugin off with a warning, so a typo is noticed.

## Development

```sh
bun test            # unit tests
bun typecheck       # bun check
bun run typecheck:tsc
```

`docs/spike/` holds the SK-0 spike: a probe plugin, a fake model and a driver for checking hooks against a real server.
