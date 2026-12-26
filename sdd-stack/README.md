# The project tool (sdd-stack)

`sdd-stack` plans an application from requirements and then builds it, task by task. Planning stages turn submitted
requirements into specifications, decision records and a backlog of small tasks; a person reviews and approves them.
A model then writes each task through OpenCode, and deterministic gates (scope, tests, architecture rules, secrets,
pinned versions, coverage of changed lines, one coherent stack and more) decide whether its work is accepted. The
model's own claims are never consulted. It is the TypeScript port of gen-harness 1.14.2, which it replaces.

## Install

With this fork's OpenCode, from a release after `sdd-v1.13.0`:

```sh
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash -s -- --project
```

On Windows, `-Project` (see [INSTALL-SDD.md](../INSTALL-SDD.md)). Every install brings the OpenCode plugin
([sdd-project](../packages/plugins/sdd-project/README.md): the `/project-*` commands, the project panel); `--project`
adds the command `sdd-stack` next to `opencode` and the engine with its stacks in `~/.opencode/project`. It runs on
OpenCode's own Bun, so nothing else is needed for the tool itself. A later install updates it, with or without the
option; `--uninstall` removes it.

Releases up to `sdd-v1.13.0` named the command `sdd-harness` (and `sdd-v1.7.0` used `--harness` and
`~/.opencode/harness`); install those with their own `install-sdd.sh`. In a project made with one of them, replace
`sdd-harness` with `sdd-stack` and `SDD_HARNESS` with `SDD_STACK` in `.harness/Makefile.inc`.

**What a project needs:** a git repository, the toolchain of its stack (each stack's preflight checks it: see the
stack's README), and a model: any model `opencode models` lists, given with `--model <provider>/<model>` or taken
from OpenCode's configuration. The tool names no model of its own.

## Use it from inside OpenCode

Start `opencode` in the project folder.

1. `/project-init <stack> <name> [--package <package>]` starts a project there (`/project-adopt` brings in an existing
   one). It also writes the `project-analyst` agent into the project.
2. Switch to the `project-analyst` agent and tell it what the application must do. It asks questions and writes the
   submissions into `01_requirements/input/business/` and `technical/`; it cannot change anything else.
3. `/project-plan` runs the planning stages in the background: requirements, specifications, backlog.
4. `/project-approve` lists the documents; review them, then `/project-approve [<file> ...] --by <your name>`.
5. `/project-run` builds the backlog in the background; it goes on when the session ends. `/project-stop` stops it.
6. Follow it in the sidebar's project panel, `/project-doctor`, or the dashboard (`/project-ui`). A blocked task runs
   again after `/project-unblock <ID>`; changed rules wait for `/project-approve rules --by <your name>`, and with
   phase sign-off on, the next phase waits for `/project-signoff <phase> --by <your name>`.

Every command: [sdd-project](../packages/plugins/sdd-project/README.md).

## Use it from a terminal

```sh
sdd-stack profiles                                          # the installed stacks
sdd-stack init --profile quarkus-quinoa --name "Leave requests" --package com.acme.leave
sdd-stack adopt . --profile python-unittest --name "Calculator"   # an existing project instead
# write submissions in 01_requirements/input/business/ and technical/ (or submit them in `sdd-stack ui`)
sdd-stack stages                                            # plan: requirements, specs, backlog
sdd-stack documents && sdd-stack approve --by "Your Name"   # review, then approve
sdd-stack run                                               # build
sdd-stack status --cost
sdd-stack ui                                                # the dashboard in a browser
```

A new project starts with specifications that must be approved before their tasks run
(`trace.require_approved: true`) and spending limits of 10 USD per task and 100 USD per run (`budget`), in its
`.harness/project.yaml`. Every command and setting: the engine's [README](../packages/plugins/sdd-stack/README.md) and
its [defaults/engine.yaml](../packages/plugins/sdd-stack/defaults/engine.yaml).

## What it does

- **Plans:** three planning stages, each a model run accepted only by gates (only its own folder written, every
  document in its fixed format, nothing upstream left uncovered, a backlog that passes every backlog rule). The output
  is committed as a draft for a person to approve. Requirements submitted during a build are taken in and the plan
  updated after the current task.
- **Builds:** each task in its own git worktree, with an escalation ladder (implement, fix, diagnose with a fresh
  start, split into smaller tasks) and a fixed set of gates per task kind. A green task is one commit with an evidence
  record; every step goes into a hash-chained ledger.
- **Protects:** rules change only with a person's approval; tests of finished work, the planning documents and the
  tool's state cannot be changed by a task; an attempt that writes outside its checkout is stopped; gates (optionally
  the model too) can run in a sandbox with a filtered environment.
- **Adopts:** an existing project is assessed against the stack's rules, and the roadmap is filed as submissions.
- **Reports and shares:** costs and tokens by task, kind, step and model; a web dashboard with accounts and roles;
  CI (GitLab or GitHub) after each task; team work through a shared repository's inbox branch.

## Stacks

| Profile | What |
|---|---|
| `quarkus-quinoa` | Quarkus (Java 21, Maven) with the React UI through Quinoa; Flowable and Drools when needed |
| `spring` | Spring Boot (Java 25, Maven) with a React UI |
| `dotnet` | ASP.NET Core on .NET 10 with EF Core and a React UI |
| `node` | NestJS (TypeScript) on Node.js 26 in an npm workspace with the React UI |
| `python-unittest` | Plain Python with unittest: the small test stack |
| `generic` | No stack knowledge: the base for a new stack ([adding a stack](../packages/plugins/sdd-stack-generic/README.md)) |
| `web-base` | What the four web stacks share: PostgreSQL, Keycloak, React ([its environment](../packages/plugins/sdd-stack-web-base/README.md)); not a stack on its own |

The web stacks' tests use the PostgreSQL and Keycloak of the environment (`PGHOST`..., `KEYCLOAK_URL`), never
containers they start.

## More

[BACKLOG.md](BACKLOG.md) (the plan and its decisions), [differences.md](differences.md) (where the port behaves
differently from gen-harness, and why), [findings.md](findings.md) (gen-harness's own problems found on the way),
[sdd-eval](../packages/plugins/sdd-eval/README.md) (how the tool is evaluated).
