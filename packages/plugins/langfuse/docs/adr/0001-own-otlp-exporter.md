# ADR 0001: send traces with the plugin's own OTLP exporter

Status: accepted for implementation (LF-0 spike, 30 Nov 2026)

## Context

We want every OpenCode turn, model call and tool call visible in a self-hosted Langfuse, with cost, tokens and latency also shown inside OpenCode. The plugin must not change existing OpenCode code.

OpenCode already exports OpenTelemetry data (`packages/util/src/observability`), enabled by `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS`. It sends traces to `<endpoint>/v1/traces` and logs to `<endpoint>/v1/logs`. We checked whether Langfuse could simply be pointed at it.

## Decision

The plugin builds its own traces from OpenCode's session events and sends them to Langfuse's OTLP endpoint itself.

- Endpoint: `POST <host>/api/public/otel/v1/traces`, OTLP over HTTP with a JSON body (protobuf is not needed).
- Headers: `Authorization: Basic base64(publicKey:secretKey)` and `x-langfuse-ingestion-version: 4`.
- Langfuse-specific attributes (`langfuse.*`) are set explicitly. We do not rely on Langfuse inferring meaning from generic `gen_ai.*` attributes.
- Reads (for item LF-8) use the v2 APIs: `GET /api/public/v2/observations` and `/api/public/v2/metrics`.

## Why not OpenCode's built-in OTLP export

1. Its spans carry no token counts, cost or model output. They have only `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.agent.name` and tool-call IDs, so Langfuse would show empty generations.
2. It also posts logs to `<endpoint>/v1/logs`, and Langfuse 4.88.0 answers HTTP 404 there. Only the traces endpoint is useful for us.
3. It is process-wide and configured through environment variables, so a plugin cannot enable it for Langfuse alone, and it would send everything else to the same place.

## What the spike proved

Run against Langfuse 4.88.0 (self-hosted, Docker Compose). `docs/spike/send-test-trace.ts` sent a trace of 4 spans and read it back through the v2 API. All 17 checks passed:

| Mapping we rely on                                          | Result                                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `langfuse.observation.type` = `agent`, `generation`, `tool` | Stored as AGENT, GENERATION and TOOL.                                                                                                 |
| Parent/child links                                          | Kept, so a turn nests its steps and tool calls.                                                                                       |
| `langfuse.session.id`                                       | Becomes the session ID on every observation.                                                                                          |
| `langfuse.observation.model.name`                           | Becomes the model.                                                                                                                    |
| `langfuse.observation.usage_details` (JSON)                 | `input`, `output`, `total` and also custom keys (`reasoning`, `cache_read`, `cache_write`) are kept as sent.                          |
| `langfuse.observation.cost_details` (JSON)                  | Stored, with `totalCost` derived.                                                                                                     |
| `langfuse.observation.completion_start_time`                | Gives `timeToFirstToken` (0.5 s in the test).                                                                                         |
| Error status                                                | `langfuse.observation.level` = `ERROR` and `status_message` come back as `level` and `statusMessage`.                                 |
| `langfuse.trace.name` and `langfuse.trace.tags`             | Returned on the root observation only. Other observations show `traceName: null`.                                                     |
| `langfuse.observation.metadata.*`                           | Becomes first-level metadata, filterable.                                                                                             |
| `langfuse.environment`, `langfuse.release`                  | Stored (environment is returned on every observation).                                                                                |
| Project ID from the keys                                    | `GET /api/public/projects` returns it, so UI links need no extra setting.                                                             |
| Trace link                                                  | `<host>/project/<projectId>/traces/<traceId>` answers HTTP 200.                                                                       |
| Wrong or missing keys                                       | HTTP 401 on both `/api/public/otel/v1/traces` and `/api/public/projects`, so `/api/public/projects` can validate the keys at startup. |
| `GET /api/public/health`                                    | Needs no authentication and returns the Langfuse version.                                                                             |

## Consequences and things to design around

- **Spans are exported when they end.** A turn is one root span, so a running turn is not in Langfuse until it finishes. The in-OpenCode views (LF-5 to LF-7) get live numbers from the plugin's own summary, not from Langfuse.
- **Metadata noise.** Langfuse also copies every raw attribute into `metadata` as `attributes.langfuse.*`, plus the resource and scope names. It is harmless but makes payloads larger, so keep attribute sets small.
- **Only the root observation carries trace-level fields** (`traceName`, tags). Set them on the turn span.
- **Cost for local models is zero.** Send `cost_details` only when OpenCode reports a cost.
- **Langfuse v4 only.** The v2 read APIs need v4 (v3 uses the v1 APIs), and v1 reads were removed from Langfuse Cloud in November 2026. Langfuse's Compose file defaults to the v4 images, and the plugin should pin the version it was tested against.
- **Token usage of title and summary calls is not visible to plugins** (`session.usage.recorded` is internal), so session totals can be slightly lower than the model server's own counts. Compaction usage is visible on `session.compaction.ended`.
- **Local setup is heavy.** Langfuse recommends 4 cores and 16 GiB for the Compose setup. See `docs/local-langfuse.md`.

## Sources

- Langfuse, OpenTelemetry integration: <https://langfuse.com/integrations/native/opentelemetry>
- Langfuse, Observations API: <https://langfuse.com/docs/api-and-data-platform/features/observations-api>
- Langfuse, Docker Compose deployment: <https://langfuse.com/self-hosting/deployment/docker-compose>
