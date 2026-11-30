import { Effect } from "effect"
import type { LangfuseApi } from "../../shared/langfuse-api.js"
import type { SummaryData } from "../summary/domain.js"
import { summaryFromObservations } from "./domain.js"

export interface HistoryPorts {
  readonly api: Pick<LangfuseApi, "observations">
  readonly now: () => number
  /** How long an answer, or a failure to get one, is reused, so a screen that asks often does not hammer Langfuse. */
  readonly ttlMs: number
  /** Sessions kept. The longest unused is forgotten past this. */
  readonly maxSessions: number
}

/** Reads the figures of sessions the plugin has not seen run from what Langfuse holds, and remembers them briefly. */
export function createHistory(ports: HistoryPorts) {
  const cache = new Map<string, { readonly at: number; readonly value: SummaryData | undefined }>()

  const read = (sessionID: string): Effect.Effect<SummaryData | undefined> =>
    Effect.gen(function* () {
      const hit = cache.get(sessionID)
      if (hit !== undefined && ports.now() - hit.at < ports.ttlMs) return hit.value
      const value = yield* ports.api.observations(sessionID).pipe(
        Effect.map((observations) => summaryFromObservations(sessionID, observations)),
        // A failure reads as "no history"; the connection status already says when Langfuse cannot be reached.
        Effect.catch(() => Effect.succeed(undefined)),
      )
      cache.delete(sessionID)
      cache.set(sessionID, { at: ports.now(), value })
      while (cache.size > ports.maxSessions) {
        const oldest = cache.keys().next()
        if (!oldest.done) cache.delete(oldest.value)
      }
      return value
    })

  return { read }
}

export type History = ReturnType<typeof createHistory>
