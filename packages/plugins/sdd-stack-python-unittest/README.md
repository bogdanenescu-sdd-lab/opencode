# @sdd/stack-python-unittest

A stack for the project tool, `sdd-stack`: plain Python 3.9 or later with the standard library's `unittest`
(standard library first; a new dependency is pinned to an exact version). Ported from gen-harness 1.14.2's
`python-unittest` profile (HX-12 in [sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)). It is the small stack:
the engine's own end-to-end fixture and the real-model evaluation ([sdd-eval](../sdd-eval/README.md)) use it.

```sh
sdd-stack init --profile python-unittest --name "My project" --package myproject
```

| Path | What |
|---|---|
| `profile.yaml` | The tests and suite commands (`python3 -m unittest`), how their output is read, the gate lists per task kind, the 300-line limit for `.py` files, what counts as a placeholder or a switched-off test, the commands the worker agent may run. |
| `profile/rules.md`, `profile/rules/tests.md` | The stack's rules, copied into the project's `_reference/`. |
| `profile/rules/pipelines.md` | The pipeline rules every stack shares (the same file as in `sdd-stack-generic`). |

**Gates.** Code tasks run scope, locked, nostub, size, secrets, pinned, hastests and tests; a test-first task's tests
must fail first (`red`); a phase gate runs the whole suite; pipeline tasks write only `.gitlab-ci.yml` and `ci/**` and
pass the `cipipeline` gate. Test files and everything under `tests/` of finished work are protected. Preflight checks
for Python 3.9 or later.

The worker agent may run `python3 -m unittest`, `git status`, `git diff` and `ls` (`adapters.opencode.shell`), the
commands gen-harness allowed Claude Code. Slice boundaries are off: set `backlog_rules.slices.enabled: true`,
`catalog.slice_imports.root`, and add the `slices` gate to the `code` list.

How a stack package is built: [sdd-stack-generic](../sdd-stack-generic/README.md).

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
