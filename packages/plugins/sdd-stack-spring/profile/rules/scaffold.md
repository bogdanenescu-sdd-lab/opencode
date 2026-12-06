---
kinds: [scaffold]
---
1. Install the architecture rules first: copy `_reference/stack/ArchitectureTest.java` to
   `app/src/test/java/@@package_path@@/ArchitectureTest.java` and `_reference/stack/dependency-cruiser.cjs` to
   `web/.dependency-cruiser.cjs`. Later tasks cannot change them.
2. `app/pom.xml`: Java 25, the Spring Boot BOM with its version in the property `spring-boot.version` (the only place
   a Spring version is written), `spring-boot-maven-plugin` with the same property, the starters the requirements need
   (web, validation, data-jpa, security, oauth2-resource-server, actuator), Flyway and the PostgreSQL driver, ArchUnit
   (`com.tngtech.archunit:archunit-junit5`), AssertJ, Spotless (google-java-format), exact versions everywhere;
   surefire excludes the groups in `-Dtest.excluded`. Coverage is measured for every test: `jacoco-maven-plugin` with
   `prepare-agent` and `report` bound to the `test` phase, so `mvn test` leaves `target/site/jacoco/jacoco.xml`.
3. Web UI `web/package.json`: a `check` script that runs `tsc --noEmit`, the linter, `vitest run` and
   `depcruise src --config .dependency-cruiser.cjs`; exact versions (no `^` or `~`); commit `package-lock.json`. Vite
   proxies `/api` to the back end in development.
4. Create the layout of `_reference/stack/SLICE-LAYOUT.md` with one small, complete example slice.
5. Security from the first commit: the OAuth2 resource server with every request authenticated unless permitted on
   purpose, roles read from the token's `realm_access.roles`, method security on, and `deploy/keycloak/realm.json`
   with the application's clients and roles (no users, no secrets); development users with a role each go into
   `deploy/keycloak/dev-realm.json`.
6. Services come from the environment, never from containers the build starts: `application.properties` takes the
   datasource from `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` and the issuer from `KEYCLOAK_URL` (see
   the `database` and `identity` rules); `spring.docker.compose.enabled=false`; no Testcontainers.
   `ci/scripts/keycloak-import.mjs` is already installed; the pipeline runs it before its tests.
