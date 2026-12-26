# LSP

An OpenCode plugin that adds language server errors to the result of every edit, plus a `diagnostics` tool for checking files on demand.

OpenCode doesn't run language servers yet, so a model only finds its type errors when it runs a build. With this plugin, each successful `edit`, `write` or `patch` call ends with the errors the language server reports for the changed files, so the model can fix them on the next step.

```text
<diagnostics>
The language server reports these errors after this change. Fix them before moving on.
src/app.ts: 1 error
  12:5 error [typescript 2339]: Property 'nmae' does not exist on type 'User'.
</diagnostics>
```

| Feature                | What it does                                                                                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Errors after each edit | Adds only errors (not warnings), at most `maxErrors` (default 10). Nothing is added when the changed files are clean.                                                                           |
| `diagnostics` tool     | Takes `paths` (relative to the project directory), checks those files and reports errors and warnings, at most 50. It also lists files with no configured server and files outside the project. |

## Install language servers

The plugin starts language servers you have installed; it doesn't ship any. The defaults are:

| Name         | Command                              | Extensions                              | Install                                                |
| ------------ | ------------------------------------ | --------------------------------------- | ------------------------------------------------------ |
| `typescript` | `typescript-language-server --stdio` | `.ts .tsx .mts .cts .js .jsx .mjs .cjs` | `npm install -g typescript typescript-language-server` |
| `python`     | `pyright-langserver --stdio`         | `.py .pyi`                              | `npm install -g pyright`                               |

A server whose command isn't on `PATH` is skipped with one warning in the log; its files are simply not checked.

## Install the plugin

This fork's release includes it: [`install-sdd.sh` or `install-sdd.ps1`](../../../INSTALL-SDD.md) puts it in `~/.config/opencode/plugins/sdd-lsp`, which OpenCode loads on its own. To turn it off there, add `"-opencode.lsp"` to `plugins` in your config.

Without the release, add it from Git:

```sh
opencode plugin add 'git+https://github.com/bogdanenescu-sdd-lab/opencode.git#path:packages/plugins/lsp'
```

For local development, add the directory to `plugins` in the project's `opencode.jsonc`.

## Options

Server entries use the same shape as OpenCode's own `lsp` config:

```jsonc
{
  "plugins": [
    {
      "package": "./packages/plugins/lsp",
      "options": {
        "servers": {
          "python": { "disabled": true },
          "go": { "command": ["gopls"], "extensions": [".go"] },
          "typescript": {
            "command": ["typescript-language-server", "--stdio"],
            "initialization": { "tsserver": { "path": "/path/to/typescript/lib/tsserver.js" } },
          },
        },
        "waitMs": 3000, // how long to wait for a server's report after a change
        "maxErrors": 10, // most errors added to an edit's result
      },
    },
  ],
}
```

| Option      | Default                   | Meaning                                                    |
| ----------- | ------------------------- | ---------------------------------------------------------- |
| `servers`   | `typescript` and `python` | Server entries by name; merged over the defaults           |
| `waitMs`    | `3000`                    | How long to wait for a server's report after a change (ms) |
| `maxErrors` | `10`                      | Most errors added to an edit's result                      |

Each server entry takes `command` (required, an array), `extensions`, `env`, `initialization` (sent to the server when it starts) and `disabled`. `{ "disabled": true }` removes a default server. An entry that overrides a default server without `extensions` keeps the default's extensions. A `command` that contains a path separator is resolved against the project directory.

Invalid options are ignored with a warning, and the defaults apply.

## Behavior

- Each server starts the first time a file needs it and keeps running for the project. It stops when OpenCode stops or the plugin unloads.
- Only files inside the project directory are checked.
- Calls made inside Code Mode are skipped: a Code Mode program receives the tool's structured output, not the added text.
- A server that fails or exits never fails the edit; the problem is logged and the edit's result is unchanged. A server that exits is not restarted until OpenCode restarts.
- If a server sends nothing new within `waitMs` after a change, the last report it sent for that file is used.

## Layout

```text
index.ts                              entry point: connects the features
src/shared/settings.ts                options, defaults, server and language lookup
src/shared/diagnostic.ts              Diagnostic type and report formatting
src/shared/language-server.ts         ports: LanguageServer, LanguageServers
src/shared/jsonrpc.ts                 LSP message framing
src/shared/stdio-language-server.ts   adapter: a language server process over stdio
src/shared/server-registry.ts         adapter: starts servers on first use
src/shared/collect.ts                 asks each file's server for diagnostics
src/features/diagnostics-on-edit/     execute.after hook for edit, write and patch
src/features/diagnostics-tool/        the diagnostics tool
test/memory-servers.ts                in-memory servers for use-case tests
```

Go-to-definition, find references and hover are planned as a later `code-navigation` feature.

## Development

```sh
bun run test
bun typecheck
```

`stdio-language-server.test.ts` runs a real typescript-language-server from this package's dev dependencies.
