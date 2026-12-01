# Monitor

An opt-in OpenCode plugin that watches a background command's output and wakes the session when matching lines appear.

OpenCode's `shell` tool can run a command in the background, but it only reports back when the command ends. With this plugin the model can react while the command runs: a dev server becoming ready, a test failing in watch mode, an error in a log.

| Tool           | What it does                                                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `monitor`      | Takes the `shellID` and `outputPath` from a `shell` call made with `background: true`, plus a `pattern` regex. Every 2 seconds it reads new output and posts matching lines into the session. |
| `monitor_stop` | Stops one of the session's monitors early.                                                                                                                                                    |

## Behavior

- **It never starts a command.** The model starts it with `shell`, which goes through your shell permission rules; the monitor only reads its output file.
- **It reads from the start of the output**, so lines printed before the `monitor` call still count.
- **It can't flood a small context.** Lines found in one read are posted as one message showing at most 20 lines, and the monitor stops after `maxEvents` messages (default 10, at most 50).
- **It stops when** a line matches `until` (that line is reported too), the command exits (after one last read), `maxEvents` is reached, or `timeoutSeconds` passes (default 1800, at most 3600).
- A timeout or an unreadable output file leaves a short note that waits for the session's next wake instead of starting one. An exit needs no note: the background shell already reports it.
- **Monitors live in memory.** They stop when OpenCode restarts or the plugin unloads.
- It refuses to run inside an automation, where nobody would receive its messages.

## Install

This fork's release includes it: [`install-sdd.sh` or `install-sdd.ps1`](../../../INSTALL-SDD.md) puts it in `~/.config/opencode/plugins/sdd-monitor`, which OpenCode loads on its own. To turn it off there, add `"-opencode.monitor"` to `plugins` in your config.

Without the release, add it from Git:

```sh
opencode plugin add 'git+https://github.com/bogdanenescu-sdd-lab/opencode.git#path:packages/plugins/monitor'
```

For local development, add the directory to `plugins` in the project's `opencode.jsonc`:

```jsonc
{
  "plugins": ["./packages/plugins/monitor"],
}
```

## Layout

```text
index.ts                          entry point: connects the features
src/shared/registry.ts            running monitors, shared by both features
src/features/start-monitor/       domain (scan, stop rules, message format), ports, adapters, use case, tool
src/features/stop-monitor/        use case and tool
```

## Development

```sh
bun test
bun typecheck
```

The loop is tested against real files and timers. The session and shell-exit ports are replaced in tests, because they only exist inside a running OpenCode host.
