<!-- Always-on rules of this project (rendered into every attempt). Topic rules live in _reference/rules/ and are
     loaded only for the tasks they apply to. The layout these rules refer to: _reference/stack/SLICE-LAYOUT.md. -->
1. Vertical slices: everything of a feature lives in `api/src/features/<slice>` (back end, one NestJS module) and
   `web/src/features/<slice>` (web UI). A slice never imports another slice. What two slices need lives in
   `api/src/shared` or `web/src/shared`.
2. Inside a slice, dependencies point inwards: `api` and `infrastructure` depend on `application`, `application`
   depends on `domain`, `domain` depends on nothing but itself and `shared`.
3. `api/.dependency-cruiser.cjs` and `web/.dependency-cruiser.cjs` state these rules as checks. They are locked:
   change the code, never the rule.
4. Every behaviour has a test that fails without it. No skipped tests, no `@ts-ignore`, no disabled lint rules.
5. No secrets, credentials or personal data in code, tests, logs or fixtures; configuration comes from the
   environment. Validate every input at the boundary; never build SQL or commands by concatenating input.
6. Dependencies are pinned to exact versions in the workspace's `package.json` files, with one `package-lock.json` at
   the root. Do not add one when Node, NestJS or an existing dependency does it.
7. One stack: NestJS on Express in one version, SQL through `pg` (no ORM), migrations with node-pg-migrate, Keycloak
   (OIDC) through Passport's JWT strategy in `api` and `shared`.
