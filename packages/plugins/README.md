# Official plugins

Each directory is a separately installable OpenCode plugin. Plugins are currently installed from Git URLs, not npm. The URL can omit a branch name to use the repository's default branch.

These packages are not bundled with OpenCode or loaded automatically. Do not add them to Core's dependencies, its built-in plugin registry, or the repository's `.opencode/plugins/` directory.

| Plugin                                       | Directory                          |
| -------------------------------------------- | ---------------------------------- |
| [Figma](figma/README.md)                     | `packages/plugins/figma`           |
| [Skills](skills/README.md)                   | `packages/plugins/skills`          |
| [Skills pack](skills-pack/README.md)         | `packages/plugins/skills-pack`     |
| [Langfuse](langfuse/README.md)               | `packages/plugins/langfuse`        |
| [Plan mode](plan-mode/README.md)             | `packages/plugins/plan-mode`       |
| [Monitor](monitor/README.md)                 | `packages/plugins/monitor`         |
| [LSP](lsp/README.md)                         | `packages/plugins/lsp`             |
| [Local discovery](local-discovery/README.md) | `packages/plugins/local-discovery` |
| [Session cost](session-cost/README.md)       | `packages/plugins/session-cost`    |

In this fork, all of these except Figma are also included in the `sdd-release` releases; see [INSTALL-SDD.md](../../INSTALL-SDD.md).

If you use [Local discovery](local-discovery/README.md) with a local model server, launch OpenCode with a larger compaction buffer as well, for example `OPENCODE_CONFIG_CONTENT='{"compaction":{"buffer":"30%"}}'`. Compaction then starts with 30% of the context window free instead of the default 15%, which leaves a reasoning model room to finish its summary instead of failing with "Compaction summary reached the output token limit". [INSTALL-SDD.md](../../INSTALL-SDD.md#connecting-a-local-model-server) has the full launch commands for macOS, Linux and Windows.
