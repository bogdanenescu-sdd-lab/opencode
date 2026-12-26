# Plan mode

An OpenCode plugin that lets the model enter Plan mode itself and leave it once you approve its plan. It has no options.

OpenCode's built-in `plan` agent is read-only, but only you can switch to it and back. This plugin adds two tools:

| Tool         | Offered to                | What it does                                                                                                                                                                                                                                                                                                                     |
| ------------ | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enter_plan` | every agent except `plan` | Takes an optional one-sentence `reason`. Switches the session to the `plan` agent and remembers the agent it came from. Called from `plan`, it only answers that you are already in Plan mode.                                                                                                                                   |
| `exit_plan`  | the `plan` agent only     | Takes the complete `plan` in Markdown and shows it to you with **Approve plan** or **Keep planning**. Approving switches back to the remembered agent (`build` if you switched to Plan yourself) and clears the stored agent. Anything you type instead is sent back to the model as feedback, and the model stays in Plan mode. |

The approval uses the built-in `question` tool, so it looks and behaves like any other question, including your `question` permission rules. Both tools stay on the native tool list and are not offered inside Code Mode programs.

## Install

This fork's release includes it: [`install-sdd.sh` or `install-sdd.ps1`](../../../INSTALL-SDD.md) puts it in `~/.config/opencode/plugins/sdd-plan-mode`, which OpenCode loads on its own. To turn it off there, add `"-opencode.plan-mode"` to `plugins` in your config.

Without the release, add it from Git:

```sh
opencode plugin add 'git+https://github.com/bogdanenescu-sdd-lab/opencode.git#path:packages/plugins/plan-mode'
```

For local development, add the directory to `plugins` in the project's `opencode.jsonc`:

```jsonc
{
  "plugins": ["./packages/plugins/plan-mode"],
}
```

## How it extends OpenCode

The plugin changes no OpenCode source. While it is loaded it:

- rewrites the `plan` agent's instructions, replacing "you remain in Plan mode until the user switches agents" with an instruction to call `exit_plan`;
- adds a deny rule for `exit_plan` to every agent except `plan`, and for `enter_plan` to `plan`, so each agent only sees the tool that applies to it;
- stores the agent to return to under `planMode` in the session's metadata, so it survives a restart.

Agents added by other plugins after this one don't get the deny rule, so they see both tools. `exit_plan` refuses outside the `plan` agent, so the extra tool never changes anything.

## Layout

Each feature is a vertical slice with its own domain logic, use case and adapter:

```text
index.ts                         entry point: connects the features
src/shared/plan-state.ts         agent and tool names, metadata read/write
src/shared/plan-session.ts       port + adapter over OpenCode's session API
src/features/enter-plan/         enter_plan tool
src/features/exit-plan/          exit_plan tool, approval question, decision
src/features/plan-instructions/  runtime rewrite of the plan agent's instructions
src/features/tool-visibility/    per-agent deny rules
test/memory-session.ts           in-memory session port for use-case tests
```

## Development

```sh
bun test
bun typecheck
```

The use-case tests run against an in-memory session, because OpenCode's session API only exists inside a running OpenCode host.
