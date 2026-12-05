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
| HX-3 | Acquiring the run lock no longer empties `run.lock` first; the process id is written once the lock is held. | gen-harness opened the file for writing before trying the lock, so a runner that was refused erased the holder's process id ([findings.md](findings.md) 7). |
| HX-3 | A backlog task missing a required field (id, title, phase, kind, goal) is refused with `missing field(s) ...`. | gen-harness passed Python's own TypeError text through. |
| HX-3 | `backlog validate` does not yet run the protect, layout, decision and topic checks. | They arrive with their modules (HX-4, HX-5); the backlog fixtures were recorded with them switched off, and are recorded again when they are ported. |
| HX-4 | When a section has more than one malformed list field (Acceptance, Rules, Errors), the problems are reported in that fixed order. | gen-harness reported them in Python's set order, which changes between runs ([findings.md](findings.md) 8). |
| HX-5 | A project's own gate plugins are TypeScript or JavaScript modules exporting `GATES`; Python plugin files are not loaded. The bundled `catalog:` gates are part of the engine (HX-6). | The engine is TypeScript; running Python plugins would bring the Python runtime back. |
| HX-5 | JUnit reports are read with the engine's own strict XML reader instead of Python's `xml.etree`. | No dependency is added; it refuses what `xml.etree` refuses, and the recorded report samples read the same. |
| HX-6 | When a manifest, lock, realm, process or pipeline file does not parse, the message in parentheses after "not valid JSON", "not parseable", "not well-formed XML" or "not valid YAML" is the engine's parser's own wording. | Python's and Bun's parsers word their errors differently; the check's own text, and its verdict, are the same. |
| HX-6 | The `slices` gate (Python projects) reads the source files with `python3` (`src/catalog/python_imports.py`, gen-harness's import walk unchanged); it fails with a clear message when `python3` cannot be run. | Only Python's own parser knows every form of import and refuses what does not parse; a Python project has `python3`, its tests run with it. |
| HX-7 | The containment check also watches every other file of the harness state folder: a file an attempt adds, changes or deletes there is a breach. Not watched: the harness's locks (`.lock`, `run.lock`), its save files (`.state.*.json`) and the background jobs a person starts from the dashboard (`jobs/`). | gen-harness watched only `state.json`, the ledger's line count and `users.json`, so a planted file went unnoticed ([findings.md](findings.md) 2). |
| HX-7 | Worktrees live under `<cache>/sdd-harness/work/` instead of `<cache>/gen-harness/work/`. | The engine's new name. A run interrupted under gen-harness leaves its old worktrees to gen-harness. |
