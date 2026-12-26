# @sdd/stack-web-base

The shared base of the project tool's web stacks: PostgreSQL, Keycloak (OpenID Connect) and a React web UI (Vite,
TypeScript). Taken out of gen-harness 1.14.2's `quarkus-react-pg` profile (ST-0 in
[sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)), so that every web stack (Quarkus with Quinoa, Spring
Boot, .NET, Node) shares one copy. It is not a stack on its own: a stack's profile starts with `extends: web-base`
and adds its back end.

| Path | What |
|---|---|
| `profile.yaml` | The gates the base registers (migrations, realm, UI stack, secrets, pinned versions, the GitLab CI role, coverage of changed lines, at least 80%), their settings that name no folder, limits (250 lines for `.ts` and `.tsx`, 400 for `.sql`) and forbidden patterns for TypeScript and SQL (placeholders, switched-off or focused tests, `@ts-ignore`, `eslint-disable`), the Node.js 26 preflight and the reachability checks, the shared layout roles (`deploy/`, `ci/`, `.gitlab-ci.yml`). |
| `profile/rules/ui.md`, `database.md`, `identity.md` | Topic rules: the React UI, PostgreSQL migrations and tests, Keycloak. A stack replaces one by naming the same destination in its `scaffold.files`. |
| `profile/rules/pipelines.md` | The pipeline rules every stack shares (the same file as in `sdd-stack-generic`). |
| `profile/stack/dependency-cruiser.cjs` | The boundaries between UI features; the scaffold task installs it in the UI folder, where it is locked. |
| `profile/stack/keycloak-import.mjs` | Loads the realm files into Keycloak before the tests. `init` installs it as `ci/scripts/keycloak-import.mjs`, locked; the stack's `suite` and `full` commands and the pipeline run it first. |

## What a stack adds

Every setting that names a folder of the application, because folders differ between stacks:

- `catalog.npm.manifest` and `catalog.npm.lock` (the UI's `package.json` and lock file), `catalog.migrations.dir`,
  `catalog.coverage.lcov` or `catalog.coverage.jacoco`, `catalog.secrets.skip` for the lock file;
- `gates.test_globs`, `gates.reporter`, `gates.commands` (at least `tests`, `suite` and `full`, which wait for the
  database and Keycloak), `model_verify`;
- `backlog_rules`: gate lists per task kind, required gates, slice roots, `slices.shared_paths+` for its migrations
  folder, `always_locked` with the UI's `.dependency-cruiser.cjs`;
- `layout.roles+` and `layout.managed_roots+` for its application folder;
- `adapters.opencode.shell`, `scaffold.ignore+` for its build output, `forbidden_patterns+` for its back-end language,
  `preflight+` for its toolchain, `_reference/rules.md` and its own topic rules.

## The environment

Tests reach PostgreSQL and Keycloak through these variables and never start either themselves (no Testcontainers, no
Dev Services). On a developer machine they point at a local PostgreSQL and Keycloak; in CI at the pipeline's service
containers. Every stack maps them to its own settings.

| Variable | What | When unset |
|---|---|---|
| `PGHOST`, `PGPORT` | The PostgreSQL server | `localhost`, `5432` |
| `PGDATABASE`, `PGUSER`, `PGPASSWORD` | The test database and its account | the stack's defaults |
| `KEYCLOAK_URL` | Keycloak's base URL, e.g. `http://localhost:8080` | `http://localhost:8080` |
| `KEYCLOAK_ADMIN_USER`, `KEYCLOAK_ADMIN_PASSWORD` | An administrator of Keycloak's master realm, for loading the realm files | required when the project has realm files |

**The realm.** `node ci/scripts/keycloak-import.mjs` loads every `deploy/keycloak/*.json` into that Keycloak: a realm
file replaces the realm of the same name, a `dev-*.json` for a realm loaded in the same run is added to it (development
users), and `${NAME}` placeholders (client secrets) are filled from the environment. Each stack's `suite` and `full`
commands run it before the tests, and so does the pipeline. In CI, the two administrator variables are masked CI
variables, never part of the repository.

The preflight checks `database` (a TCP connection to `PGHOST:PGPORT`) and `identity provider` (Keycloak's
`realms/master`) run with Node, so no client tools are needed. They are optional: while one fails, the `suite` and
`full` gates wait instead of failing, and nothing else is held up. The sandbox lets these variables through to the
gates.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
