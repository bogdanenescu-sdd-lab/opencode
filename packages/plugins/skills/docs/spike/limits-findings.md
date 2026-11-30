# KL-0 spike: what the known-limits backlog can rely on

Checked on 2026-11-30 against a real OpenCode server built from `sdd-release`, with `probe-limits.ts` loaded next to the skills plugin and `fake-model.ts` logging every request, including its extra body fields.

| Check                                                               | Result | What was seen                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) A request option carries reasoning effort                       | Yes    | Setting it in the `context` hook put `reasoning_effort: "high"` in the OpenAI-compatible request. Per-message effort markers are not an option: OpenCode keeps them only on providers with native per-message updates, and drops markers that disagree with the session's effort.           |
| (b) A command can send just what was typed, with the skill attached | Yes    | `session.prompt({ text: "/greet Ada", skills: [{ id }] , metadata })` produced one user message: OpenCode's raw `<skill_content>` for the skill, then `/greet Ada`. The `context` hook sees it with the metadata, so the plugin can put the filled-in skill text in place of the raw block. |
| (c) A message's text can be rewritten before the model sees it      | Yes    | Replacing the last user message in `context` changed what the model received. Mid-session skill announcements arrive as a user message starting `<system-update>`, with the skill list XML-escaped (seen in SK-8), so they can be rewritten the same way.                                   |
| (d) Hooks for Claude Code's skill `hooks`                           | Yes    | `execute.before` failing with `Tool.Error` stopped the tool and gave the model the message; `execute.after` can read and change results (SK-3); the `prompt` and `experimental.idle` hooks each fired once per turn.                                                                        |

## What this means

- **KL-3**: rewrite `<system-update>` skill lists in the `context` hook with the same budget, `paths` and managed rules as the system prompt's list.
- **KL-4**: send `/skill-name args` with the skill attached and metadata naming it; in `context`, replace the raw block in that message with the filled-in text. The transcript shows what was typed.
- **KL-5**: set the reasoning effort option on requests while a skill with `effort` is active.
- **KL-6**: `PreToolUse` maps to `execute.before` (fail to block), `PostToolUse` to `execute.after`, `UserPromptSubmit` to `prompt`, `Stop` to `experimental.idle`.
