# Langfuse

Work in progress: an opt-in OpenCode plugin that sends traces of every turn, model call and tool call to a self-hosted [Langfuse](https://langfuse.com), and shows session cost, tokens and latency in the terminal UI and the desktop app.

There is no installable package yet. The plugin is built one backlog item at a time:

| Item  | What                                                                | State |
| ----- | ------------------------------------------------------------------- | ----- |
| LF-0  | Spike: prove the integration against a real Langfuse, write the ADR | Done  |
| LF-1  | Plugin skeleton and connection check                                | Next  |
| LF-2  | Trace export: turns, model calls, tools                             |       |
| LF-3  | Content capture (opt-in)                                            |       |
| LF-4  | Subagents, compaction, automations                                  |       |
| LF-5  | Live summary over RPC                                               |       |
| LF-6  | Terminal UI view                                                    |       |
| LF-7  | Desktop app panel                                                   |       |
| LF-8  | History from Langfuse                                               |       |
| LF-9  | Feedback scores                                                     |       |
| LF-10 | Hardening and release                                               |       |

## Documents

- [ADR 0001: send traces with the plugin's own OTLP exporter](docs/adr/0001-own-otlp-exporter.md)
- [Run Langfuse locally](docs/local-langfuse.md)
- [`docs/spike/send-test-trace.ts`](docs/spike/send-test-trace.ts): sends a hand-made trace and checks how Langfuse maps it
