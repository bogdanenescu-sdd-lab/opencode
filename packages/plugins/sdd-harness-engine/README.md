# @sdd/harness-engine

The SDD build harness engine: it builds a backlog of small tasks with a model and accepts a task only when
deterministic gates pass. It is being ported from gen-harness 1.14.2 one module at a time; the plan is in
[sdd-harness/BACKLOG.md](../../../sdd-harness/BACKLOG.md), and every deliberate difference from gen-harness is listed
in [sdd-harness/differences.md](../../../sdd-harness/differences.md).

It doesn't depend on OpenCode; the `@sdd/project` plugin drives it. The model always runs through OpenCode
(`opencode run`), one separate process per attempt.

## Command line

```sh
sdd-harness version                    # the engine's version and commit
sdd-harness profiles                   # the installed stacks (sdd-stack-* packages next to this one)
sdd-harness documents                  # the requirement, specification and decision documents, approved or draft
sdd-harness approve [FILE ...] --by NAME   # a person approves them
sdd-harness config [--json]            # the effective configuration of the project in the current folder
sdd-harness --project DIR config       # ... of another project
sdd-harness status [--cost | --json]   # where the run stands; --json feeds the project panel in OpenCode's terminal
sdd-harness ui [--port 8787] [--no-open] [--read-only]   # the project's dashboard in a browser (src/dashboard)
sdd-harness users list | add NAME [--role approver] | remove NAME   # the dashboard's accounts; one makes it ask for a login
```

The dashboard answers only on this machine unless `--host` says otherwise; then actions are off unless
`--allow-remote-actions` is given, it answers only to this machine's addresses and the names given with `--host-name`,
and with accounts it should be served over HTTPS (`--tls-cert`, `--tls-key`).

## Configuration

Engine defaults ([defaults/engine.yaml](defaults/engine.yaml), which is also the schema), then the stack profile,
then the project's `.harness/project.yaml`. Mappings merge, other values replace, and a key ending in `+` appends to
a list. A profile is a path relative to the project, or the name of an installed stack: `generic`
([sdd-stack-generic](../sdd-stack-generic/README.md), which also explains how to add a stack), `python-unittest`
([sdd-stack-python-unittest](../sdd-stack-python-unittest/README.md)), `web-base`, the shared base of the web stacks
([sdd-stack-web-base](../sdd-stack-web-base/README.md)), `quarkus-quinoa`
([sdd-stack-quarkus-quinoa](../sdd-stack-quarkus-quinoa/README.md)), `spring`
([sdd-stack-spring](../sdd-stack-spring/README.md)), `dotnet` ([sdd-stack-dotnet](../sdd-stack-dotnet/README.md)), or `node`
([sdd-stack-node](../sdd-stack-node/README.md)).

## Tests

`bun test`. The configuration fixtures in `test/fixtures/config` were recorded from gen-harness 1.14.2 with
`script/record-config-baseline.py`; the port must produce exactly the same configuration and refuse the broken
fixtures with the same message.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
