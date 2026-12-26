# @sdd/stack-quarkus-quinoa

A stack for the project tool, `sdd-stack`: Quarkus (Java 21, Maven) with the React web UI built and served by Quinoa,
PostgreSQL and Keycloak; Flowable (processes) and Drools (business rules) when the requirements need them. Ported from
gen-harness 1.14.2's `quarkus-react-pg` (ST-1 in [sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)), on top of
the shared [web base](../sdd-stack-web-base/README.md).

```sh
sdd-stack init --profile quarkus-quinoa --name "Leave requests" --package com.acme.leave
```

| Path | What |
|---|---|
| `profile.yaml` | `extends: web-base`, then the back end: gate lists per task kind and the gates each kind must run, the Maven and npm commands, slice roots and the layout of `app/`, the `stack` gate (one Quarkus, one version per family, no Spring), the BPMN gate, JaCoCo coverage, Java limits and switched-off tests, the commands the worker agent may run. |
| `profile/rules.md` | The rules every task gets: vertical slices, dependencies pointing inwards, one stack. |
| `profile/rules/*.md` | Topic rules: back end, UI, database, identity, scaffold, stack, processes, business rules. The UI, database and identity rules replace the base's with their Quarkus forms. |
| `profile/ArchitectureTest.java`, `profile/SLICE-LAYOUT.md` | The ArchUnit rules and the slice layout; the scaffold task installs the test, which is locked from then on. The UI boundaries (`dependency-cruiser.cjs`) come from the base. |

**Gates.** Back-end tasks run, besides the base's: layout, format (Spotless, applied first), compile, the tests,
`arch`, the `stack` and `bpmn` gates, SpotBugs (`sast`), the suite and changed-line coverage (JaCoCo); UI tasks the
UI's `check` script; phase gates the full build, a dependency audit (OWASP dependency-check and `npm audit`) and an SBOM
(CycloneDX). A `mutation` command (PIT) is defined for projects that add it to a gate list. Preflight checks Java 21 or
25 and Maven 3.9 or later.

**Services.** Tests reach PostgreSQL and Keycloak through the web base's variables (`PGHOST`..., `KEYCLOAK_URL`,
`KEYCLOAK_ADMIN_USER`, `KEYCLOAK_ADMIN_PASSWORD`); Dev Services are off. The `suite` and `full` commands first load the
realm files with `ci/scripts/keycloak-import.mjs`, and wait while the database or Keycloak cannot be reached.

**Versions.** The rules name a set checked against Maven Central on 2026-11-14 in gen-harness: Quarkus platform 3.27.2,
Drools 10.2.0, Flowable 7.1.0, Java 21 (25 accepted). Move them together.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
