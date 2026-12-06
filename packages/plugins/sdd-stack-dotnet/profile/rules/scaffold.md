---
kinds: [scaffold]
---
1. Install the architecture rules first: copy `_reference/stack/ArchitectureTests.cs` to
   `app/tests/Api.Tests/ArchitectureTests.cs` and `_reference/stack/dependency-cruiser.cjs` to
   `web/.dependency-cruiser.cjs`. Later tasks cannot change them.
2. The solution `app/App.slnx` with `src/Api` (an ASP.NET Core web project) and `tests/Api.Tests` (xUnit v3, an
   executable test project); `global.json`, at the root of the repository, pins the SDK and sets
   `"test": {"runner": "Microsoft.Testing.Platform"}`;
   `Directory.Build.props`, `Directory.Packages.props` and `.config/dotnet-tools.json` as in the `stack` rules;
   `RootNamespace` @@package@@ (tests: @@package@@.Tests). Restore once so both `packages.lock.json` are written.
3. `dotnet test` writes `TestResults/results.trx` (TrxReport) and, with `--coverage`, `TestResults/coverage.cobertura.xml`
   (CodeCoverage); the gates read both there.
4. Web UI `web/package.json`: a `check` script that runs `tsc --noEmit`, the linter, `vitest run` and
   `depcruise src --config .dependency-cruiser.cjs`; exact versions (no `^` or `~`); commit `package-lock.json`. Vite
   proxies `/api` to the back end in development.
5. Create the layout of `_reference/stack/SLICE-LAYOUT.md` with one small, complete example slice.
6. Security from the first commit: JWT bearer authentication against the realm, a fallback policy that requires an
   authenticated user, roles read from the token's `realm_access.roles`, and `deploy/keycloak/realm.json` with the
   application's clients and roles (no users, no secrets); development users with a role each go into
   `deploy/keycloak/dev-realm.json`.
7. Services come from the environment, never from containers the build starts: Npgsql reads `PGHOST`, `PGPORT`,
   `PGDATABASE`, `PGUSER` and `PGPASSWORD` itself, so the connection string names nothing else; the authority comes
   from `KEYCLOAK_URL` (see the `database` and `identity` rules). `ci/scripts/keycloak-import.mjs` is already
   installed; the pipeline runs it before its tests.
