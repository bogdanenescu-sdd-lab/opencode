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

/**
 * Random IDs in OpenTelemetry sizes, 16 bytes for a trace and 8 for a span as lowercase hex, remembered by key in
 * `known`. OpenCode runs one copy of the plugin per open project, and each sees every session; given the same `known`,
 * they all name a turn alike, so the copy a screen asks links to the trace the sending copy sent. Only the most recent
 * `limit` keys are kept.
 */
export function sharedIds(known: Map<string, string>, limit = 20_000): Ids {
  const take = (key: string, bytes: number) => {
    const existing = known.get(key)
    if (existing !== undefined) return existing
    const id = hex(bytes)
    known.set(key, id)
    for (const oldest of known.keys()) {
      if (known.size <= limit) break
      known.delete(oldest)
    }
    return id
  }
  return { trace: (key) => take(`trace:${key}`, 16), span: (key) => take(`span:${key}`, 8) }
}
