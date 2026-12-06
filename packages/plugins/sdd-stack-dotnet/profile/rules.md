<!-- Always-on rules of this project (rendered into every attempt). Topic rules live in _reference/rules/ and are
     loaded only for the tasks they apply to. The layout these rules refer to: _reference/stack/SLICE-LAYOUT.md. -->
1. Vertical slices: a slice is the PascalCase name of its specification file (`02_specs/output/Orders.md` is the slice
   `Orders`). Everything of a feature lives in `@@package@@.Features.<Slice>` (back end) and `web/src/features/<Slice>`
   (web UI). A slice never uses another slice. What two slices need lives in `@@package@@.Shared` or `web/src/shared`.
2. Inside a slice, dependencies point inwards: `Endpoints` and `Infrastructure` depend on `Application`,
   `Application` depends on `Domain`, `Domain` depends on nothing but the base class library and `Shared`.
3. `ArchitectureTests` and `.dependency-cruiser.cjs` state these rules as tests. They are locked: change the code,
   never the rule.
4. Every behaviour has a test that fails without it. No skipped tests, no suppressed warnings (`#pragma warning
   disable`, `[SuppressMessage]`); warnings are errors.
5. No secrets, credentials or personal data in code, tests, logs or fixtures; configuration comes from the
   environment. Validate every input at the boundary; never build SQL or commands by concatenating input.
6. Package versions live in `app/Directory.Packages.props` only, exact, and restore keeps lock files. Do not add a
   package when .NET or an existing package does it.
7. One stack: one target framework (`net10.0`, in `Directory.Build.props`), ASP.NET Core and EF Core of the same
   release. Identity is Keycloak (OIDC), reached through JWT bearer authentication in `Endpoints` and `Shared`.
