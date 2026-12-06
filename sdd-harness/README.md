# SDD build harness

The harness builds an application from a backlog of small tasks. A model writes each task through OpenCode;
deterministic gates (scope, tests, architecture rules, secrets, pinned versions, coverage, one coherent stack and
more) decide whether its work is accepted. Planning stages turn submitted requirements into specifications and the
backlog, and a person approves each before it is built. It is the TypeScript port of gen-harness 1.14.2.

## Install

With this fork's OpenCode, from a release that includes it:

```sh
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash -s -- --project
```

On Windows, `-Project` (see [INSTALL-SDD.md](../INSTALL-SDD.md)). This adds the project tool: the command
`sdd-harness` next to `opencode`, and the engine with its stacks in `~/.opencode/project` (`--harness` and
`~/.opencode/harness` in `sdd-v1.7.0`; a later install moves it). It runs on OpenCode's own Bun, so nothing else
is needed. A later install updates it; `--uninstall` removes it.

## Use

```sh
sdd-harness profiles                                         # the installed stacks
sdd-harness init --profile quarkus-quinoa --name "Leave requests" --package com.acme.leave
sdd-harness adopt . --profile python-unittest --name "Calculator"   # an existing project instead
sdd-harness stages && sdd-harness run                        # plan, then build
sdd-harness status --cost
```

Every command and setting: the engine's [README](../packages/plugins/sdd-harness-engine/README.md) and its
[defaults/engine.yaml](../packages/plugins/sdd-harness-engine/defaults/engine.yaml).

## Stacks

| Profile | What |
|---|---|
| `quarkus-quinoa` | Quarkus (Java, Maven) with the React UI through Quinoa; Flowable and Drools when needed |
| `spring` | Spring Boot (Java, Maven) |
| `dotnet` | ASP.NET Core on .NET 10 with EF Core |
| `node` | NestJS (TypeScript) in an npm workspace with the React UI |
| `python-unittest` | Plain Python with unittest: the small test stack |
| `generic` | No stack knowledge: the base for a new stack ([adding a stack](../packages/plugins/sdd-stack-generic/README.md)) |
| `web-base` | What the four web stacks share: PostgreSQL, Keycloak, React ([its environment](../packages/plugins/sdd-stack-web-base/README.md)) |

The web stacks' tests use the PostgreSQL and Keycloak of the environment (`PGHOST`..., `KEYCLOAK_URL`), never
containers they start.

## More

[BACKLOG.md](BACKLOG.md) (the plan and its decisions), [differences.md](differences.md) (where the port behaves
differently from gen-harness, and why), [findings.md](findings.md) (gen-harness's own problems found on the way).
