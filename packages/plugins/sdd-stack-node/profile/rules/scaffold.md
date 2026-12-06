---
kinds: [scaffold]
---
1. Install the architecture rules first: copy `_reference/stack/api-dependency-cruiser.cjs` to
   `api/.dependency-cruiser.cjs` and `_reference/stack/dependency-cruiser.cjs` to `web/.dependency-cruiser.cjs`. Later
   tasks cannot change them.
2. The workspace as in `_reference/stack/SLICE-LAYOUT.md` and the `stack` rules. `api`: ES modules
   (`"type": "module"`), `tsconfig.json` with `strict`, `experimentalDecorators`, `emitDecoratorMetadata`, `module` and
   `moduleResolution` `nodenext`, `rootDir` `src`; `tsconfig.build.json` leaves the tests out. Scripts: `build`
   (`tsc -p tsconfig.build.json`), `test` (`vitest run`), `arch` (`depcruise src --config .dependency-cruiser.cjs`),
   `check` (both type checks and `arch`), `migrate` (`node-pg-migrate -m migrations --migration-file-language sql
   --migration-filename-format utc`).
3. `api/vitest.config.ts`: the SWC plugin (NestJS needs decorator metadata), tests `src/**/*.test.ts`, the reporters
   `default` and `junit` with `outputFile.junit` `test-results/junit.xml`, and v8 coverage with the `lcov` reporter
   into `coverage`; the gates read `api/test-results/junit.xml` and `api/coverage/lcov.info`.
4. Web UI `web/package.json`: a `check` script that runs `tsc --noEmit`, the linter, `vitest run` and
   `depcruise src --config .dependency-cruiser.cjs`; Vite proxies `/api` to the back end in development.
5. Create the layout of `_reference/stack/SLICE-LAYOUT.md` with one small, complete example slice.
6. Security from the first commit: Passport's JWT strategy validating tokens against the realm's keys (`jwks-rsa`),
   a global guard that requires a valid token and the roles a route names (from the token's `realm_access.roles`),
   and `deploy/keycloak/realm.json` with the application's clients and roles (no users, no secrets); development users
   with a role each go into `deploy/keycloak/dev-realm.json`.
7. Services come from the environment, never from containers the build starts: `pg` and node-pg-migrate read
   `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and `PGPASSWORD` themselves; the issuer comes from `KEYCLOAK_URL` (see
   the `database` and `identity` rules). `ci/scripts/keycloak-import.mjs` is already installed; the pipeline runs it
   before its tests.
