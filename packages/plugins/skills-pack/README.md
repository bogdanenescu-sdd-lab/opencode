# Skills pack

Adds seven general software-engineering skills to OpenCode, whose own built-in skills (such as `opencode` and `report`) are about OpenCode itself. They are original texts written for this pack, they work with any model, and they don't need the `skills` plugin. The texts are bundled in the plugin; nothing is downloaded.

| Skill             | What it does                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `code-review`     | Reviews a diff, commit, branch or pull request for bugs, regressions, security problems and missing tests |
| `security-review` | Looks for exploitable vulnerabilities, tracing each from attacker input to the dangerous use              |
| `simplify`        | Simplifies recently changed code without changing its behaviour                                           |
| `debug-issue`     | Reproduces a bug, finds the root cause one hypothesis at a time, fixes it and proves the fix              |
| `write-tests`     | Writes tests in the project's style and checks that each one can fail                                     |
| `verify`          | Runs the project's checks and exercises the change before calling it done                                 |
| `refactor`        | Restructures code in small steps that keep the build and tests passing                                    |

The model sees each skill's short description and loads the full text only when a task matches, or when you attach the skill to a prompt.

## Install

This fork's release includes it: [`install-sdd.sh` or `install-sdd.ps1`](../../../INSTALL-SDD.md) puts it in `~/.config/opencode/plugins/sdd-skills-pack`, which OpenCode loads on its own. To give it options there, see [Configuring the plugins](../../../INSTALL-SDD.md#configuring-the-plugins). To turn it off there, add `"-opencode.skills-pack"` to `plugins` in your config.

For local development, add the directory to `plugins` in the project's `opencode.jsonc`:

```jsonc
{
  "plugins": [{ "package": "./packages/plugins/skills-pack" }],
}
```

## Replacing or turning off a skill

- To use your own version of a skill, put a skill with the same ID in `.opencode/skills/<id>/SKILL.md`, `.claude/skills/<id>/SKILL.md` or `.agents/skills/<id>/SKILL.md`. Yours replaces the pack's.
- To turn skills off, list them in `exclude`:

```jsonc
{
  "plugins": [{ "package": "./packages/plugins/skills-pack", "options": { "exclude": ["refactor"] } }],
}
```

`exclude` is the only option. An unknown option turns the pack off with a warning; an unknown name in `exclude` is reported and ignored.

## Development

The skill texts are in `src/skills/*.md` and their descriptions in `src/catalog.ts`. A test checks that every file is registered, that each description says when to use the skill, and that a skill with the same ID is not replaced.

```sh
bun test
bun typecheck
bun run typecheck:tsc
```
