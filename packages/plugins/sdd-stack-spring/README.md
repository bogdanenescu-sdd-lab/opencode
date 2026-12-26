# @sdd/stack-spring

A stack for the project tool, `sdd-stack`: Spring Boot (Java 25, Maven) with a React web UI (Vite, TypeScript) in `web/`,
PostgreSQL and Keycloak (ST-2 in [sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)), on top of the shared
[web base](../sdd-stack-web-base/README.md).

```sh
sdd-stack init --profile spring --name "Leave requests" --package com.acme.leave
```

| Path | What |
|---|---|
| `profile.yaml` | `extends: web-base`, then the back end: gate lists per task kind and the gates each kind must run, the Maven and npm commands, slice roots and the layout of `app/` and `web/`, the `stack` gate configured for Spring Boot, JaCoCo coverage, Java limits and switched-off tests, the commands the worker agent may run. |
| `profile/rules.md` | The rules every task gets: vertical slices, dependencies pointing inwards, one stack. |
| `profile/rules/*.md` | Topic rules: back end, UI, database, identity, scaffold, stack. The UI, database and identity rules replace the base's with their Spring forms. |
| `profile/ArchitectureTest.java`, `profile/SLICE-LAYOUT.md` | The ArchUnit rules (slices, layers, no framework in the domain, persistence and security at the edge, controllers in `api`, transactions in `application`) and the slice layout; the scaffold task installs the test, which is locked from then on. The UI boundaries (`dependency-cruiser.cjs`) come from the base. |

**One stack.** The engine's `stack` gate, configured here: the Spring Boot BOM (`spring-boot-dependencies`) imported
once with its version in the property `spring-boot.version`, `spring-boot-maven-plugin` on the same property, no
version written on what the BOM manages, one Spring Boot and one Spring Framework version in the dependency tree, and
neither `spring-boot-starter-parent`, Quarkus, another application server, Keycloak's Spring adapters, Testcontainers
nor Spring Boot's Docker Compose support. No new gate code was needed.

**Gates.** Back-end tasks run, besides the base's: layout, format (Spotless, applied first), compile, the tests,
`arch`, the `stack` gate, SpotBugs (`sast`), the suite and changed-line coverage (JaCoCo); UI tasks the UI's `check`
script; phase gates the full build, a dependency audit (OWASP dependency-check and `npm audit`) and an SBOM
(CycloneDX). A `mutation` command (PIT) is defined for projects that add it to a gate list. Preflight checks Java 25
and Maven 3.9 or later.

**Services.** Tests reach PostgreSQL and Keycloak through the web base's variables (`PGHOST`..., `KEYCLOAK_URL`,
`KEYCLOAK_ADMIN_USER`, `KEYCLOAK_ADMIN_PASSWORD`). The `suite` and `full` commands first load the realm files with
`ci/scripts/keycloak-import.mjs`, and wait while the database or Keycloak cannot be reached.

**Versions.** Spring Boot 4.2.0 (Spring Framework 7.1), Java 25, current on 2026-12-06.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
