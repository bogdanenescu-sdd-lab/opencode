# @sdd/stack-node

A stack for the project tool, `sdd-stack`: Node.js 26 (LTS) with NestJS and TypeScript, a React web UI (Vite), PostgreSQL
(SQL through `pg`, migrations with node-pg-migrate) and Keycloak, in one npm workspace (ST-4 in
[sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)), on top of the shared
[web base](../sdd-stack-web-base/README.md).

```sh
sdd-stack init --profile node --name "Leave requests"
```

| Path | What |
|---|---|
| `profile.yaml` | `extends: web-base`, then the back end: gate lists per task kind, the npm commands, slice roots and the layout of `api/` and `web/`, the npm gate over the whole workspace, node-pg-migrate migrations, Vitest's JUnit report and lcov coverage, Prettier, the commands the worker agent may run. |
| `profile/rules.md`, `profile/rules/*.md` | The always-on rules and the topics: back end, UI, database, identity, scaffold, stack. The UI, database and identity rules replace the base's. |
| `profile/stack/api-dependency-cruiser.cjs`, `profile/SLICE-LAYOUT.md` | The back end's architecture rules as dependency-cruiser rules (slices, layers, a pure domain, use cases without adapters or packages other than `@nestjs/common`, SQL in infrastructure, identity at the edge) and the layout; the scaffold task installs them, locked from then on. The UI's rules come from the base. |

**One stack.** The workspace has one `package-lock.json`, so the engine's `uistack` gate covers the back end too:
NestJS's packages, React's and their companions are each installed once, in one version, and no second HTTP framework,
ORM, query builder or Testcontainers is installed. No new gate code was needed.

**Gates.** Back-end tasks run, besides the base's: layout, format (Prettier, applied first), compile, the tests,
`arch` (dependency-cruiser over `api/` and `web/`), the suite and changed-line coverage (lcov); UI tasks the UI's
`check` script; phase gates the full build, `npm audit` and an SBOM (CycloneDX). Preflight checks npm 11 or later.

**Tests** are Vitest with SWC (NestJS needs the decorator metadata SWC emits), writing `api/test-results/junit.xml`
and `api/coverage/lcov.info`. They reach PostgreSQL (`pg` and node-pg-migrate read `PGHOST`... themselves) and
Keycloak through the web base's variables; the `suite` and `full` commands first load the realm files.

**Versions** (current on 2026-12-06): Node.js 26, npm 12, NestJS 12.6.3, pg 8.23.1, node-pg-migrate 9.0.1, Vitest
5.1.2, TypeScript 6.0.3 (dependency-cruiser cannot read TypeScript 7.0), dependency-cruiser 18.9.0, Prettier 3.10.2,
@cyclonedx/cyclonedx-npm 7.0.1. The full list is in `profile/rules/stack.md`.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
