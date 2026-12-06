# Slice layout (the shape every feature follows)

```
package.json              the npm workspace: "workspaces": ["api", "web"]; TypeScript, dependency-cruiser, Prettier
package-lock.json         the one lock file of both
api/
  package.json, tsconfig.json, tsconfig.build.json, vitest.config.ts
  .dependency-cruiser.cjs  the rules above, as a check (locked)
  src/
    main.ts               creates the application from AppModule
    app.module.ts         imports one module per slice
    features/<slice>/
      <slice>.module.ts   the slice's NestJS module: controllers, use cases, the adapters bound to their ports
      domain/             classes and types of the business, typed errors. Nothing but itself and shared.
      application/        one class per use case; the ports (interfaces and their tokens) it needs.
      infrastructure/     the ports' implementations: SQL through pg, HTTP clients.
      api/                controllers and their request/response types; reads the caller's identity.
    shared/               what several slices need (ids, money, clock, error filter, auth, the database pool).
                          Imports no slice.
    **/*.test.ts          Vitest, next to the code: domain and application with fakes of ports, api and
                          infrastructure with @nestjs/testing, supertest and the database of the environment
  migrations/<yyyyMMddHHmmssSSS>_<name>.sql   node-pg-migrate SQL migrations
deploy/keycloak/realm.json   clients, roles and mappers of the realm, as code
web/src/
  features/<slice>/   components, hooks, api client, *.test.tsx
  shared/             ui kit, http client, formatting
web/e2e/<slice>/*.spec.ts
```

Who talks to what: `api` -> `application` -> `domain`; `infrastructure` implements the ports of `application` and is
the only place that runs SQL or calls Keycloak's admin API. The web UI in `web/` is its own Vite application; it calls
the back end's API.

A task works in one slice: its `paths` lie under `<slice>` folders (and, when needed, the migration folder). What a
slice offers to others is an interface in `shared`, implemented inside the slice.
