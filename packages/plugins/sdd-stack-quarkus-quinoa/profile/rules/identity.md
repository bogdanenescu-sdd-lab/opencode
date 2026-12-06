---
paths: ["deploy/keycloak/**"]
on_request: true
---
Identity, authentication and authorization are Keycloak's job. The application never stores passwords, issues its
own tokens or implements a login form.
1. The back end is an OIDC resource server: `quarkus-oidc` with `application-type=service` validates the bearer
   token of every request. The web UI is a public client using the authorization code flow with PKCE; tokens stay
   in memory, never in `localStorage`.
2. Every endpoint states who may call it: `@RolesAllowed` with realm or client roles, or `@PermitAll` written on
   purpose. `quarkus.http.auth.permission` rules deny by default. Fine-grained, resource-based permissions use
   `quarkus-keycloak-authorization` (the policy enforcer), not hand-written checks.
3. `api` reads the caller from `SecurityIdentity`/`JsonWebToken` and passes plain values (user id, roles) inwards.
   `domain` and `application` never import security or Keycloak types. Ownership checks ("is this the caller's
   order") are use-case logic with the user id as an argument.
4. The realm is code: `deploy/keycloak/realm.json` holds clients, roles, groups and mappers. The suites load it into
   the Keycloak at `KEYCLOAK_URL` with `ci/scripts/keycloak-import.mjs` (installed, locked); deployment imports it too. It holds no user with credentials and no secret; client secrets and
   passwords come from the environment as `${...}` placeholders. Development users live in `dev-realm.json` only.
5. Redirect URIs and web origins are exact; never `*`. `sslRequired` is `external` or `all`; brute-force protection
   is on; the implicit flow and, for public clients, the password grant are off.
6. Managing users or roles from the application goes through `quarkus-keycloak-admin-rest-client` with a
   confidential service-account client that has only the roles it needs.
7. Tests: endpoint tests run against the Keycloak at `KEYCLOAK_URL` (`quarkus.oidc.auth-server-url` is
   `${KEYCLOAK_URL}/realms/<realm>`), with a token for each role from a development user of `dev-realm.json`
   (`KeycloakTestClient` of `quarkus-test-keycloak-server`) and one without a token; every protected endpoint has a
   "forbidden" test. Unit tests use `@TestSecurity`. No Dev Services: a test never starts Keycloak itself.
8. Never log tokens, never return them in error messages, never put them in URLs.
