# Deliberate differences from gen-harness 1.14.2

The port behaves like gen-harness 1.14.2 except where this list says otherwise. The parity checks (EV-B) treat every
other difference as a bug. Each entry names the backlog item that introduced it.

| Item | Difference | Why |
|---|---|---|
| HX-2 | Only the `opencode` adapter exists, besides `fake` for dry runs. `adapters.claude-code`, `adapters.codex` and `adapters.shell` are unknown settings, and `model.adapter` defaults to `opencode`. | Decided: OpenCode is the only worker. |
| HX-2 | `model.name` has no default; every project names its model as `provider/model`. | gen-harness defaulted to a Claude model, which OpenCode would need written as `anthropic/...`. An explicit model keeps runs replayable. |
| HX-2 | The profiles drop their `adapters.claude-code.allowed_tools` lists. | They limited Claude Code's tools. The OpenCode worker agent's permissions do that job (HX-8). |
| HX-2 | An unquoted `yes`, `no`, `on` or `off` in a harness YAML file is refused, with the setting named. | gen-harness (PyYAML, YAML 1.1) read them as true or false; Bun (YAML 1.2) reads them as text. Refusing them means no setting changes meaning silently (spike finding 3). |
| HX-2 | A profile is looked up relative to the project or to the extending profile, then as an installed stack package `sdd-stack-<name>/profile.yaml`; no longer relative to the current working directory. | The working directory made the result depend on where the command was started. Stacks are separate packages (BACKLOG.md). |
| HX-2 | The engine identity is the package version plus the commit of the repository the engine is in (`0.1.0+<commit>`, with `+dirty` when the engine's own files changed). | The engine is no longer a repository of its own. |
| HX-2 | The missing-project message says `sdd-harness init`. | The command's new name. |
