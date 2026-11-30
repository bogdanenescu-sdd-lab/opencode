import { Effect } from "effect"
import { basicAuth, request } from "../../shared/langfuse-api.js"
import type { Credentials, Settings } from "../../shared/settings.js"
import type { Ids } from "../../shared/turns.js"
import type { TraceSink } from "./ports.js"

const defaultTimeoutMs = 15_000

/** Adapter: posts OTLP JSON to the configured traces endpoint. The version header makes new data appear promptly. */
export function httpTraceSink(input: {
  readonly settings: Pick<Settings, "endpoints">
  readonly credentials: Credentials
  readonly timeoutMs?: number
}): TraceSink {
  const headers = {
    "content-type": "application/json",
    authorization: basicAuth(input.credentials),
    "x-langfuse-ingestion-version": "4",
  }
  return {
    send: (body) =>
      request(input.settings.endpoints.traces, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        timeoutMs: input.timeoutMs ?? defaultTimeoutMs,
      }).pipe(Effect.asVoid),
  }
}

const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("")

/** OpenTelemetry sizes: 16 random bytes for a trace and 8 for a span, as lowercase hex. */
export const randomIds: Ids = { trace: () => hex(16), span: () => hex(8) }
