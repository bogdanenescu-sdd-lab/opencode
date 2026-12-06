---
paths: ["deploy/keycloak/**"]
on_request: true
---
Identity, authentication and authorization are Keycloak's job. The application never stores passwords, issues its
own tokens or implements a login form. The stack's rules name the libraries that do the following.
1. The back end is an OIDC resource server: it validates the bearer token of every request against the realm's
   issuer. The web UI is a public client using the authorization code flow with PKCE; tokens stay in memory, never
   in `localStorage`.
2. Every endpoint states who may call it, with realm or client roles, or is public on purpose. Access is denied by
   default.
3. The API layer reads the caller from the validated token and passes plain values (user id, roles) inwards. Domain
   and application code never import security or Keycloak types. Ownership checks ("is this the caller's order")
   are use-case logic with the user id as an argument.
4. The realm is code: `deploy/keycloak/realm.json` holds clients, roles, groups and mappers and is imported into the
   Keycloak the tests use and by deployment. It holds no user with credentials and no secret; client secrets and
   passwords come from the environment as `${...}` placeholders. Development users live in `dev-realm.json` only.
5. Redirect URIs and web origins are exact; never `*`. `sslRequired` is `external` or `all`; brute-force protection
   is on; the implicit flow and, for public clients, the password grant are off.
6. Managing users or roles from the application goes through Keycloak's admin API with a confidential
   service-account client that has only the roles it needs.
7. Tests: endpoint tests run against the Keycloak at `KEYCLOAK_URL` with the realm file, with a token for each role
   and one without a token; every protected endpoint has a "forbidden" test. A test never starts Keycloak itself.
8. Never log tokens, never return them in error messages, never put them in URLs.
