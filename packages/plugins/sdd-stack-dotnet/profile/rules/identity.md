---
paths: ["deploy/keycloak/**"]
on_request: true
---
Identity, authentication and authorization are Keycloak's job. The application never stores passwords, issues its
own tokens or implements a login form.
1. The back end validates the bearer token of every request: `Microsoft.AspNetCore.Authentication.JwtBearer` with the
   authority `${KEYCLOAK_URL}/realms/<realm>`. The web UI is a public client using the authorization code flow with
   PKCE; tokens stay in memory, never in `localStorage`.
2. Every endpoint states who may call it: `RequireAuthorization` with a policy over roles mapped from the token's
   `realm_access.roles` by one claims transformation in `Shared`, or `AllowAnonymous` on purpose. A fallback policy
   denies everything else.
3. `Endpoints` reads the caller from the `ClaimsPrincipal` and passes plain values (user id, roles) inwards. `Domain`
   and `Application` never use ASP.NET Core security or Keycloak types. Ownership checks ("is this the caller's
   order") are use-case logic with the user id as an argument.
4. The realm is code: `deploy/keycloak/realm.json` holds clients, roles, groups and mappers. The suites load it into
   the Keycloak at `KEYCLOAK_URL` with `ci/scripts/keycloak-import.mjs` (installed, locked); deployment imports it too.
   It holds no user with credentials and no secret; client secrets and passwords come from the environment as
   `${...}` placeholders. Development users live in `dev-realm.json` only.
5. Redirect URIs and web origins are exact; never `*`. `sslRequired` is `external` or `all`; brute-force protection
   is on; the implicit flow and, for public clients, the password grant are off.
6. Managing users or roles from the application goes through Keycloak's admin REST API with a confidential
   service-account client that has only the roles it needs, behind a port in `Application`.
7. Tests: endpoint tests run against the Keycloak at `KEYCLOAK_URL`, with a token for each role, for a development
   user of `dev-realm.json` through a test client of that file (only it may use the password grant), and one without
   a token; every protected endpoint has a "forbidden" test. A test never starts Keycloak itself.
8. Never log tokens, never return them in error messages, never put them in URLs.
