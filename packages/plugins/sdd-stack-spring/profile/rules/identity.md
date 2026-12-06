---
paths: ["deploy/keycloak/**"]
on_request: true
---
Identity, authentication and authorization are Keycloak's job. The application never stores passwords, issues its
own tokens or implements a login form.
1. The back end is an OAuth2 resource server: `spring-boot-starter-oauth2-resource-server` with
   `spring.security.oauth2.resourceserver.jwt.issuer-uri` set to `${KEYCLOAK_URL}/realms/<realm>` validates the
   bearer token of every request. The web UI is a public client using the authorization code flow with PKCE; tokens
   stay in memory, never in `localStorage`.
2. Every endpoint states who may call it: `@PreAuthorize("hasRole('...')")` with roles mapped from the token's
   `realm_access.roles` by one converter in `shared`, or permitted on purpose in the security configuration. Every
   other request is denied.
3. `api` reads the caller from the `Jwt` and passes plain values (user id, roles) inwards. `domain` and `application`
   never import Spring Security or Keycloak types. Ownership checks ("is this the caller's order") are use-case
   logic with the user id as an argument.
4. The realm is code: `deploy/keycloak/realm.json` holds clients, roles, groups and mappers. The suites load it into
   the Keycloak at `KEYCLOAK_URL` with `ci/scripts/keycloak-import.mjs` (installed, locked); deployment imports it too.
   It holds no user with credentials and no secret; client secrets and passwords come from the environment as
   `${...}` placeholders. Development users live in `dev-realm.json` only.
5. Redirect URIs and web origins are exact; never `*`. `sslRequired` is `external` or `all`; brute-force protection
   is on; the implicit flow and, for public clients, the password grant are off.
6. Managing users or roles from the application goes through Keycloak's admin REST API with a confidential
   service-account client that has only the roles it needs, behind a port in `application`.
7. Tests: endpoint tests run against the Keycloak at `KEYCLOAK_URL`, with a token for each role, for a development
   user of `dev-realm.json` through a test client of that file (only it may use the password grant), and one without
   a token; every protected endpoint has a "forbidden" test. Controller tests
   may use `spring-security-test`'s `jwt()` instead. A test never starts Keycloak itself.
8. Never log tokens, never return them in error messages, never put them in URLs.
