---
kinds: [scaffold]
---
1. Install the architecture rules first: copy `_reference/stack/ArchitectureTest.java` to
   `app/src/test/java/@@package_path@@/ArchitectureTest.java` and `_reference/stack/dependency-cruiser.cjs` to
   `app/src/main/webui/.dependency-cruiser.cjs`. Later tasks cannot change them.
2. `pom.xml`: Java 21, the Quarkus platform BOM with its version in the property `quarkus.platform.version` (the
   only place a Quarkus version is written), then the BOMs of the other families the requirements need (see the
   `stack` rules), ArchUnit (`com.tngtech.archunit:archunit-junit5`), AssertJ, Spotless
   (google-java-format), Flyway, exact versions everywhere; surefire excludes the groups in `-Dtest.excluded`.
   Coverage is measured for every test: `io.quarkus:quarkus-jacoco` (test scope) with
   `quarkus.jacoco.reuse-data-file=true` and `quarkus.jacoco.report=false` in the test profile, and
   `org.jacoco:jacoco-maven-plugin` with `prepare-agent` (`destFile` `target/jacoco-quarkus.exec`, `append` true,
   `exclClassLoaders` `*QuarkusClassLoader`) and `report` bound to the `test` phase (`dataFile` the same file,
   `outputDirectory` `target/jacoco-report`), so `mvn test` leaves `target/jacoco-report/jacoco.xml`.
3. Web UI `package.json`: a `check` script that runs `tsc --noEmit`, the linter, `vitest run` and
   `depcruise src --config .dependency-cruiser.cjs`; exact versions (no `^` or `~`); commit `package-lock.json`.
4. Create the layout of `_reference/stack/SLICE-LAYOUT.md` with one small, complete example slice.
5. Security from the first commit: `quarkus-oidc` as a resource server, deny-by-default HTTP permissions, and
   `deploy/keycloak/realm.json` with the application's clients and roles (no users, no secrets); development users
   with a role each go into `deploy/keycloak/dev-realm.json`.
6. Services come from the environment, never from containers the build starts: `application.properties` sets
   `quarkus.devservices.enabled=false`, the datasource from `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`
   and `quarkus.oidc.auth-server-url` from `KEYCLOAK_URL` (see the `database` and `identity` rules).
   `ci/scripts/keycloak-import.mjs` is already installed; the pipeline runs it before its tests.
7. Add the process engine producer or the rule-unit extension only when a requirement needs processes or rules.
