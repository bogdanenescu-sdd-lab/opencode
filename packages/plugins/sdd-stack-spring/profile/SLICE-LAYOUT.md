# Slice layout (the shape every feature follows)

```
app/src/main/java/@@package_path@@/
  Application.java    the @SpringBootApplication class, nothing else
  <slice>/
    domain/           records, value objects, domain services, typed exceptions. JDK + shared only.
    application/      one class per use case; the ports (interfaces) it needs; @Transactional lives here.
    infrastructure/   JPA entities and Spring Data repositories, REST clients: implementations of the ports.
    api/              @RestController classes and their request/response records; reads the caller's identity.
  shared/             what several slices need (ids, money, clock, problem handling, security configuration).
                      Depends on no slice.
app/src/test/java/@@package_path@@/
  ArchitectureTest.java                     the rules above, as a test (locked)
  <slice>/domain|application/...Test.java   plain JUnit 5 + AssertJ, fakes of ports
  <slice>/api|infrastructure/...Test.java   @SpringBootTest / @WebMvcTest / @DataJpaTest
app/src/main/resources/application.properties
app/src/main/resources/db/migration/V<n>__<name>.sql
deploy/keycloak/realm.json                  clients, roles and mappers of the realm, as code
web/src/
  features/<slice>/   components, hooks, api client, *.test.tsx
  shared/             ui kit, http client, formatting
web/e2e/<slice>/*.spec.ts
```

Who talks to what: `api` -> `application` -> `domain`; `infrastructure` implements the ports of `application` and is
the only place that knows the database and Keycloak's admin API. The web UI in `web/` is its own Vite application; it
calls the back end's REST API.

A task works in one slice: its `paths` lie under `<slice>` folders (and, when needed, the migration folder). What a
slice offers to others is an interface in `shared`, implemented inside the slice.
