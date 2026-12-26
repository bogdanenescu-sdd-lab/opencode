# @sdd/stack-dotnet

A stack for the project tool, `sdd-stack`: ASP.NET Core minimal APIs on .NET 10 (LTS) with EF Core, a React web UI (Vite,
TypeScript) in `web/`, PostgreSQL and Keycloak (ST-3 in [sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)), on
top of the shared [web base](../sdd-stack-web-base/README.md).

```sh
sdd-stack init --profile dotnet --name "Leave requests" --package Acme.Leave
```

`--package` is the root namespace. Slices are PascalCase: the specification `02_specs/output/Orders.md` is the slice
`Orders`, in `app/src/Api/Features/Orders` and `web/src/features/Orders`.

| Path | What |
|---|---|
| `profile.yaml` | `extends: web-base`, then the back end: gate lists per task kind, the `dotnet` and npm commands, slice roots and the layout of `app/` and `web/`, the `dotnet` gate, EF Core migrations, the `.trx` reader and Cobertura coverage, C# limits, switched-off tests and warnings, the commands the worker agent may run. |
| `profile/rules.md`, `profile/rules/*.md` | The always-on rules and the topics: back end, UI, database, identity, scaffold, stack. The UI, database and identity rules replace the base's. |
| `profile/ArchitectureTests.cs`, `profile/SLICE-LAYOUT.md` | The NetArchTest rules (slices, layers, no framework in the domain, persistence and identity at the edge) and the layout; the scaffold task installs the tests, locked from then on. |

**What the engine adds for it** (sdd-stack/differences.md, ST-3): the `dotnet` gate (central package management,
one target framework, lock files that agree with the versions), the `.trx` reporter, Cobertura in the `coverage` gate,
NuGet in the `pinned` gate, and `ignore`/`mutable` in the `migrations` gate for EF Core's designer files and snapshot.

**Gates.** Back-end tasks run, besides the base's: layout, format (`dotnet format`, applied first), compile, the
tests, `arch`, the `dotnet` gate, the .NET security analyzers (`sast`), the suite and changed-line coverage; UI tasks
the UI's `check` script; phase gates the full build, the vulnerability audit (`dotnet list package --vulnerable` and
`npm audit`) and an SBOM (CycloneDX). Preflight checks for a .NET 10 SDK.

**Tests** run on Microsoft.Testing.Platform (`global.json`, at the root of the repository), writing `app/TestResults/results.trx` and, for the
suite, `app/TestResults/coverage.cobertura.xml`. They reach PostgreSQL (Npgsql reads `PGHOST`... itself) and Keycloak
through the web base's variables; the `suite` and `full` commands first load the realm files.

**Versions** (current on 2026-12-06): SDK 10.0.401, ASP.NET Core and EF Core 10.0.15, Npgsql EF 10.0.4, xunit.v3
4.0.4, NetArchTest.Rules 1.3.2, dotnet-ef 10.0.15, CycloneDX 6.3.2.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
