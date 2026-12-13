# Official plugins

Each directory is a separately installable OpenCode plugin. Plugins are currently installed from Git URLs, not npm. The URL can omit a branch name to use the repository's default branch.

These packages are not bundled with OpenCode or loaded automatically. Do not add them to Core's dependencies, its built-in plugin registry, or the repository's `.opencode/plugins/` directory.

| Plugin                                                 | Directory                               |
| ------------------------------------------------------ | --------------------------------------- |
| [Cloudflare artifacts](cloudflare-artifacts/README.md) | `packages/plugins/cloudflare-artifacts` |
| [Figma](figma/README.md)                               | `packages/plugins/figma`                |
| [S3 artifacts](s3-artifacts/README.md)                 | `packages/plugins/s3-artifacts`         |
| [Vercel artifacts](vercel-artifacts/README.md)         | `packages/plugins/vercel-artifacts`     |
| [Skills](skills/README.md)                             | `packages/plugins/skills`               |
| [Skills pack](skills-pack/README.md)                   | `packages/plugins/skills-pack`          |
| [Langfuse](langfuse/README.md)                         | `packages/plugins/langfuse`             |
| [Plan mode](plan-mode/README.md)                       | `packages/plugins/plan-mode`            |
| [Monitor](monitor/README.md)                           | `packages/plugins/monitor`              |
| [LSP](lsp/README.md)                                   | `packages/plugins/lsp`                  |
| [Local discovery](local-discovery/README.md)           | `packages/plugins/local-discovery`      |
| [Session cost](session-cost/README.md)                 | `packages/plugins/session-cost`         |
| [EU residency](eu-residency/README.md)                 | `packages/plugins/eu-residency`         |
| [Audit trail](audit-trail/README.md)                   | `packages/plugins/audit-trail`          |
| [Data protection](data-protection/README.md)           | `packages/plugins/data-protection`      |
| [AI oversight](ai-oversight/README.md)                 | `packages/plugins/ai-oversight`         |

In this fork, all of these except Figma and the three artifact plugins are also included in the `sdd-release` releases (EU residency, Audit trail, Data protection and AI oversight from `sdd-v1.6.0`, with the EU profile, residency policy and their settings as separate release files); see [INSTALL-SDD.md](../../INSTALL-SDD.md).

[Local discovery](local-discovery/README.md) starts compaction for the models it finds when 30% of the context window is still free, instead of the default 15%. That leaves a reasoning model room to finish its summary instead of failing with "Compaction summary reached the output token limit". Change it with the plugin's `compactionBuffer` option or `OPENCODE_DISCOVER_COMPACTION_BUFFER`. [INSTALL-SDD.md](../../INSTALL-SDD.md#connecting-a-local-model-server) has the full launch commands for macOS, Linux and Windows.
