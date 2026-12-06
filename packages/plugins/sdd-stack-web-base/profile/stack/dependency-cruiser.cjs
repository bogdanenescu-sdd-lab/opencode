/**
 * The boundaries of the web UI as a check (`depcruise src --config .dependency-cruiser.cjs`, part of `npm run check`).
 * Installed by the scaffold task and locked afterwards: when a rule fails, the code is wrong, not the rule.
 */
module.exports = {
  forbidden: [
    {
      name: "no-cross-feature",
      comment: "A feature imports only from itself and src/shared.",
      severity: "error",
      from: { path: "^src/features/([^/]+)/" },
      to: { path: "^src/features/([^/]+)/", pathNot: "^src/features/$1/" },
    },
    {
      name: "shared-knows-no-feature",
      comment: "Shared code must not depend on a feature.",
      severity: "error",
      from: { path: "^src/shared/" },
      to: { path: "^src/features/" },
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
      from: { pathNot: "\\.(test|spec)\\.(ts|tsx)$" },
      to: { path: "\\.(test|spec)\\.(ts|tsx)$" },
    },
    {
      name: "no-dev-dependencies-in-production",
      severity: "error",
      from: { path: "^src/", pathNot: "\\.(test|spec)\\.(ts|tsx)$" },
      to: { dependencyTypes: ["npm-dev"] },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
  },
};
