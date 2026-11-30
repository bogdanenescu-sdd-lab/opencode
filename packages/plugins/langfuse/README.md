# Langfuse

An opt-in OpenCode plugin that sends traces of every turn, model call and tool call to a self-hosted [Langfuse](https://langfuse.com), and shows session cost, tokens and latency in the terminal UI and the desktop app.

It is built one backlog item at a time. What works today:

| Item  | What                                                                | State |
| ----- | ------------------------------------------------------------------- | ----- |
| LF-0  | Spike: prove the integration against a real Langfuse, write the ADR | Done  |
| LF-1  | Plugin skeleton, configurable endpoints, connection check           | Done  |
| LF-2  | Trace export: turns, model calls, tools                             | Next  |
| LF-3  | Content capture (opt-in)                                            |       |
| LF-4  | Subagents, compaction, automations                                  |       |
| LF-5  | Live summary over RPC                                               |       |
| LF-6  | Terminal UI view                                                    |       |
| LF-7  | Desktop app panel                                                   |       |
| LF-8  | History from Langfuse                                               |       |
| LF-9  | Feedback scores                                                     |       |
| LF-10 | Hardening and release                                               |       |

Right now the plugin only checks the connection and logs the result. Nothing is exported yet.

## Install

```sh
opencode plugin add 'git+https://github.com/anomalyco/opencode.git#path:packages/plugins/langfuse'
```

For local development, add the directory to `plugins` in the project's `opencode.jsonc`, with options if you need them:

```jsonc
{
  "plugins": [
    {
      "package": "./packages/plugins/langfuse",
      "options": { "host": "http://localhost:3000" },
    },
  ],
}
```

## Credentials

The API keys come only from environment variables, never from the config file, which is often committed:

| Variable              | Meaning                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| `LANGFUSE_PUBLIC_KEY` | Project public key (`pk-lf-...`)                                                      |
| `LANGFUSE_SECRET_KEY` | Project secret key (`sk-lf-...`)                                                      |
| `LANGFUSE_HOST`       | Base URL of Langfuse. The `host` option wins over it. Default `http://localhost:3000` |

Without both keys the plugin does nothing and logs one line saying so.

## Options

Every Langfuse address is configurable, so the plugin works behind a reverse proxy, under a sub-path, or with an API on another host than the web UI.

| Option               | Default                                       | Meaning                                                                                                           |
| -------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `host`               | `$LANGFUSE_HOST` or `http://localhost:3000`   | Base URL. May include a sub-path such as `https://example.com/langfuse`.                                          |
| `endpoints.traces`   | `/api/public/otel/v1/traces`                  | Where traces are sent (OTLP over HTTP).                                                                           |
| `endpoints.health`   | `/api/public/health`                          | Version check, needs no credentials.                                                                              |
| `endpoints.projects` | `/api/public/projects`                        | Used to validate the keys and find the project ID.                                                                |
| `endpoints.traceUrl` | `{host}/project/{projectId}/traces/{traceId}` | Link template for opening a trace in the Langfuse UI. Must contain `{traceId}`.                                   |
| `environment`        | `opencode`                                    | Langfuse environment name: lowercase letters, digits, `-` or `_`, at most 40 characters, not starting `langfuse`. |
| `captureContent`     | `false`                                       | Reserved for LF-3: send prompts, answers and tool input and output.                                               |

A value for an endpoint is either a path starting with `/`, joined to `host`, or a full `http://` or `https://` URL that replaces the address entirely:

```jsonc
{
  "host": "https://example.com/langfuse",
  "endpoints": {
    "traces": "/otlp/v1/traces", // https://example.com/langfuse/otlp/v1/traces
    "health": "https://status.example.com/langfuse", // another host
  },
}
```

Invalid options turn the plugin off with a message naming every problem, instead of falling back to defaults, so traces never go to an address nobody chose. Unknown option names count as invalid, which catches typos.

## What you see in the log

| Situation                       | Log line                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------- |
| Connected                       | `Connected to Langfuse 4.88.0, project "OpenCode" (<project id>)`             |
| Langfuse not answering          | Warning; checked again every 30 seconds until it answers                      |
| Keys refused (HTTP 401 or 403)  | Warning to check `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY`; not retried |
| Wrong address (for example 404) | Warning to check the host and endpoints; not retried                          |
| Invalid options                 | `Langfuse plugin is off.` followed by what is wrong                           |

Startup never waits for the network, and error messages never contain the keys.

## Documents

- [ADR 0001: send traces with the plugin's own OTLP exporter](docs/adr/0001-own-otlp-exporter.md)
- [Run Langfuse locally](docs/local-langfuse.md)
- [`docs/spike/send-test-trace.ts`](docs/spike/send-test-trace.ts): sends a hand-made trace and checks how Langfuse maps it

## Layout

```text
index.ts                            entry point: reads settings, starts the connection check
src/shared/settings.ts              options, environment, endpoint resolution, trace links
src/shared/langfuse-api.ts          port and HTTP adapter for the Langfuse API
src/shared/status.ts                connection status shared by the features
src/features/connection/            domain (status text, retry rule), use case (check, monitor)
```

## Development

```sh
bun test
bun typecheck
```

The API adapter is tested against a real local HTTP server standing in for Langfuse. To try it against a real Langfuse, see [Run Langfuse locally](docs/local-langfuse.md).
