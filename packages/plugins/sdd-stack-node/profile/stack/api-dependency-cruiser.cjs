/**
 * The architecture of the back end as a check (`depcruise src --config .dependency-cruiser.cjs`, part of
 * `npm run -w api check`). Installed by the scaffold task and locked afterwards: when a rule fails, the code is wrong,
 * not the rule.
 */
const LAYER = "^src/features/[^/]+/";
module.exports = {
  forbidden: [
    {
      name: "no-cross-feature",
      comment: "A slice imports only from itself and src/shared.",
      severity: "error",
      from: { path: "^src/features/([^/]+)/" },
      to: { path: "^src/features/([^/]+)/", pathNot: "^src/features/$1/" },
    },
    {
      name: "shared-knows-no-feature",
      comment: "Shared code must not depend on a slice.",
      severity: "error",
      from: { path: "^src/shared/" },
      to: { path: "^src/features/" },
    },
    {
      name: "domain-is-pure",
      comment: "The domain depends on nothing but itself and src/shared: no other layer, no package.",
      severity: "error",
      from: { path: `${LAYER}domain/` },
      to: { pathNot: [`${LAYER}domain/`, "^src/shared/"], dependencyTypesNot: ["core", "type-only"] },
    },
    {
      name: "application-does-not-know-adapters",
      comment: "Use cases know the domain and their ports; they reach no adapter and no package but @nestjs/common.",
      severity: "error",
      from: { path: `${LAYER}application/` },
      to: { path: [`${LAYER}(infrastructure|api)/`, "node_modules/(?!@nestjs/common/)"] },
    },
    {
      name: "api-does-not-know-infrastructure",
      comment: "Controllers call use cases, never repositories.",
      severity: "error",
      from: { path: `${LAYER}api/` },
      to: { path: `${LAYER}infrastructure/` },
    },
    {
      name: "persistence-stays-in-infrastructure",
      comment: "Only infrastructure (and the database setup in src/shared) talks to PostgreSQL.",
      severity: "error",
      from: { pathNot: [`${LAYER}infrastructure/`, "^src/shared/"] },
      to: { path: "node_modules/(pg|pg-[^/]+|node-pg-migrate)/" },
    },
    {
      name: "identity-stays-at-the-edge",
      comment: "Token validation and the caller's identity belong to the api layer and src/shared.",
      severity: "error",
      from: { pathNot: [`${LAYER}api/`, "^src/shared/"] },
      to: { path: "node_modules/(@nestjs/passport|passport[^/]*|jwks-rsa)/" },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-test-code-in-production",
      severity: "error",
      from: { pathNot: "\\.test\\.ts$" },
      to: { path: "\\.test\\.ts$" },
    },
    {
      name: "no-dev-dependencies-in-production",
      severity: "error",
      from: { path: "^src/", pathNot: "\\.test\\.ts$" },
      to: { dependencyTypes: ["npm-dev"] },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
  },
};
