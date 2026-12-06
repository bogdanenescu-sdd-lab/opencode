# Slice layout (the shape every feature follows)

```
global.json                   the SDK and the test platform (Microsoft.Testing.Platform), found by every dotnet command
app/
  App.slnx                    the solution
  Directory.Build.props       net10.0, nullable, warnings as errors, lock files, RootNamespace
  Directory.Packages.props    every package version (central package management)
  .config/dotnet-tools.json   dotnet-ef and CycloneDX, pinned
  src/Api/
    Api.csproj, Program.cs, appsettings.json, packages.lock.json
    Features/<Slice>/
      Domain/                 records, value objects, domain services, typed exceptions. BCL + Shared only.
      Application/            one class per use case; the ports (interfaces) it needs.
      Infrastructure/         EF Core entities and their configuration, repositories, HTTP clients: the ports'
                              implementations.
      Endpoints/              minimal API endpoints and their request/response records; reads the caller's identity.
    Shared/                   what several slices need (ids, money, clock, problem details, auth setup, the DbContext).
                              Uses no slice.
    Migrations/               EF Core migrations: <yyyyMMddHHmmss>_<Name>.cs, its .Designer.cs, the model snapshot
  tests/Api.Tests/
    Api.Tests.csproj, packages.lock.json
    ArchitectureTests.cs      the rules above, as tests (locked)
    Features/<Slice>/...Tests.cs   xUnit v3; Domain/Application with fakes of ports, Endpoints/Infrastructure with
                                   WebApplicationFactory and the database of the environment
deploy/keycloak/realm.json    clients, roles and mappers of the realm, as code
web/src/
  features/<Slice>/   components, hooks, api client, *.test.tsx
  shared/             ui kit, http client, formatting
web/e2e/<Slice>/*.spec.ts
```

Who talks to what: `Endpoints` -> `Application` -> `Domain`; `Infrastructure` implements the ports of `Application` and
is the only place that knows the database and Keycloak's admin API. The web UI in `web/` is its own Vite application;
it calls the back end's API.

A task works in one slice: its `paths` lie under `<Slice>` folders (and, when needed, `Migrations`). What a slice
offers to others is an interface in `Shared`, implemented inside the slice.
