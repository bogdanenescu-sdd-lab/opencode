# SK-0 spike: what the plugin API can do for skills

Checked on 2026-11-30 against a real OpenCode server built from `sdd-release` (`d4133f6c65`), with `probe.ts` loaded as a plugin, `fake-model.ts` standing in for LM Studio, and `drive.ts` sending the prompts. Each change a hook made was confirmed in what the model actually received, not only in the hook's own log.

| Check                                                             | Result | What was seen                                                                                                                                                                                               |
| ----------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) The `context` hook can add to the system prompt               | Yes    | A marker pushed onto `system` reached the model on every call of every session, including a child session.                                                                                                  |
| (b) A plugin command receives its arguments and can send a prompt | Yes    | `/spike-args one two` gave `input.prompt.text = "one two"`; the prompt it sent reached the model.                                                                                                           |
| (c) A plugin can decide a permission                              | Yes    | The `permission` `evaluate` hook turned `allow` into `deny` (the tool failed with `permission.rejected`) and turned a configured `ask` into `allow` (no prompt, the skill loaded).                          |
| (d) A plugin can run a child session and wait for it              | Yes    | `session.create({ parentID, model, permissions })`, `session.prompt`, `session.wait`, then `session.context` read the child's messages; `session.synthetic` gave the result back to the parent.             |
| (e) The `skill` tool's result can be rewritten                    | Yes    | `execute.after` replaced `result.content`; the model received the new content.                                                                                                                              |
| (f) A plugin can change a skill another source added              | **No** | A plugin's `skill.transform` only sees the skills registered before it (`opencode`, `report`, `codemode-agents`). Skills from config folders are added later, so they cannot be updated or hidden this way. |

## What this means for the backlog

- **Reading skills.** Don't re-add skills. Core already loads them. Read `ctx.skill.list()` (which has every skill once loading finishes, with its `path`) and parse each `SKILL.md` for the fields core drops. Config skills load after plugins start, so the list has to be read again on the `skill.updated` event.
- **SK-2, `/skill` commands with arguments.** Possible: one command per skill, which fills in the arguments and sends the result as a prompt.
- **SK-3, `!` commands in skills.** Possible: in the command path (SK-2), and for the model path by rewriting the `skill` tool's result (e).
- **SK-4, `context: fork`.** Possible: a child session with the parent's model, waited for, with the answer handed back as a synthetic message. Without `model`, a child falls back to the default provider, not the parent's model.
- **SK-5, tool limits.** Possible: the `evaluate` hook can allow or deny while a skill is active. A child session's `permissions` ruleset also removes denied tools from the model's tool list entirely, which a fork can use.
- **SK-6 and SK-7, list budget and keeping skills after compaction.** Must go through the `context` hook, rewriting or adding to the system prompt, because of (f). Setting `autoinvoke` from a plugin does not reach config skills.
- **Child sessions and skills.** A `{ action: "skill", resource: "*", effect: "deny" }` rule removes the skill tool and the skill list from the child, so a forked skill cannot start other skills unless allowed.

## Running it again

```sh
bun docs/spike/fake-model.ts 47910 &   # FAKE_LOG=<file> logs every request
# A project with three skills under .opencode/skills (greet, blocked, asked), and an opencode.jsonc with:
#   "plugins": [{ "package": "<a folder whose package.json exports ./server -> probe.ts>" }]
#   "provider": { "lmstudio": { "options": { "baseURL": "http://127.0.0.1:47910/v1" } } }
#   "permissions": [{ "action": "skill", "resource": "asked", "effect": "ask" }]
# Start the server there with SPIKE_LOG=<file> set: opencode serve --port 47911
OPENCODE_URL=http://127.0.0.1:47911 bun docs/spike/drive.ts
```

A plugin entry must be a folder with a `package.json`; a path to a `.ts` file is refused with "configured plugin path must be a directory".
