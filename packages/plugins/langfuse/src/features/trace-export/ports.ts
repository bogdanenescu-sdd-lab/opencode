import type { Effect } from "effect"
import type { LangfuseError } from "../../shared/langfuse-api.js"

/** Port: delivers one batch of traces, already in OTLP form, to Langfuse. */
export interface TraceSink {
  readonly send: (body: unknown) => Effect.Effect<void, LangfuseError>
}
