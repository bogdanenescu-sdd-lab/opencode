import { Schema } from "effect"
import type { OtlpSpan } from "../trace-export/otlp.js"

/** A deleted OpenCode session whose traces are still to be removed from Langfuse. */
export const Pending = Schema.Struct({
  /** Milliseconds since the epoch when the session was deleted. */
  requested: Schema.Number,
  /** Since when Langfuse has listed no trace of the session; unset while it still lists some. */
  clearSince: Schema.optionalKey(Schema.Number),
})
export type Pending = typeof Pending.Type

export const keyPrefix = "erasure/"

export const pendingKey = (sessionID: string) => `${keyPrefix}${sessionID}`

/**
 * Langfuse takes in traces in the background, so a turn sent just before the session was deleted can appear a little
 * later, and after an outage the turns queued before it may be sent late. An erasure is done only once Langfuse has
 * listed no trace of the session for this long without a break.
 */
export const settleMs = 10 * 60_000

/** An erasure Langfuse could not complete in this time is reported and given up, so a broken setup can't pile up. */
export const giveUpMs = 30 * 86_400_000

/** Most traces deleted in one request. */
export const deleteBatch = 100

export type Step =
  | { readonly kind: "delete"; readonly traceIds: ReadonlyArray<string>; readonly pending: Pending }
  | { readonly kind: "wait"; readonly pending: Pending }
  | { readonly kind: "done" }

/**
 * What to do for one pending erasure, given the traces Langfuse still lists for the session, and the erasure as it is
 * to be kept. Traces found restart the quiet period.
 */
export function nextStep(pending: Pending, found: ReadonlyArray<string>, now: number): Step {
  if (found.length > 0) return { kind: "delete", traceIds: found, pending: { requested: pending.requested } }
  const clearSince = pending.clearSince ?? now
  if (now - clearSince >= settleMs) return { kind: "done" }
  return { kind: "wait", pending: { requested: pending.requested, clearSince } }
}

/** A span that holds something of the sessions: their own turns, or a subagent turn joined to another trace. */
export function spanOfSession(span: OtlpSpan, sessionIDs: ReadonlySet<string>) {
  return span.attributes.some(
    (attribute) =>
      (attribute.key === "langfuse.session.id" || attribute.key === "langfuse.observation.metadata.session_id") &&
      "stringValue" in attribute.value &&
      sessionIDs.has(attribute.value.stringValue),
  )
}
