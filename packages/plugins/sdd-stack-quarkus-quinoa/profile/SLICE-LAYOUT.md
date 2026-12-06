# Slice layout (the shape every feature follows)

```
app/src/main/java/@@package_path@@/
  <slice>/
    domain/           records, value objects, domain services, typed exceptions. JDK + shared only.
    application/      one class per use case; the ports (interfaces) it needs. Depends on domain.
    infrastructure/   Panache entities and repositories, REST clients, process delegates and the adapters to the
                      process engine and the rule engine: implementations of the ports.
    rules/            (when the slice has business rules) rule units and their fact records. Domain + rule API only.
    api/              REST resources and their request/response DTOs; reads the caller's identity.
  shared/             what several slices need (ids, money, clock, problem mapping, the process-engine producer).
                      Depends on no slice.
app/src/test/java/@@package_path@@/
  ArchitectureTest.java                     the rules above, as a test (locked)
  <slice>/domain|application/...Test.java   plain JUnit 5 + AssertJ, fakes of ports
  <slice>/api|infrastructure/...Test.java   @QuarkusTest
app/src/main/resources/db/migration/V<n>__<name>.sql
app/src/main/resources/processes/<slice>/<name>.bpmn20.xml        process definitions (process id <slice>-<name>)
app/src/main/resources/@@package_path@@/<slice>/rules/<Unit>.drl   rules, next to their rule unit
deploy/keycloak/realm.json                                        clients, roles and mappers of the realm, as code
app/src/main/webui/src/
  features/<slice>/   components, hooks, api client, *.test.tsx
  shared/             ui kit, http client, formatting
app/src/main/webui/e2e/<slice>/*.spec.ts
```

Who talks to what: `api` -> `application` -> `domain`; `infrastructure` implements the ports of `application` and is
the only place that knows the database, the process engine (Flowable), the rule engine (Drools) and the identity
provider's admin API (Keycloak). A process delegate calls a use case; a use case asks a rule port; neither engine
holds business logic of its own.

A task works in one slice: its `paths` lie under `<slice>` folders (and, when needed, the migration folder). What a
slice offers to others is an interface in `shared`, implemented inside the slice.
