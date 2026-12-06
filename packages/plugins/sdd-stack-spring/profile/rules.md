<!-- Always-on rules of this project (rendered into every attempt). Topic rules live in _reference/rules/ and are
     loaded only for the tasks they apply to. The layout these rules refer to: _reference/stack/SLICE-LAYOUT.md. -->
1. Vertical slices: everything of a feature lives in `@@package@@.<slice>` (back end) and `web/src/features/<slice>`
   (web UI). A slice never imports another slice. What two slices need lives in `@@package@@.shared` or `web/src/shared`.
2. Inside a slice, dependencies point inwards: `api` and `infrastructure` depend on `application`, `application`
   depends on `domain`, `domain` depends on nothing but the JDK and `shared`.
3. `ArchitectureTest` and `.dependency-cruiser.cjs` state these rules as tests. They are locked: change the code,
   never the rule.
4. Every behaviour has a test that fails without it. No skipped tests, no suppressed warnings.
5. No secrets, credentials or personal data in code, tests, logs or fixtures; configuration comes from the
   environment. Validate every input at the boundary; never build SQL or commands by concatenating input.
6. Dependencies are pinned to exact versions. Do not add one when the JDK, Spring Boot or an existing dependency does it.
7. One stack: a single Spring Boot version (its BOM) and one version per family. Identity is Keycloak (OIDC), reached
   through Spring Security's resource server in `api` and configuration in `shared`.
